import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  effectiveAttendanceTimes,
  schoolAttendanceTimes,
  type AttendanceTimes,
  type MarkStudentAttendanceInput,
} from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { SmsAutoService } from "../sms/sms-auto.service";
import { safeTimeZone } from "../common/time-zone.util";
import { studentInClassWhere } from "../students/student-class.util";
import { inRegisterOrder } from "../students/roster";
import { noteFor } from "./student-history";
import {
  daysInMonth,
  markingDecision,
  normaliseWindow,
  validateWindow,
  type BackfillWindow,
} from "./backfill-window";

function parseDate(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

/** The times a school set in Settings → Attendance. */
interface AttendanceRules {
  lockTime: string;
  excusedEnabled: boolean;
  /**
   * What an attendance officer may do to a register that has already been
   * marked. ALWAYS keeps the old behaviour (anyone assigned can overwrite);
   * OWN lets them correct their own work but not somebody else's; NEVER means
   * the first save stands until an administrator changes it.
   */
  officerEdits: "ALWAYS" | "OWN" | "NEVER";
}

/** "HH:MM" → minutes since midnight, or null if it isn't a time. */
function minutesOfDay(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Today's date and clock reading in a school's OWN timezone. Attendance times
 * are wall-clock ("lock at 16:00") and mean 4pm where the school is, not on
 * whichever server happens to be running this.
 */
function schoolNow(timezone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

@Injectable()
export class StudentAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly autoSms: SmsAutoService,
  ) {}

  /**
   * A school's attendance rules, or null when it has never saved that page.
   *
   * Null means "do not enforce". These defaults ship switched on in the UI,
   * so treating an untouched page as a live rule would start blocking
   * schools from marking a register on a policy nobody chose. A saved
   * section is a decision; an unsaved one is not.
   */
  private async rulesFor(schoolId: string): Promise<{
    rules: AttendanceRules | null;
    timezone: string;
    backfill: BackfillWindow | null;
    /** The school's four times, defaults filled in — what a class rule shifts. */
    times: AttendanceTimes;
  }> {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { attendanceSettings: true, timezone: true },
    });
    const stored = school?.attendanceSettings as
      | (Partial<AttendanceRules> & { backfill?: unknown })
      | null;
    return {
      // Null rules still mean "do not enforce". The timezone comes back either
      // way, because one rule now applies to every school whether or not it has
      // ever opened that page: a register cannot be taken for a day that has
      // not happened.
      rules: stored
        ? {
            lockTime: stored.lockTime ?? "23:59",
            excusedEnabled: stored.excusedEnabled ?? true,
            // Defaults to the behaviour schools already have, so switching
            // this on is a decision rather than something that happens to them.
            officerEdits: stored.officerEdits ?? "ALWAYS",
          }
        : null,
      // Falls back rather than throwing: a bad settings value used to stop
      // a teacher marking the register at all.
      timezone: safeTimeZone(school?.timezone),
      backfill: normaliseWindow(stored?.backfill),
      times: schoolAttendanceTimes(stored as Partial<AttendanceTimes> | null),
    };
  }

  /**
   * Apply the school's own attendance rules to one marking request.
   *
   * Administrators are exempt from the lock on purpose: it exists to stop a
   * register being quietly rewritten after the day closes, not to leave a
   * school unable to correct a mistake. Without that valve a mis-set lock
   * time would strand them until someone changed a setting they may not
   * know exists.
   */
  private async assertMarkingAllowed(
    schoolId: string,
    dateStr: string,
    statuses: string[],
    role: string | undefined,
    classId?: string,
    shiftId?: string | null,
  ): Promise<void> {
    const { rules, timezone, backfill, times } = await this.rulesFor(schoolId);
    const now = schoolNow(timezone);

    // A class on its own time rule (an early session) closes at its own hour.
    // That is a decision the school made for that class, so it holds even
    // where the school never saved Settings → Attendance; every other class
    // keeps exactly the lock it had.
    const { classRule, shift } = await this.prisma.forTenant(schoolId, async (tx) => ({
      classRule: classId
        ? ((
            await tx.class.findFirst({
              where: { id: classId },
              select: { attendanceTimeRule: true },
            })
          )?.attendanceTimeRule ?? null)
        : null,
      shift: shiftId
        ? await tx.attendanceShift.findFirst({
            where: { id: shiftId },
            select: {
              name: true,
              lockTime: true,
              classes: { select: { classId: true } },
            },
          })
        : null,
    }));

    // A shift that names its classes is a register only those classes take.
    if (shift && classId && shift.classes.length > 0 && !shift.classes.some((c) => c.classId === classId)) {
      throw new BadRequestException(
        `This class does not take attendance in "${shift.name}". Choose one of its own shifts.`,
      );
    }

    // The most specific lock wins: the roll call's own hour (a school taking
    // the register two or three times a day), then the class's time rule,
    // then the school's.
    const lockTime =
      shift?.lockTime ??
      (classRule
        ? effectiveAttendanceTimes(times, classRule).lockTime
        : rules?.lockTime ?? null);

    // Every rule lives in one pure function, in order, so none of them can be
    // half-applied here — see backfill-window.ts. SUPER_ADMINISTRATOR counts
    // as unrestricted there as well as ADMINISTRATOR: the school owner signs in
    // as the former, and checking only the latter once left a past register
    // correctable by nobody at all.
    const decision = markingDecision({
      date: dateStr,
      today: now.date,
      nowMinutes: now.minutes,
      lockMinutes: lockTime ? minutesOfDay(lockTime) : null,
      role,
      backfill,
      excusedEnabled: rules ? rules.excusedEnabled : true,
      statuses,
    });
    if (!decision.allowed) throw new BadRequestException(decision.reason);
  }

  /** The school's catch-up window, and today where the school is. */
  async backfillState(schoolId: string) {
    const { timezone, backfill } = await this.rulesFor(schoolId);
    const year = await this.prisma.forTenant(schoolId, (tx) =>
      tx.academicYear.findFirst({
        where: { isActive: true },
        select: { name: true, startDate: true, endDate: true },
      }),
    );
    return {
      today: schoolNow(timezone).date,
      window: backfill,
      // Reported with whether its dates can actually bound anything. Six
      // schools have an active year ending on or before the day it starts —
      // KTS runs "2026/2027" from 2026-08-01 to 2026-06-20 — and bounding a
      // window by that would refuse every month there is. A typo in a field
      // on another screen must not lock a school out of a feature.
      academicYear:
        year && year.startDate && year.endDate
          ? {
              name: year.name,
              start: year.startDate.toISOString().slice(0, 10),
              end: year.endDate.toISOString().slice(0, 10),
              usable:
                year.endDate.toISOString().slice(0, 10) >
                year.startDate.toISOString().slice(0, 10),
            }
          : null,
    };
  }

  /**
   * Open catch-up marking over a stretch of days already taught.
   *
   * Deliberately narrow: inside the active academic year, ending no later than
   * today. A window with no end is the lock switched off, and the point of this
   * one is that it closes — which is why who opened it is recorded, and why
   * the screen says it is open for as long as it is.
   */
  async openBackfill(
    schoolId: string,
    from: string,
    to: string,
    actor: { userId: string; name?: string | null },
  ) {
    const state = await this.backfillState(schoolId);
    // Only where the year's own dates make sense; otherwise the window is
    // checked against today alone, which is the rule that matters.
    const bounds =
      state.academicYear && state.academicYear.usable
        ? { start: state.academicYear.start, end: state.academicYear.end }
        : null;
    const problem = validateWindow(from, to, state.today, bounds);
    if (problem) throw new BadRequestException(problem);

    return this.writeWindow(schoolId, {
      open: true,
      from,
      to,
      openedByUserId: actor.userId,
      openedByName: actor.name ?? null,
      openedAt: new Date().toISOString(),
      closedAt: null,
    });
  }

  /** Close it. The dates stay, so the school can see what it caught up on. */
  async closeBackfill(schoolId: string) {
    const { backfill } = await this.rulesFor(schoolId);
    if (!backfill) {
      throw new BadRequestException("Catch-up marking is not open.");
    }
    return this.writeWindow(schoolId, {
      ...backfill,
      open: false,
      closedAt: new Date().toISOString(),
    });
  }

  /**
   * Write the window back without disturbing anything else on that page.
   *
   * attendanceSettings holds the times and the excused switch too, and this
   * runs from its own endpoint rather than from the settings form, so the
   * stored object is read and spread rather than replaced.
   */
  private async writeWindow(schoolId: string, window: BackfillWindow) {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { attendanceSettings: true },
    });
    const current =
      school?.attendanceSettings && typeof school.attendanceSettings === "object"
        ? (school.attendanceSettings as Record<string, unknown>)
        : {};
    await this.prisma.school.update({
      where: { id: schoolId },
      data: {
        attendanceSettings: {
          ...current,
          backfill: window,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return window;
  }

  /**
   * One month of a register, day by day: what is done and what is missing.
   *
   * The question a school catching up actually has. Without it the only way to
   * find the days still outstanding is to open all thirty-one of them, and a
   * day nobody marked looks exactly like a day everybody was present.
   */
  async monthStatus(
    schoolId: string,
    classId: string,
    sectionId: string | null,
    shiftId: string | null,
    year: number,
    month: number,
  ) {
    const dates = daysInMonth(year, month);
    const from = parseDate(dates[0]!);
    const to = new Date(parseDate(dates[dates.length - 1]!));
    to.setUTCDate(to.getUTCDate() + 1);

    const { timezone } = await this.rulesFor(schoolId);
    const today = schoolNow(timezone).date;

    return this.prisma.forTenant(schoolId, async (tx) => {
      const rows = await tx.studentAttendance.findMany({
        where: {
          classId,
          sectionId,
          date: { gte: from, lt: to },
          // The same fallback the register itself uses: a day taken before the
          // school had shifts carries none, and it is still that day's work.
          ...(shiftId
            ? { OR: [{ shiftId }, { shiftId: null }] }
            : { shiftId: null }),
        },
        select: { date: true, studentId: true, status: true },
      });

      const onRoll = await tx.student.count({
        where: { ...studentInClassWhere(classId, sectionId), status: "ACTIVE" },
      });

      const byDate = new Map<string, Set<string>>();
      const notPresentBy = new Map<string, number>();
      for (const r of rows) {
        const key = r.date.toISOString().slice(0, 10);
        if (!byDate.has(key)) byDate.set(key, new Set());
        byDate.get(key)!.add(r.studentId);
        if (r.status === "ABSENT" || r.status === "LATE") {
          notPresentBy.set(key, (notPresentBy.get(key) ?? 0) + 1);
        }
      }

      return {
        year,
        month,
        onRoll,
        days: dates.map((date) => ({
          date,
          marked: byDate.get(date)?.size ?? 0,
          notPresent: notPresentBy.get(date) ?? 0,
          future: date > today,
        })),
      };
    });
  }

  /** Display names for a set of user ids, deduplicated and empty-safe. */
  private async namesFor(
    tx: PrismaClient,
    ids: (string | null)[],
  ): Promise<string[]> {
    const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (unique.length === 0) return [];
    const users = await tx.user.findMany({
      where: { id: { in: unique } },
      select: { fullName: true, username: true },
    });
    return users.map((u) => u.fullName || u.username);
  }

  /**
   * Mark attendance for a section on a date, optionally scoped to a shift.
   * One record per student per day per shift (re-marking the same day+shift
   * updates it). Only ACTIVE students of the section are accepted; others
   * are skipped (inactive/graduated/wrong-section cannot be marked).
   */
  async mark(
    schoolId: string,
    dto: MarkStudentAttendanceInput,
    markedByUserId: string,
    role?: string,
  ) {
    await this.assertMarkingAllowed(
      schoolId,
      dto.date,
      dto.records.map((r) => r.status),
      role,
      dto.classId,
      dto.shiftId ?? null,
    );
    const policy =
      (await this.rulesFor(schoolId)).rules?.officerEdits ?? "ALWAYS";
    const date = parseDate(dto.date);
    const sectionId = dto.sectionId ?? null;
    const shiftId = dto.shiftId ?? null;

    const result = await this.prisma.forTenant(schoolId, async (tx) => {
      const cls = await tx.class.findFirst({
        where: { id: dto.classId },
        select: { id: true, academicYearId: true },
      });
      if (!cls) throw new BadRequestException("Invalid class");

      const active = await tx.student.findMany({
        where: {
          ...studentInClassWhere(dto.classId, sectionId),
          status: "ACTIVE",
        },
        select: { id: true },
      });
      const activeIds = new Set(active.map((s) => s.id));

      // Who has already been here today. Two officers can hold one register
      // deliberately, so a second save is allowed — but it must be reported,
      // not silent: a morning's work disappearing without anyone being told is
      // how two people end up disagreeing about what the register said.
      const priorRows = await tx.studentAttendance.findMany({
        where: {
          studentId: { in: dto.records.map((r) => r.studentId) },
          date,
          shiftId,
        },
        select: { studentId: true, markedByUserId: true },
      });
      const priorByOthers = priorRows.filter(
        (r) => r.markedByUserId && r.markedByUserId !== markedByUserId,
      );
      const priorAny = priorRows.filter((r) => r.markedByUserId);

      // What the school decided an officer may do to a register that has
      // already been taken. Refused before anything is written, and the
      // message names who holds it — "you cannot edit this" without saying
      // whose work it is leaves the officer with nowhere to go.
      if (role === "ATTENDANCE_OFFICER" && policy !== "ALWAYS") {
        const blocking = policy === "NEVER" ? priorAny : priorByOthers;
        if (blocking.length > 0) {
          const names = await this.namesFor(
            tx,
            blocking.map((r) => r.markedByUserId),
          );
          throw new BadRequestException(
            policy === "NEVER"
              ? `This register has already been taken${names.length ? ` by ${names.join(", ")}` : ""}. Your school does not allow it to be changed — ask an administrator.`
              : `This register was taken by ${names.join(", ") || "another officer"}. Your school only lets you change your own marks — ask an administrator.`,
          );
        }
      }

      // The same day's row sitting under no shift at all. Writing beside it
      // would leave one child two registers for one morning, disagreeing with
      // each other; the shift is given to the row that is already there.
      const atThisShift = new Set(priorRows.map((r) => r.studentId));
      const strayRows = shiftId
        ? await tx.studentAttendance.findMany({
            where: {
              studentId: { in: dto.records.map((r) => r.studentId) },
              date,
              shiftId: null,
            },
            select: { id: true, studentId: true },
          })
        : [];
      const strayByStudent = new Map(
        strayRows
          .filter((r) => !atThisShift.has(r.studentId))
          .map((r) => [r.studentId, r.id]),
      );

      let marked = 0;
      let skipped = 0;
      for (const rec of dto.records) {
        if (!activeIds.has(rec.studentId)) {
          skipped++;
          continue;
        }
        const note = noteFor(rec.status, rec.note);
        const create: Prisma.StudentAttendanceUncheckedCreateInput = {
          schoolId,
          studentId: rec.studentId,
          classId: dto.classId,
          sectionId,
          shiftId,
          academicYearId: cls.academicYearId,
          date,
          status: rec.status,
          note,
          markedByUserId,
        };
        // Prisma's compound-unique `where` type requires a non-null shiftId
        // (a known limitation with nullable fields in compound indexes), so
        // the no-shift case falls back to a manual find-then-write — the
        // partial unique index on (schoolId, studentId, date) WHERE shiftId
        // IS NULL still guarantees one row per day at the DB level.
        const strayId = strayByStudent.get(rec.studentId);
        if (shiftId && strayId) {
          await tx.studentAttendance.update({
            where: { id: strayId },
            data: {
              shiftId,
              classId: dto.classId,
              sectionId,
              status: rec.status,
              note,
              markedByUserId,
            },
          });
          marked++;
          continue;
        }
        if (shiftId) {
          await tx.studentAttendance.upsert({
            where: {
              schoolId_studentId_date_shiftId: {
                schoolId,
                studentId: rec.studentId,
                date,
                shiftId,
              },
            },
            create,
            update: { status: rec.status, note, markedByUserId },
          });
        } else {
          const existing = await tx.studentAttendance.findFirst({
            where: { schoolId, studentId: rec.studentId, date, shiftId: null },
            select: { id: true },
          });
          if (existing) {
            await tx.studentAttendance.update({
              where: { id: existing.id },
              data: { status: rec.status, note, markedByUserId },
            });
          } else {
            await tx.studentAttendance.create({ data: create });
          }
        }
        marked++;
      }

      return {
        date: dto.date,
        marked,
        skipped,
        overwritten: priorByOthers.length,
        overwrittenFrom: await this.namesFor(
          tx,
          priorByOthers.map((r) => r.markedByUserId),
        ),
      };
    });

    // Parents of the children marked absent, if the school has asked for it.
    // After the register is saved, never as part of saving it: an officer's
    // marking must not fail because a phone number is wrong.
    this.autoSms.absent(
      schoolId,
      dto.records.filter((r) => r.status === "ABSENT").map((r) => r.studentId),
      dto.date,
    );

    return result;
  }

  /** Which register one mark belongs to, so its access can be checked. */
  async markOf(schoolId: string, id: string) {
    const row = await this.prisma.forTenant(schoolId, (tx) =>
      tx.studentAttendance.findUnique({
        where: { id },
        select: { classId: true, sectionId: true, shiftId: true, status: true, markedByUserId: true },
      }),
    );
    if (!row) throw new NotFoundException("That attendance record was not found.");
    return row;
  }

  /**
   * The reason for an excused day, which often arrives days after it: a letter
   * from the clinic, a call from home. So the day being locked does not refuse
   * it — nothing in the register itself changes — but what the school decided
   * about officers changing each other's registers still holds.
   */
  async setNote(
    schoolId: string,
    id: string,
    note: string | null,
    row: { markedByUserId: string | null },
    me: { userId: string; role: string },
  ) {
    if (me.role === "ATTENDANCE_OFFICER") {
      const policy = (await this.rulesFor(schoolId)).rules?.officerEdits ?? "ALWAYS";
      if (
        policy === "NEVER" ||
        (policy === "OWN" && row.markedByUserId && row.markedByUserId !== me.userId)
      ) {
        throw new BadRequestException(
          "Your school does not let you change this register. Ask an administrator.",
        );
      }
    }
    const { count } = await this.prisma.forTenant(schoolId, (tx) =>
      tx.studentAttendance.updateMany({
        where: { id, status: "EXCUSED" },
        data: { note: noteFor("EXCUSED", note) },
      }),
    );
    if (!count) throw new BadRequestException("A note can only be added to an excused day.");
    return { id, note: noteFor("EXCUSED", note) ?? null };
  }

  /** Roster for a section (+ shift) on a date: every active student + their status. */
  async list(
    schoolId: string,
    classId: string,
    sectionId: string | null,
    dateStr: string,
    shiftId?: string | null,
  ) {
    const date = parseDate(dateStr);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const records = await tx.studentAttendance.findMany({
        where: { classId, sectionId, date, shiftId: shiftId ?? null },
        select: { studentId: true, status: true, note: true },
      });

      // A register taken before the school had shifts carries no shiftId, and
      // the marking screen will not open a day without one. Scoped to a shift,
      // the query found nothing, the day came back empty, and the screen
      // painted every child with the school's default status: a student marked
      // Late in September reopened as Present, and saving wrote a second row
      // beside the first. Fall back to the unshifted register for anyone this
      // shift has nothing for — never to another named shift, which is a
      // different register on purpose.
      if (shiftId) {
        const already = new Set(records.map((r) => r.studentId));
        const unshifted = await tx.studentAttendance.findMany({
          where: { classId, sectionId, date, shiftId: null },
          select: { studentId: true, status: true, note: true },
        });
        for (const r of unshifted) {
          if (!already.has(r.studentId)) records.push(r);
        }
      }

      // Whose register this is depends on the class's year, not on whether
      // anything has been marked yet. In the current year the roll is the
      // class as it stands — a half-marked day must still list everyone left
      // to mark. In a year that has ended the class has been refilled by the
      // one below, so the register belongs to whoever was marked in it.
      const cls = await tx.class.findFirst({
        where: { id: classId },
        select: { academicYear: { select: { isActive: true } } },
      });
      const currentYear = cls?.academicYear.isActive ?? true;
      const markedIds = records.map((r) => r.studentId);
      // In register order with each child's S/N, so the attendance sheet
      // numbers students exactly as the students page does.
      const students = await inRegisterOrder(
        tx,
        classId,
        sectionId,
        await tx.student.findMany({
          where: currentYear
            ? { ...studentInClassWhere(classId, sectionId), status: "ACTIVE" }
            : { id: { in: markedIds } },
          select: { id: true, code: true, fullName: true, gender: true },
        }),
      );
      const byStudent = new Map(records.map((r) => [r.studentId, r]));
      return {
        date: dateStr,
        // How much of this day is already on record. Without it the screen
        // cannot tell an untaken register from one where everybody really was
        // present — both arrive as a column of Present — so an officer can
        // overwrite a morning's work believing it was blank.
        markedCount: students.filter((s) => byStudent.has(s.id)).length,
        roster: students.map((s) => ({
          ...s,
          status: byStudent.get(s.id)?.status ?? null,
          note: byStudent.get(s.id)?.note ?? null,
        })),
      };
    });
  }

  /**
   * One day of a class, every roll call side by side.
   *
   * A school that takes the register two or three times a day needs to see
   * the child who was there at 7:50 and gone by 10:40 — each register on its
   * own shows only a single Absent among the Presents. Columns are the shifts
   * this class takes (its own, or every active one when none are named), plus
   * any register taken without a shift that day.
   */
  async sessions(
    schoolId: string,
    classId: string,
    sectionId: string | null,
    dateStr: string,
  ) {
    const date = parseDate(dateStr);
    if (Number.isNaN(date.getTime())) throw new BadRequestException("Invalid date");
    return this.prisma.forTenant(schoolId, async (tx) => {
      const cls = await tx.class.findFirst({
        where: { id: classId },
        select: { id: true, name: true, attendanceShifts: { select: { shiftId: true } } },
      });
      if (!cls) throw new BadRequestException("Invalid class");

      const records = await tx.studentAttendance.findMany({
        where: { classId, date, ...(sectionId ? { sectionId } : {}) },
        select: { studentId: true, shiftId: true, status: true },
      });

      const own = cls.attendanceShifts.map((x) => x.shiftId);
      const usedIds = [...new Set(records.map((r) => r.shiftId).filter((x): x is string => !!x))];
      const shifts = await tx.attendanceShift.findMany({
        where: {
          OR: [
            own.length > 0 ? { id: { in: own } } : { status: "ACTIVE" },
            // A register already taken in a shift stays visible, even one
            // retired or no longer listed for the class.
            { id: { in: usedIds } },
          ],
        },
        select: { id: true, name: true, startTime: true, lockTime: true, orderIndex: true },
        orderBy: { orderIndex: "asc" },
      });
      const columns: { id: string | null; name: string; startTime: string | null }[] =
        shifts.map((x) => ({ id: x.id, name: x.name, startTime: x.startTime }));
      if (records.some((r) => r.shiftId === null)) {
        columns.unshift({ id: null, name: "No shift", startTime: null });
      }

      const students = await inRegisterOrder(
        tx,
        classId,
        sectionId,
        await tx.student.findMany({
          where: {
            OR: [
              { ...studentInClassWhere(classId, sectionId), status: "ACTIVE" },
              { id: { in: [...new Set(records.map((r) => r.studentId))] } },
            ],
          },
          select: { id: true, code: true, fullName: true, gender: true },
        }),
      );

      const key = (studentId: string, shiftId: string | null) => `${studentId}|${shiftId ?? ""}`;
      const statusOf = new Map(records.map((r) => [key(r.studentId, r.shiftId), r.status]));
      const rows = students.map((st) => {
        const statuses = columns.map((c) => statusOf.get(key(st.id, c.id)) ?? null);
        const marked = statuses.filter((x) => x !== null);
        const absent = marked.filter((x) => x === "ABSENT").length;
        return {
          ...st,
          statuses,
          // Present for one roll call and missing from another — the case
          // this view exists for.
          missedSome: absent > 0 && absent < marked.length,
          absentAll: marked.length > 0 && absent === marked.length,
        };
      });

      return {
        date: dateStr,
        className: cls.name,
        columns,
        taken: columns.map((c) => rows.filter((r) => r.statuses[columns.indexOf(c)] !== null).length),
        rows,
        summary: {
          students: rows.length,
          missedSome: rows.filter((r) => r.missedSome).length,
          absentAll: rows.filter((r) => r.absentAll).length,
        },
      };
    });
  }

  /**
   * Everything the attendance dashboard draws, in one request.
   *
   * Four questions a school asks every morning, answered from the attendance
   * rows themselves: how did today go, which registers are still outstanding,
   * is the school drifting over the last fortnight, and which classes and which
   * children are the problem.
   *
   * Aggregated in the database rather than by reading every row: a school with
   * a thousand students and a term of history would otherwise ship a hundred
   * thousand records to draw six numbers.
   */
  async overview(
    schoolId: string,
    dateStr: string,
    opts: { days?: number; classIds?: string[] } = {},
  ) {
    const date = parseDate(dateStr);
    const days = Math.min(Math.max(opts.days ?? 14, 1), 90);

    // The window ends on the day being viewed, not on today: looking back at
    // last Tuesday should show the fortnight up to last Tuesday.
    const from = new Date(date);
    from.setUTCDate(from.getUTCDate() - (days - 1));

    const scope =
      // An empty list is "no classes", which must stay empty rather than
      // read as "no limit" and hand back the whole school.
      opts.classIds
        ? { classId: { in: opts.classIds } }
        : {};

    return this.prisma.forTenant(schoolId, async (tx) => {
      const year = await tx.academicYear.findFirst({
        where: { isActive: true },
        select: { id: true },
      });

      const classes = await tx.class.findMany({
        where: {
          status: "ACTIVE",
          ...(year ? { academicYearId: year.id } : {}),
          ...(opts.classIds
            ? { id: { in: opts.classIds } }
            : {}),
        },
        select: { id: true, name: true, orderIndex: true },
        orderBy: { orderIndex: "asc" },
      });
      const classIds = classes.map((c) => c.id);
      const nameOf = new Map(classes.map((c) => [c.id, c.name]));

      if (classIds.length === 0) {
        return {
          date: dateStr,
          days,
          today: { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0, total: 0, expected: 0, rate: 0 },
          completion: { expected: 0, taken: 0, pending: 0, percent: 0 },
          previousRate: null as number | null,
          gender: {
            male: { present: 0, marked: 0, rate: 0 },
            female: { present: 0, marked: 0, rate: 0 },
          },
          registers: [] as {
            classId: string; className: string; section: string; shift: string;
            total: number; marked: number; present: number; absent: number;
            late: number; excused: number; state: string;
          }[],
          trend: [] as { date: string; rate: number; marked: number }[],
          byClass: [] as { classId: string; className: string; rate: number; marked: number }[],
          mostAbsent: [] as {
            studentId: string;
            code: string;
            fullName: string;
            className: string;
            absences: number;
          }[],
        };
      }

      // Yesterday is the comparison every attendance figure is read
      // against — "86% today" means nothing without it.
      const prev = new Date(date);
      prev.setUTCDate(prev.getUTCDate() - 1);

      const [
        todayGroups,
        roll,
        takenToday,
        windowRows,
        absentRows,
        genderRows,
        prevGroups,
        registerRows,
      ] = await Promise.all([
          tx.studentAttendance.groupBy({
            by: ["status"],
            where: { date, classId: { in: classIds } },
            _count: { _all: true },
          }),
          tx.student.count({
            where: { status: "ACTIVE", classId: { in: classIds } },
          }),
          // One register is one class on one day, so the distinct classes with
          // any row today is how many have actually been taken.
          tx.studentAttendance.findMany({
            where: { date, classId: { in: classIds } },
            select: { classId: true },
            distinct: ["classId"],
          }),
          tx.studentAttendance.groupBy({
            by: ["date", "status"],
            where: { date: { gte: from, lte: date }, classId: { in: classIds } },
            _count: { _all: true },
          }),
          tx.studentAttendance.groupBy({
            by: ["studentId"],
            where: {
              date: { gte: from, lte: date },
              classId: { in: classIds },
              status: "ABSENT",
            },
            _count: { _all: true },
            orderBy: { _count: { studentId: "desc" } },
            take: 10,
          }),
          // Attendance joined to the child, because the register does not
          // carry a gender and the split is asked for by class inspectors.
          tx.studentAttendance.findMany({
            where: { date, classId: { in: classIds } },
            select: { status: true, student: { select: { gender: true } } },
          }),
          tx.studentAttendance.groupBy({
            by: ["status"],
            where: { date: prev, classId: { in: classIds } },
            _count: { _all: true },
          }),
          // One row per class and shift — the unit somebody actually sits
          // down and takes. A class with two shifts is two jobs.
          tx.studentAttendance.groupBy({
            by: ["classId", "sectionId", "shiftId", "status"],
            where: { date, classId: { in: classIds } },
            _count: { _all: true },
          }),
        ]);

      const counts = { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 };
      for (const g of todayGroups) counts[g.status] = g._count._all;
      const marked =
        counts.PRESENT + counts.ABSENT + counts.LATE + counts.EXCUSED;
      // Late is still attendance: a child who arrived is not absent.
      const rate = marked
        ? Math.round(((counts.PRESENT + counts.LATE) / marked) * 100)
        : 0;

      // One point per day in the window, including the days nobody marked —
      // a chart that simply skips them draws a smooth line through a gap and
      // shows a school a trend that did not happen.
      const byDay = new Map<string, { present: number; marked: number }>();
      for (let i = 0; i < days; i += 1) {
        const d = new Date(from);
        d.setUTCDate(d.getUTCDate() + i);
        byDay.set(d.toISOString().slice(0, 10), { present: 0, marked: 0 });
      }
      for (const g of windowRows) {
        const key = g.date.toISOString().slice(0, 10);
        const slot = byDay.get(key);
        if (!slot) continue;
        slot.marked += g._count._all;
        if (g.status === "PRESENT" || g.status === "LATE") {
          slot.present += g._count._all;
        }
      }

      const classGroups = await tx.studentAttendance.groupBy({
        by: ["classId", "status"],
        where: { date: { gte: from, lte: date }, classId: { in: classIds } },
        _count: { _all: true },
      });
      const perClass = new Map<string, { present: number; marked: number }>();
      for (const g of classGroups) {
        const slot = perClass.get(g.classId) ?? { present: 0, marked: 0 };
        slot.marked += g._count._all;
        if (g.status === "PRESENT" || g.status === "LATE") {
          slot.present += g._count._all;
        }
        perClass.set(g.classId, slot);
      }

      // Male and female, present against marked. A school with nobody marked
      // gets zeroes rather than a division by nothing.
      const gender = { male: { present: 0, marked: 0 }, female: { present: 0, marked: 0 } };
      for (const r of genderRows) {
        const slot = r.student.gender === "FEMALE" ? gender.female : gender.male;
        slot.marked += 1;
        if (r.status === "PRESENT" || r.status === "LATE") slot.present += 1;
      }

      const prevCounts = { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 };
      for (const g of prevGroups) prevCounts[g.status] = g._count._all;
      const prevMarked =
        prevCounts.PRESENT + prevCounts.ABSENT + prevCounts.LATE + prevCounts.EXCUSED;
      const prevRate = prevMarked
        ? Math.round(((prevCounts.PRESENT + prevCounts.LATE) / prevMarked) * 100)
        : null;

      // Roll per class, so a register can say how many it is missing.
      const rollRows = await tx.student.groupBy({
        by: ["classId"],
        where: { status: "ACTIVE", classId: { in: classIds } },
        _count: { _all: true },
      });
      const rollOf = new Map(rollRows.map((r) => [r.classId, r._count._all]));

      const sectionIds = [
        ...new Set(
          registerRows
            .map((r) => r.sectionId)
            .filter((x): x is string => Boolean(x)),
        ),
      ];
      const shiftIds = [
        ...new Set(
          registerRows.map((r) => r.shiftId).filter((x): x is string => Boolean(x)),
        ),
      ];
      const [sections, shifts] = await Promise.all([
        sectionIds.length
          ? tx.section.findMany({
              where: { id: { in: sectionIds } },
              select: { id: true, name: true },
            })
          : Promise.resolve([]),
        shiftIds.length
          ? tx.attendanceShift.findMany({
              where: { id: { in: shiftIds } },
              select: { id: true, name: true },
            })
          : Promise.resolve([]),
      ]);
      const sectionName = new Map(sections.map((x) => [x.id, x.name]));
      const shiftLabel = new Map(shifts.map((x) => [x.id, x.name]));

      const regMap = new Map<
        string,
        { classId: string; sectionId: string | null; shiftId: string | null;
          present: number; absent: number; late: number; excused: number }
      >();
      for (const r of registerRows) {
        const key = `${r.classId}|${r.sectionId ?? ""}|${r.shiftId ?? ""}`;
        const cur =
          regMap.get(key) ??
          {
            classId: r.classId,
            sectionId: r.sectionId,
            shiftId: r.shiftId,
            present: 0,
            absent: 0,
            late: 0,
            excused: 0,
          };
        if (r.status === "PRESENT") cur.present += r._count._all;
        else if (r.status === "ABSENT") cur.absent += r._count._all;
        else if (r.status === "LATE") cur.late += r._count._all;
        else cur.excused += r._count._all;
        regMap.set(key, cur);
      }

      const registers = [...regMap.values()].map((r) => {
        const marked = r.present + r.absent + r.late + r.excused;
        const total = rollOf.get(r.classId) ?? marked;
        return {
          classId: r.classId,
          className: nameOf.get(r.classId) ?? "",
          section: r.sectionId ? (sectionName.get(r.sectionId) ?? "") : "",
          shift: r.shiftId ? (shiftLabel.get(r.shiftId) ?? "") : "",
          total,
          marked,
          present: r.present,
          absent: r.absent,
          late: r.late,
          excused: r.excused,
          // Partial is its own answer: a half-taken register is not done, and
          // calling it done is how an absent child goes unnoticed.
          state: marked >= total ? "COMPLETED" : "PARTIAL",
        };
      });

      const students = absentRows.length
        ? await tx.student.findMany({
            where: { id: { in: absentRows.map((a) => a.studentId) } },
            select: { id: true, code: true, fullName: true, classId: true },
          })
        : [];
      const studentOf = new Map(students.map((st) => [st.id, st]));

      return {
        date: dateStr,
        days,
        today: {
          ...counts,
          total: marked,
          /** Active children in scope — what a complete day would have marked. */
          expected: roll,
          rate,
        },
        completion: {
          expected: classIds.length,
          taken: takenToday.length,
          pending: Math.max(0, classIds.length - takenToday.length),
          percent: classIds.length
            ? Math.round((takenToday.length / classIds.length) * 100)
            : 0,
        },
        /** Yesterday's rate, or null when yesterday was not marked. */
        previousRate: prevRate,
        gender: {
          male: {
            ...gender.male,
            rate: gender.male.marked
              ? Math.round((gender.male.present / gender.male.marked) * 100)
              : 0,
          },
          female: {
            ...gender.female,
            rate: gender.female.marked
              ? Math.round((gender.female.present / gender.female.marked) * 100)
              : 0,
          },
        },
        registers: registers.sort(
          (a, b) =>
            a.className.localeCompare(b.className, undefined, { numeric: true }) ||
            a.section.localeCompare(b.section),
        ),
        trend: [...byDay.entries()].map(([d, v]) => ({
          date: d,
          rate: v.marked ? Math.round((v.present / v.marked) * 100) : 0,
          marked: v.marked,
        })),
        byClass: classes
          .map((c) => {
            const v = perClass.get(c.id) ?? { present: 0, marked: 0 };
            return {
              classId: c.id,
              className: c.name,
              rate: v.marked ? Math.round((v.present / v.marked) * 100) : 0,
              marked: v.marked,
            };
          })
          // A class nobody has marked has no rate to report, and showing it as
          // 0% reads as a catastrophe rather than as no data.
          .filter((c) => c.marked > 0),
        mostAbsent: absentRows
          .map((a) => {
            const st = studentOf.get(a.studentId);
            return {
              studentId: a.studentId,
              code: st?.code ?? "",
              fullName: st?.fullName ?? "",
              className: st ? (nameOf.get(st.classId) ?? "") : "",
              absences: a._count._all,
            };
          })
          .filter((r) => r.fullName),
      };
    });
  }

  /** Daily dashboard counts (optionally scoped to a class/section/shift). */
  async dashboard(
    schoolId: string,
    dateStr: string,
    classId?: string,
    sectionId?: string,
    shiftId?: string,
  ) {
    const date = parseDate(dateStr);
    const where: Prisma.StudentAttendanceWhereInput = { date };
    if (classId) where.classId = classId;
    if (sectionId) where.sectionId = sectionId;
    if (shiftId) where.shiftId = shiftId;

    return this.prisma.forTenant(schoolId, async (tx) => {
      const grouped = await tx.studentAttendance.groupBy({
        by: ["status"],
        where,
        _count: { _all: true },
      });
      const counts = { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 };
      for (const g of grouped) counts[g.status] = g._count._all;
      const total =
        counts.PRESENT + counts.ABSENT + counts.LATE + counts.EXCUSED;
      const percentage = total
        ? Math.round(((counts.PRESENT + counts.LATE) / total) * 100)
        : 0;
      return { date: dateStr, ...counts, total, presentPercentage: percentage };
    });
  }
}
