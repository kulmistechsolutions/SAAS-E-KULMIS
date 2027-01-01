import { byName } from "../common/names";
import { roundMoney } from "@ekulmis/shared";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { currentCalendarMonth } from "./fee-billing.util";

/**
 * The one place money is worked out.
 *
 * Before this, nine API services and a 1,100-line browser store each read
 * fee_charges and payments and reached their own conclusion. They disagreed
 * constantly, and every disagreement looked like a separate bug: a dashboard
 * card reading $0 next to another reading $6,780; a student's profile showing
 * a debt the collection page had already settled; a fee raised in one screen
 * that the month being collected never heard about. Fixing them one at a time
 * fixed the symptom and left the cause.
 *
 * Everything that needs a number now asks here. The rules live in exactly one
 * file, so "what does this school actually expect to collect" has one answer
 * rather than one per screen.
 *
 * Definitions this engine holds, and nobody else decides:
 *
 *  - **Live month.** The month a school is actually collecting, which is not
 *    the calendar's. Schools set the next month up around the 25th, so for
 *    most of any month the live one is the month just gone. Reading the
 *    calendar instead is what left new students unbilled and fee changes
 *    unapplied.
 *  - **Due.** A charge for the live month or earlier. Anything later is money
 *    the family may pay ahead but does not yet owe.
 *  - **Expected.** The sum of what is due. Never students × default fee: they
 *    have different fees, start dates, waivers and agreements.
 *  - **Outstanding.** Due minus paid, floored at zero.
 *  - **Advance.** Paid against periods not yet due.
 *  - **Credit.** Paid beyond what a charge asks — which happens when a fee is
 *    lowered after payment. It is never silently discarded.
 */

export type ChargeKind = "MONTHLY" | "EXTRA" | "REGISTRATION";

/** One billed thing, and where it stands. */
export interface ChargeLine {
  id: string;
  kind: ChargeKind;
  /** Ready to show: a month name, or the charge's own label. */
  label: string;
  year: number;
  month: number;
  monthKey: string;
  expected: number;
  paid: number;
  outstanding: number;
  credit: number;
  /** Whether this period has arrived. Future periods are not owed yet. */
  due: boolean;
  status: "UNPAID" | "PARTIAL" | "PAID" | "INACTIVE" | "ADVANCE" | "FREE";
}

/**
 * Which students a question is about. Empty means the whole school.
 *
 * A section without a class is accepted and means exactly that section, since
 * a section id already belongs to one class.
 */
export interface PositionFilter {
  classId?: string;
  sectionId?: string;
  /** The classes this person covers at all. `[]` means none, not all. */
  classIds?: string[];
}

/** One month of a school's collection, for the trend chart. */
export interface MonthPoint {
  monthKey: string;
  expected: number;
  collected: number;
  outstanding: number;
}

/** One class's collection performance. */
export interface ClassPoint {
  className: string;
  students: number;
  expected: number;
  collected: number;
  outstanding: number;
  /** Percent of what is due that has been collected. */
  rate: number;
}

export interface FeeAnalytics {
  trend: MonthPoint[];
  byClass: ClassPoint[];
}

/** A month to answer for instead of the live one. */
export interface AtMonth {
  year: number;
  month: number;
}

/** "2026-12" → that month; null when it is not one. */
export function parseMonthKey(key: string): AtMonth | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key);
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

/** Everything true about one student's fees, in one shape. */
export interface StudentPosition {
  studentId: string;
  code: string;
  fullName: string;
  className: string | null;
  section: string | null;
  monthlyFee: number;
  free: boolean;
  /** Due, and unsettled. */
  outstanding: number;
  /** Due, in total. */
  expected: number;
  /** Collected against due periods. */
  paid: number;
  /** Collected against periods not yet due. */
  advance: number;
  /** Collected beyond what was asked. */
  credit: number;
  lines: ChargeLine[];
  /** What the collection screens key their state off. */
  state: "FREE" | "PAID" | "PARTIAL" | "UNPAID" | "ADVANCE" | "UNBILLED";
}

export interface SchoolPosition {
  /** The month these figures are for: the live one unless another was asked. */
  monthKey: string;
  /** The month the school is collecting, and where that came from. */
  liveMonth: { year: number; month: number; monthKey: string; fromSetup: boolean };
  /** Everything due to date, arrears included. */
  expected: number;
  /** Just the live month's own billing — what "expected this month" means. */
  expectedThisMonth: number;
  collected: number;
  outstanding: number;
  /** Still owed on the live month alone, separate from carried arrears. */
  outstandingThisMonth: number;
  /**
   * Everything billed so far, up to the last month the school set up.
   *
   * A school that sets January up in late December has two months open at
   * once. Fee Management follows it into January that same day, while `due`
   * rightly waits for the first of the month — so a screen that puts one
   * figure beside the other has to be able to say which months it holds.
   */
  billed: {
    monthKey: string;
    outstanding: number;
    /** The part of it that belongs to that last month alone. */
    outstandingInMonth: number;
    partial: number;
  };
  advance: number;
  credit: number;
  collectedThisMonth: number;
  collectedToday: number;
  collectionRate: number | null;
  students: {
    total: number;
    paid: number;
    partial: number;
    unpaid: number;
    free: number;
    advance: number;
    unbilled: number;
  };
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const monthKeyOf = (y: number, m: number) =>
  `${y}-${String(m).padStart(2, "0")}`;

const monthLabelOf = (y: number, m: number) =>
  `${MONTH_NAMES[m - 1] ?? m} ${y}`;

interface ChargeRow {
  id: string;
  kind: string;
  label: string | null;
  year: number;
  month: number;
  amount: number;
  paidAmount: number;
  status: string;
}

@Injectable()
export class BalanceEngineService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The month this school is collecting.
   *
   * Its own latest set-up month, bounded to the calendar month or the one
   * before it. A setup older than that means the school has stopped running
   * them, and billing into a month that ended before a student arrived would
   * invent a debt; a setup further ahead is next month, prepared early.
   */
  async liveMonth(
    schoolId: string,
  ): Promise<{ year: number; month: number; monthKey: string; fromSetup: boolean }> {
    const cal = currentCalendarMonth();
    const prevM = cal.month === 1 ? 12 : cal.month - 1;
    const prevY = cal.month === 1 ? cal.year - 1 : cal.year;

    const setup = await this.prisma.forTenant(schoolId, (tx) =>
      tx.monthlyFeeActivation.findFirst({
        where: {
          OR: [
            { year: cal.year, month: cal.month },
            { year: prevY, month: prevM },
          ],
        },
        orderBy: [{ year: "desc" }, { month: "desc" }],
        select: { year: true, month: true },
      }),
    );

    const y = setup?.year ?? cal.year;
    const m = setup?.month ?? cal.month;
    return { year: y, month: m, monthKey: monthKeyOf(y, m), fromSetup: !!setup };
  }

  /** The last month this school set up, when that is past the live one. */
  private async billedThrough(
    schoolId: string,
    live: { year: number; month: number },
  ): Promise<{ ym: number; monthKey: string }> {
    const latest = await this.prisma.forTenant(schoolId, (tx) =>
      tx.monthlyFeeActivation.findFirst({
        orderBy: [{ year: "desc" }, { month: "desc" }],
        select: { year: true, month: true },
      }),
    );
    const liveYm = live.year * 100 + live.month;
    const ahead = latest && latest.year * 100 + latest.month > liveYm;
    const m = ahead ? latest : live;
    return { ym: m.year * 100 + m.month, monthKey: monthKeyOf(m.year, m.month) };
  }

  /** What is billed and unpaid up to a month, whether or not it has arrived. */
  private billedUpTo(
    positions: Pick<StudentPosition, "free" | "lines">[],
    through: { ym: number; monthKey: string },
  ): SchoolPosition["billed"] {
    let outstanding = 0;
    let outstandingInMonth = 0;
    let partial = 0;
    for (const p of positions) {
      let part = false;
      for (const l of p.lines) {
        if (l.status === "INACTIVE" || l.year * 100 + l.month > through.ym) continue;
        outstanding = roundMoney(outstanding + l.outstanding);
        if (l.monthKey === through.monthKey) {
          outstandingInMonth = roundMoney(outstandingInMonth + l.outstanding);
        }
        if (l.paid > 0 && l.paid < l.expected) part = true;
      }
      if (part && !p.free) partial += 1;
    }
    return { monthKey: through.monthKey, outstanding, outstandingInMonth, partial };
  }

  /** Turn a school's raw charge rows into lines, with the rules applied once. */
  private toLines(rows: ChargeRow[], liveYm: number, free: boolean): ChargeLine[] {
    return rows.map((c) => {
      const ym = c.year * 100 + c.month;
      const due = ym <= liveYm;
      const inactive = c.status === "INACTIVE";
      const expected = inactive ? 0 : c.amount;
      const paid = c.paidAmount;
      const outstanding = inactive ? 0 : Math.max(0, roundMoney(expected - paid));
      const credit = Math.max(0, roundMoney(paid - expected));

      let status: ChargeLine["status"];
      if (inactive) status = "INACTIVE";
      else if (free && expected === 0) status = "FREE";
      else if (paid >= expected && expected > 0 && !due) status = "ADVANCE";
      else if (paid >= expected) status = "PAID";
      else if (paid > 0) status = "PARTIAL";
      else status = "UNPAID";

      return {
        id: c.id,
        kind: (c.kind as ChargeKind) ?? "MONTHLY",
        label:
          c.kind === "MONTHLY" || !c.label
            ? monthLabelOf(c.year, c.month)
            : c.label,
        year: c.year,
        month: c.month,
        monthKey: monthKeyOf(c.year, c.month),
        expected,
        paid,
        outstanding,
        credit,
        due,
        status,
      };
    });
  }

  /** Roll a student's lines into the totals every screen asks for. */
  private summarise(
    lines: ChargeLine[],
    free: boolean,
  ): Pick<
    StudentPosition,
    "expected" | "paid" | "outstanding" | "advance" | "credit" | "state"
  > {
    let expected = 0;
    let paid = 0;
    let outstanding = 0;
    let advance = 0;
    let credit = 0;
    let anyDue = false;
    // Whether any single month is itself part-paid. Not the same question as
    // "has this family paid anything", and it is the one the desk is asking.
    let anyPartLine = false;

    for (const l of lines) {
      if (l.status === "INACTIVE") continue;
      credit = roundMoney(credit + l.credit);
      if (l.due) {
        anyDue = true;
        expected = roundMoney(expected + l.expected);
        paid = roundMoney(paid + Math.min(l.paid, l.expected));
        outstanding = roundMoney(outstanding + l.outstanding);
        if (l.paid > 0 && l.paid < l.expected) anyPartLine = true;
      } else {
        advance = roundMoney(advance + l.paid);
      }
    }

    let state: StudentPosition["state"];
    if (free) state = "FREE";
    else if (!anyDue) state = advance > 0 ? "ADVANCE" : "UNBILLED";
    else if (outstanding === 0) state = advance > 0 ? "ADVANCE" : "PAID";
    // PARTIAL has to mean a month somebody part-paid. Deriving it from "paid
    // anything at all across every month due" labelled a family who settled
    // August in full and had not touched September as Partial — with the whole
    // of September still outstanding. The desk went looking for a part-payment
    // that did not exist. A month owed in full is UNPAID, whatever was settled
    // before it.
    else if (anyPartLine) state = "PARTIAL";
    else state = "UNPAID";

    return { expected, paid, outstanding, advance, credit, state };
  }

  /** One student's complete financial position. */
  async studentPosition(
    schoolId: string,
    studentId: string,
  ): Promise<StudentPosition | null> {
    const live = await this.liveMonth(schoolId);
    const liveYm = live.year * 100 + live.month;

    return this.prisma.forTenant(schoolId, async (tx) => {
      const student = await tx.student.findFirst({
        where: { id: studentId },
        select: {
          id: true,
          code: true,
          fullName: true,
          monthlyFee: true,
          feeWaived: true,
          class: { select: { name: true } },
          section: { select: { name: true } },
        },
      });
      if (!student) return null;

      const rows = await tx.feeCharge.findMany({
        where: { studentId },
        orderBy: [{ year: "asc" }, { month: "asc" }, { kind: "asc" }],
        select: {
          id: true,
          kind: true,
          label: true,
          year: true,
          month: true,
          amount: true,
          paidAmount: true,
          status: true,
        },
      });

      const free = student.feeWaived || student.monthlyFee === 0;
      const lines = this.toLines(rows, liveYm, free);
      return {
        studentId: student.id,
        code: student.code,
        fullName: student.fullName,
        className: student.class?.name ?? null,
        section: student.section?.name ?? null,
        monthlyFee: student.monthlyFee,
        free,
        lines,
        ...this.summarise(lines, free),
      };
    });
  }

  /**
   * Every active student's position, in one pass.
   *
   * Two queries for the whole school rather than one per student — the
   * per-student loop is what times out once a school passes a few hundred.
   */
  async allPositions(
    schoolId: string,
    within: PositionFilter = {},
    /** Due is then judged as of that month, so a card and its list agree. */
    at?: AtMonth,
  ): Promise<StudentPosition[]> {
    const live = at ?? (await this.liveMonth(schoolId));
    const liveYm = live.year * 100 + live.month;

    return this.prisma.forTenant(
      schoolId,
      async (tx) => {
        const activeYear = await tx.academicYear.findFirst({
          where: { isActive: true },
          select: { id: true },
        });
        const students = await tx.student.findMany({
          // The narrowing happens here, before a single charge is read, so a
          // filtered dashboard is the same engine answering a smaller
          // question. Filtering the cards afterwards in the browser is how a
          // page ends up with a total that no list on it can reproduce.
          where: {
            status: "ACTIVE",
            ...(activeYear ? { class: { academicYearId: activeYear.id } } : {}),
            ...(within.classIds ? { classId: { in: within.classIds } } : {}),
            ...(within.classId ? { classId: within.classId } : {}),
            ...(within.sectionId ? { sectionId: within.sectionId } : {}),
          },
          select: {
            id: true,
            code: true,
            fullName: true,
            monthlyFee: true,
            feeWaived: true,
            class: { select: { name: true } },
            section: { select: { name: true } },
          },
          orderBy: { fullName: "asc" },
        }).then((rows) => byName(rows, (r) => r.fullName));
        if (students.length === 0) return [];

        const rows = await tx.feeCharge.findMany({
          where: { studentId: { in: students.map((s) => s.id) } },
          orderBy: [{ year: "asc" }, { month: "asc" }, { kind: "asc" }],
          select: {
            id: true,
            studentId: true,
            kind: true,
            label: true,
            year: true,
            month: true,
            amount: true,
            paidAmount: true,
            status: true,
          },
        });

        const byStudent = new Map<string, ChargeRow[]>();
        for (const r of rows) {
          const list = byStudent.get(r.studentId);
          if (list) list.push(r);
          else byStudent.set(r.studentId, [r]);
        }

        return students.map((s) => {
          const free = s.feeWaived || s.monthlyFee === 0;
          const lines = this.toLines(byStudent.get(s.id) ?? [], liveYm, free);
          return {
            studentId: s.id,
            code: s.code,
            fullName: s.fullName,
            className: s.class?.name ?? null,
            section: s.section?.name ?? null,
            monthlyFee: s.monthlyFee,
            free,
            lines,
            ...this.summarise(lines, free),
          };
        });
      },
      { timeout: 60_000, maxWait: 30_000 },
    );
  }

  /**
   * The shape of a school's collection, by month and by class.
   *
   * Charts were the last part of this page still drawing invented numbers, and
   * a chart is the most persuasive thing on a dashboard — a school reads a
   * trend line and plans against it. These come from the same charge lines
   * every card and every list are built from, so the trend for a month equals
   * the cards on the day that month was live.
   *
   * Only months that were actually billed appear. A flat run of zeros for
   * months the school had not set up is not history, it is a picture of a
   * school that collected nothing.
   */
  async analytics(
    schoolId: string,
    within: PositionFilter = {},
    at?: AtMonth,
  ): Promise<FeeAnalytics> {
    const positions = await this.allPositions(schoolId, within, at);

    const months = new Map<string, MonthPoint>();
    const classes = new Map<string, ClassPoint>();

    for (const p of positions) {
      const className = p.className ?? "—";
      const cls =
        classes.get(className) ??
        { className, expected: 0, collected: 0, outstanding: 0, students: 0, rate: 0 };
      cls.students += 1;

      for (const l of p.lines) {
        if (l.status === "INACTIVE") continue;
        const m =
          months.get(l.monthKey) ??
          { monthKey: l.monthKey, expected: 0, collected: 0, outstanding: 0 };
        m.expected = roundMoney(m.expected + l.expected);
        m.collected = roundMoney(m.collected + l.paid);
        m.outstanding = roundMoney(m.outstanding + l.outstanding);
        months.set(l.monthKey, m);

        // A class's performance is its due work: money not yet owed would
        // read as a class falling behind on a bill it has not been sent.
        if (!l.due) continue;
        cls.expected = roundMoney(cls.expected + l.expected);
        cls.collected = roundMoney(cls.collected + l.paid);
        cls.outstanding = roundMoney(cls.outstanding + l.outstanding);
      }
      classes.set(className, cls);
    }

    for (const c of classes.values()) {
      c.rate = c.expected > 0 ? Math.round((c.collected / c.expected) * 1000) / 10 : 0;
    }

    return {
      trend: [...months.values()].sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
      byClass: [...classes.values()].sort((a, b) => b.expected - a.expected),
    };
  }

  /**
   * The school's position — the numbers behind every fee dashboard card.
   *
   * Collected figures come from the payments table directly, because a
   * payment is money that arrived whether or not it could be matched to a
   * charge; the rest is derived from the same student positions the
   * individual screens read, so a card and the row under it cannot disagree.
   */
  async schoolPosition(
    schoolId: string,
    within: PositionFilter = {},
    at?: AtMonth,
  ): Promise<SchoolPosition> {
    const live = await this.liveMonth(schoolId);
    const shown = at ?? live;
    const monthStart = new Date(Date.UTC(shown.year, shown.month - 1, 1));
    const monthEnd = new Date(Date.UTC(shown.year, shown.month, 1));
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);

    // Money collected has to be narrowed the same way the expectations are, or
    // a class-filtered dashboard would put one class's bill beside the whole
    // school's takings and call the difference a collection rate.
    const paidBy =
      within.classId || within.sectionId || within.classIds
        ? {
            student: {
              ...(within.classIds ? { classId: { in: within.classIds } } : {}),
              ...(within.classId ? { classId: within.classId } : {}),
              ...(within.sectionId ? { sectionId: within.sectionId } : {}),
            },
          }
        : {};

    const [positions, monthAgg, todayAgg, through] = await Promise.all([
      this.allPositions(schoolId, within, shown),
      this.prisma.forTenant(schoolId, (tx) =>
        tx.payment.aggregate({
          _sum: { amount: true },
          where: { paidAt: { gte: monthStart, lt: monthEnd }, ...paidBy },
        }),
      ),
      this.prisma.forTenant(schoolId, (tx) =>
        tx.payment.aggregate({
          _sum: { amount: true },
          where: { paidAt: { gte: todayStart }, ...paidBy },
        }),
      ),
      this.billedThrough(schoolId, live),
    ]);

    // The month shown on its own, and everything due by then. A card headed "expected
    // this month" that quietly included three months of arrears would read as
    // a fee rise nobody made.
    const shownKey = monthKeyOf(shown.year, shown.month);
    const totals = positions.reduce(
      (acc, p) => {
        acc.expected = roundMoney(acc.expected + p.expected);
        acc.collected = roundMoney(acc.collected + p.paid);
        acc.outstanding = roundMoney(acc.outstanding + p.outstanding);
        for (const l of p.lines) {
          if (l.monthKey !== shownKey || l.status === "INACTIVE") continue;
          acc.expectedThisMonth = roundMoney(acc.expectedThisMonth + l.expected);
          acc.outstandingThisMonth = roundMoney(acc.outstandingThisMonth + l.outstanding);
        }
        acc.advance = roundMoney(acc.advance + p.advance);
        acc.credit = roundMoney(acc.credit + p.credit);
        acc.students[
          p.state === "FREE"
            ? "free"
            : p.state === "PAID"
              ? "paid"
              : p.state === "PARTIAL"
                ? "partial"
                : p.state === "ADVANCE"
                  ? "advance"
                  : p.state === "UNBILLED"
                    ? "unbilled"
                    : "unpaid"
        ] += 1;
        return acc;
      },
      {
        expected: 0,
        expectedThisMonth: 0,
        collected: 0,
        outstanding: 0,
        outstandingThisMonth: 0,
        advance: 0,
        credit: 0,
        students: {
          total: positions.length,
          paid: 0,
          partial: 0,
          unpaid: 0,
          free: 0,
          advance: 0,
          unbilled: 0,
        },
      },
    );

    return {
      monthKey: shownKey,
      liveMonth: live,
      expected: totals.expected,
      expectedThisMonth: totals.expectedThisMonth,
      collected: totals.collected,
      outstanding: totals.outstanding,
      outstandingThisMonth: totals.outstandingThisMonth,
      billed: this.billedUpTo(positions, through),
      advance: totals.advance,
      credit: totals.credit,
      collectedThisMonth: monthAgg._sum.amount ?? 0,
      collectedToday: todayAgg._sum.amount ?? 0,
      // Against the month's own billing, which is what a collection rate means
      // to a school — not against a total dragging every unpaid month with it.
      collectionRate:
        totals.expectedThisMonth > 0
          ? Math.round(
              ((totals.expectedThisMonth - totals.outstandingThisMonth) /
                totals.expectedThisMonth) *
                1000,
            ) / 10
          : null,
      students: totals.students,
    };
  }
}
