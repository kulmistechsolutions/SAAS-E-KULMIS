import { byName } from "../common/names";
import { roundMoney } from "@ekulmis/shared";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { cardBatchSettingsSchema } from "./card-designs.service";

/**
 * Generation history and reprints (PRD §24-27).
 *
 * A reprint is a NEW row that points back at the card it replaces — it never
 * edits the original and never touches the student record, so the permanent
 * Student ID printed on a replacement is the same one that was on the lost card.
 */

export const recordCardIssuesSchema = z.object({
  cardType: z.enum(["STUDENT_ID", "EXAM_CARD", "CLEARANCE_CARD", "CUSTOM_CARD"]),
  styleId: z.string().min(1).max(60),
  orientation: z.enum(["PORTRAIT", "LANDSCAPE"]),
  academicYear: z.string().max(40).optional(),
  isReprint: z.boolean().optional(),
  reprintOfId: z.string().max(40).optional(),
  reprintReason: z.string().max(200).optional(),
  students: z
    .array(
      z.object({
        studentId: z.string().min(1).max(40),
        studentCode: z.string().min(1).max(60),
        studentName: z.string().min(1).max(200),
        className: z.string().max(120).optional(),
        section: z.string().max(120).optional(),
      }),
    )
    .min(1)
    // A batch is one class or one school; the cap stops a malformed client
    // writing an unbounded number of rows in a single call.
    .max(5000),
  /** How the set looks, so it can be opened again later. */
  settings: cardBatchSettingsSchema.optional(),
});

/** Sent with a print or export: the design may have changed since Generate. */
export const markPrintedSchema = z.object({
  settings: cardBatchSettingsSchema.optional(),
});
export type CardBatchSettings = z.infer<typeof cardBatchSettingsSchema>;

export type RecordCardIssuesInput = z.infer<typeof recordCardIssuesSchema>;

export const voidCardIssueSchema = z.object({
  reason: z.string().min(1).max(200),
});

export const clearanceQuerySchema = z.object({
  studentIds: z.array(z.string().min(1).max(40)).min(1).max(5000),
});

export interface CardIssueRow {
  id: string;
  studentId: string;
  studentCode: string;
  studentName: string;
  cardType: string;
  styleId: string;
  orientation: string;
  academicYear: string | null;
  className: string | null;
  section: string | null;
  batchId: string;
  status: string;
  isReprint: boolean;
  reprintReason: string | null;
  voidReason: string | null;
  createdAt: string;
  /** How many times this student has been issued this card type in total. */
  issueCount?: number;
}

export interface CardBatchRow {
  batchId: string;
  className: string | null;
  cardType: string;
  academicYear: string | null;
  cards: number;
  createdAt: string;
  /** False for sets made before their design was kept: reopened with today's. */
  exact: boolean;
}

/**
 * One division's issues, matched on the class printed on the card: the class
 * name belongs to the same division every year, so old cards sort too. A
 * division nobody has, or with no classes, matches nothing.
 */
async function issuesOf(
  tx: Prisma.TransactionClient,
  divisionId: string | undefined,
): Promise<{ className?: { in: string[] } }> {
  if (!divisionId) return {};
  const classes = await tx.class.findMany({
    where: { divisionId },
    distinct: ["name"],
    select: { name: true },
  });
  return { className: { in: classes.map((c) => c.name) } };
}

@Injectable()
export class CardIssuesService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    schoolId: string,
    userId: string | undefined,
    input: RecordCardIssuesInput,
  ): Promise<{ batchId: string; recorded: number }> {
    const batchId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date();
    const rows = input.students.map((s) => ({
      schoolId,
      studentId: s.studentId,
      studentCode: s.studentCode,
      studentName: s.studentName,
      cardType: input.cardType,
      styleId: input.styleId,
      orientation: input.orientation,
      academicYear: input.academicYear ?? null,
      className: s.className ?? null,
      section: s.section ?? null,
      batchId,
      status: "GENERATED",
      isReprint: input.isReprint ?? false,
      reprintOfId: input.reprintOfId ?? null,
      reprintReason: input.reprintReason ?? null,
      issuedByUserId: userId ?? null,
      updatedAt: now,
    }));

    await this.prisma.forTenant(schoolId, async (tx) => {
      // createMany in one statement: a class of 40 would otherwise be 40 round
      // trips to a remote database and can exceed the transaction timeout.
      await tx.cardIssue.createMany({ data: rows });
      if (input.settings) {
        await tx.cardBatch.create({ data: { id: batchId, schoolId, settings: input.settings } });
      }
      if (input.isReprint && input.reprintOfId) {
        // Mark the card being replaced, so history shows which one is dead.
        await tx.cardIssue.updateMany({
          where: { id: input.reprintOfId },
          data: { status: "REPLACED", updatedAt: now },
        });
      }
    });

    return { batchId, recorded: rows.length };
  }

  /**
   * Void one record (issued in error, wrong batch, wrong template).
   *
   * The row is kept and marked CANCELLED rather than deleted — a school must be
   * able to see that a card was issued and then cancelled, and a deleted row
   * would let the log quietly disagree with what was actually handed out.
   */
  async voidIssue(
    schoolId: string,
    id: string,
    reason: string,
  ): Promise<{ updated: number }> {
    const res = await this.prisma.forTenant(schoolId, (tx) =>
      tx.cardIssue.updateMany({
        where: { id, status: { not: "CANCELLED" } },
        data: { status: "CANCELLED", voidReason: reason, voidedAt: new Date(), updatedAt: new Date() },
      }),
    );
    return { updated: res.count };
  }

  /** Flag a whole batch as actually sent to a printer. */
  async markPrinted(
    schoolId: string,
    batchId: string,
    settings?: CardBatchSettings,
  ): Promise<{ updated: number }> {
    const res = await this.prisma.forTenant(schoolId, async (tx) => {
      const done = await tx.cardIssue.updateMany({
        where: { batchId, status: "GENERATED" },
        data: { status: "PRINTED", updatedAt: new Date() },
      });
      // Only for a set this school really has: the id comes from the client.
      if (settings && (await tx.cardIssue.count({ where: { batchId } })) > 0) {
        await tx.cardBatch.upsert({
          where: { id: batchId },
          create: { id: batchId, schoolId, settings },
          update: { settings },
        });
      }
      return done;
    });
    return { updated: res.count };
  }

  /**
   * The generated sets, newest first, one row per class in each set, so the
   * office can pick a class and find its cards.
   */
  async batches(schoolId: string, className?: string, divisionId?: string): Promise<CardBatchRow[]> {
    const { groups, saved } = await this.prisma.forTenant(schoolId, async (tx) => {
      const groups = await tx.cardIssue.groupBy({
        by: ["batchId", "className", "cardType", "academicYear"],
        where: {
          status: { not: "CANCELLED" },
          isReprint: false,
          AND: [await issuesOf(tx, divisionId), className ? { className } : {}],
        },
        _count: { _all: true },
        _min: { createdAt: true },
        orderBy: { _min: { createdAt: "desc" } },
        take: 300,
      });
      const saved = await tx.cardBatch.findMany({
        where: { id: { in: groups.map((g) => g.batchId) } },
        select: { id: true },
      });
      return { groups, saved };
    });
    const exact = new Set(saved.map((b) => b.id));
    return groups.map((g) => ({
      batchId: g.batchId,
      className: g.className,
      cardType: g.cardType,
      academicYear: g.academicYear,
      cards: g._count._all,
      createdAt: (g._min.createdAt ?? new Date(0)).toISOString(),
      exact: exact.has(g.batchId),
    }));
  }

  /** One set: who is in it and how it was made (null for sets made before that was kept). */
  async batch(schoolId: string, batchId: string) {
    const [issues, saved] = await this.prisma.forTenant(schoolId, async (tx) => [
      await tx.cardIssue.findMany({
        where: { batchId, status: { not: "CANCELLED" } },
        orderBy: { studentName: "asc" },
        select: {
          studentId: true, studentName: true, className: true, section: true, academicYear: true,
          cardType: true, styleId: true, orientation: true, createdAt: true,
        },
      }),
      await tx.cardBatch.findUnique({ where: { id: batchId }, select: { settings: true } }),
    ]);
    if (issues.length === 0) throw new NotFoundException("Those cards were not found");
    const first = issues[0]!;
    return {
      batchId,
      cardType: first.cardType,
      styleId: first.styleId,
      orientation: first.orientation,
      createdAt: first.createdAt.toISOString(),
      settings: saved?.settings ?? null,
      students: byName(issues, (i) => i.studentName).map((i) => ({
        studentId: i.studentId,
        className: i.className,
        section: i.section,
        academicYear: i.academicYear,
      })),
    };
  }

  async list(
    schoolId: string,
    filters: {
      search?: string;
      cardType?: string;
      status?: string;
      limit?: number;
      divisionId?: string;
    },
  ): Promise<CardIssueRow[]> {
    const take = Math.min(Math.max(filters.limit ?? 200, 1), 500);
    const q = filters.search?.trim();

    const rows = await this.prisma.forTenant(schoolId, async (tx) =>
      tx.cardIssue.findMany({
        where: {
          ...(await issuesOf(tx, filters.divisionId)),
          ...(filters.cardType ? { cardType: filters.cardType } : {}),
          ...(filters.status ? { status: filters.status } : {}),
          ...(q
            ? {
                OR: [
                  { studentName: { contains: q, mode: "insensitive" as const } },
                  { studentCode: { contains: q, mode: "insensitive" as const } },
                ],
              }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        take,
      }),
    );

    // Total issues per student+type, so the UI can show "reprinted 2 times"
    // without the caller running a query per row.
    const counts = await this.prisma.forTenant(schoolId, (tx) =>
      tx.cardIssue.groupBy({
        by: ["studentId", "cardType"],
        _count: { _all: true },
      }),
    );
    const countByKey = new Map(
      counts.map((c) => [`${c.studentId}|${c.cardType}`, c._count._all]),
    );

    return rows.map((r) => ({
      id: r.id,
      studentId: r.studentId,
      studentCode: r.studentCode,
      studentName: r.studentName,
      cardType: r.cardType,
      styleId: r.styleId,
      orientation: r.orientation,
      academicYear: r.academicYear,
      className: r.className,
      section: r.section,
      batchId: r.batchId,
      status: r.status,
      isReprint: r.isReprint,
      reprintReason: r.reprintReason,
      voidReason: r.voidReason,
      createdAt: r.createdAt.toISOString(),
      issueCount: countByKey.get(`${r.studentId}|${r.cardType}`) ?? 1,
    }));
  }

  /**
   * Real clearance status per student (PRD §23).
   *
   * A clearance card that says "Cleared" because someone picked it from a
   * dropdown is worth nothing — the status is computed from what the student
   * actually owes: unpaid fee charges and books still out on loan. Both are
   * fetched in one query each rather than per student, because a whole class
   * would otherwise be dozens of round trips to a remote database.
   */
  async clearance(
    schoolId: string,
    studentIds: string[],
  ): Promise<
    { studentId: string; feesOwed: number; booksOut: number; status: string; detail: string }[]
  > {
    if (studentIds.length === 0) return [];

    const [charges, loans] = await this.prisma.forTenant(schoolId, async (tx) => [
      await tx.feeCharge.findMany({
        where: { studentId: { in: studentIds }, status: { not: "PAID" } },
        select: { studentId: true, amount: true, paidAmount: true },
      }),
      await tx.bookLoan.findMany({
        where: { studentId: { in: studentIds }, returnedAt: null },
        select: { studentId: true },
      }),
    ]);

    const owed = new Map<string, number>();
    for (const c of charges) {
      // A charge can be part-paid, so the debt is the remainder, not the total.
      const rest = Math.max(0, roundMoney(c.amount - c.paidAmount));
      if (rest > 0) owed.set(c.studentId, (owed.get(c.studentId) ?? 0) + rest);
    }
    const books = new Map<string, number>();
    for (const l of loans) books.set(l.studentId, (books.get(l.studentId) ?? 0) + 1);

    return studentIds.map((studentId) => {
      const feesOwed = owed.get(studentId) ?? 0;
      const booksOut = books.get(studentId) ?? 0;
      const cleared = feesOwed === 0 && booksOut === 0;
      const parts: string[] = [];
      if (feesOwed > 0) parts.push(`Fees ${feesOwed}`);
      if (booksOut > 0) parts.push(`${booksOut} book${booksOut === 1 ? "" : "s"} out`);
      return {
        studentId,
        feesOwed,
        booksOut,
        status: cleared ? "Cleared" : "Pending",
        detail: cleared ? "No outstanding fees or library items" : parts.join(" · "),
      };
    });
  }

  /**
   * ID card reports (PRD §29).
   *
   * The two lists are the ones a school actually acts on: students who cannot
   * be issued a usable card because they have no photo, and students who have
   * never been issued one at all.
   */
  async report(schoolId: string, divisionId?: string): Promise<{
    counts: Record<string, number>;
    withoutPhotos: { code: string; name: string; className: string; section: string }[];
    withoutCards: { code: string; name: string; className: string; section: string }[];
  }> {
    const counts = await this.summary(schoolId, divisionId);

    const [students, issued] = await this.prisma.forTenant(schoolId, async (tx) => [
      await tx.student.findMany({
        where: { status: "ACTIVE", ...(divisionId ? { class: { divisionId } } : {}) },
        select: {
          id: true, code: true, fullName: true, photoKey: true,
          class: { select: { name: true } },
          section: { select: { name: true } },
        },
        orderBy: [{ fullName: "asc" }, { code: "asc" }],
      }).then((rows) => byName(rows, (r) => r.fullName)),
      // One distinct query instead of a per-student lookup — a school with
      // thousands of students would otherwise be thousands of round trips.
      await tx.cardIssue.findMany({
        where: { status: { not: "CANCELLED" } },
        distinct: ["studentId"],
        select: { studentId: true },
      }),
    ]);

    const hasCard = new Set(issued.map((i) => i.studentId));
    const row = (s: (typeof students)[number]) => ({
      code: s.code,
      name: s.fullName,
      className: s.class?.name ?? "",
      section: s.section?.name ?? "",
    });

    const withoutPhotos = students.filter((s) => !s.photoKey).map(row);
    const withoutCards = students.filter((s) => !hasCard.has(s.id)).map(row);

    return {
      counts: {
        ...counts,
        activeStudents: students.length,
        withoutPhotos: withoutPhotos.length,
        withoutCards: withoutCards.length,
      },
      withoutPhotos,
      withoutCards,
    };
  }

  /** Headline numbers for the ID reports (PRD §29). */
  async summary(schoolId: string, divisionId?: string): Promise<Record<string, number>> {
    const [byStatus, reprints, students] = await this.prisma.forTenant(
      schoolId,
      async (tx) => {
        const mine = await issuesOf(tx, divisionId);
        return [
          await tx.cardIssue.groupBy({ by: ["status"], where: mine, _count: { _all: true } }),
          await tx.cardIssue.count({ where: { ...mine, isReprint: true } }),
          await tx.cardIssue.findMany({
            where: { ...mine, status: { not: "CANCELLED" } },
            distinct: ["studentId"],
            select: { studentId: true },
          }),
        ] as const;
      },
    );
    const out: Record<string, number> = {
      generated: 0,
      printed: 0,
      replaced: 0,
      cancelled: 0,
      reprints,
      studentsWithCards: students.length,
    };
    for (const g of byStatus) {
      const key = g.status.toLowerCase();
      if (key in out) out[key] = g._count._all;
    }
    out.total = byStatus.reduce((n, g) => n + g._count._all, 0);
    return out;
  }
}
