import { byName } from "../common/names";
import { BadRequestException } from "@nestjs/common";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * One student's attendance over any stretch of time.
 *
 * Shared by the student's own profile, the attendance history list and the
 * sheets printed for a whole class, so the three can never disagree about how
 * often a child was absent.
 */
type Tx = Parameters<Parameters<PrismaService["forTenant"]>[1]>[0];

export type StudentStatus = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";
const STATUSES: StudentStatus[] = ["PRESENT", "ABSENT", "LATE", "EXCUSED"];

export interface HistoryFilters {
  dateFrom?: string;
  dateTo?: string;
  shiftId?: string;
  status?: string;
}

export interface StatusTotals {
  present: number;
  late: number;
  absent: number;
  excused: number;
  total: number;
  /** Present or late, out of everything marked. Null when nothing was. */
  rate: number | null;
}

function day(value: string | undefined, name: string): Date | undefined {
  if (!value) return undefined;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  if (!d || Number.isNaN(d.getTime())) {
    throw new BadRequestException(`${name} is not a valid date.`);
  }
  return d;
}

/** The days asked for, both ends included. Nothing asked for is every day. */
export function dateWindow(f: { dateFrom?: string; dateTo?: string }): {
  date?: { gte?: Date; lte?: Date };
} {
  const gte = day(f.dateFrom, "From date");
  const lte = day(f.dateTo, "To date");
  if (!gte && !lte) return {};
  if (gte && lte && gte > lte) {
    throw new BadRequestException("The from date is after the to date.");
  }
  return { date: { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } };
}

export function historyWhere(f: HistoryFilters) {
  if (f.status && !STATUSES.includes(f.status as StudentStatus)) {
    throw new BadRequestException("Unknown attendance status.");
  }
  return {
    ...dateWindow(f),
    ...(f.shiftId ? { shiftId: f.shiftId } : {}),
    ...(f.status ? { status: f.status as StudentStatus } : {}),
  };
}

/**
 * What a save does to the note: only an excused day has one, and a screen that
 * did not send it (undefined) leaves what is there.
 */
export function noteFor(status: string, note?: string | null): string | null | undefined {
  if (status !== "EXCUSED") return null;
  return note === undefined ? undefined : note?.trim() || null;
}

export function totalsOf(count: Partial<Record<string, number>>): StatusTotals {
  const present = count.PRESENT ?? 0;
  const late = count.LATE ?? 0;
  const absent = count.ABSENT ?? 0;
  const excused = count.EXCUSED ?? 0;
  const total = present + late + absent + excused;
  return {
    present,
    late,
    absent,
    excused,
    total,
    rate: total ? Math.round(((present + late) / total) * 1000) / 10 : null,
  };
}

/** Every mark of these students in the window, oldest first. */
export async function studentSheets(
  tx: Tx,
  studentWhere: Record<string, unknown>,
  filters: HistoryFilters,
) {
  const students = await tx.student.findMany({
    where: studentWhere,
    select: {
      id: true,
      code: true,
      fullName: true,
      phone: true,
      class: { select: { name: true } },
      section: { select: { name: true } },
      parent: { select: { name: true, phone: true } },
    },
    orderBy: { fullName: "asc" },
  }).then((rows) => byName(rows, (r) => r.fullName));
  if (students.length === 0) return [];

  const records = await tx.studentAttendance.findMany({
    where: { studentId: { in: students.map((s) => s.id) }, ...historyWhere(filters) },
    select: {
      id: true,
      studentId: true,
      classId: true,
      date: true,
      status: true,
      note: true,
      shift: { select: { name: true, orderIndex: true } },
    },
    orderBy: [{ date: "asc" }],
  });
  // The class a mark was taken in, which after a promotion is not today's.
  const classes = await tx.class.findMany({
    where: { id: { in: [...new Set(records.map((r) => r.classId))] } },
    select: { id: true, name: true },
  });
  const className = new Map(classes.map((c) => [c.id, c.name]));

  const byStudent = new Map<string, typeof records>();
  for (const r of records) {
    const list = byStudent.get(r.studentId);
    if (list) list.push(r);
    else byStudent.set(r.studentId, [r]);
  }

  return students.map((s) => {
    const mine = (byStudent.get(s.id) ?? []).sort(
      (a, b) =>
        a.date.getTime() - b.date.getTime() ||
        (a.shift?.orderIndex ?? -1) - (b.shift?.orderIndex ?? -1),
    );
    const count: Record<string, number> = {};
    for (const r of mine) count[r.status] = (count[r.status] ?? 0) + 1;
    return {
      student: {
        id: s.id,
        code: s.code,
        name: s.fullName,
        className: s.class?.name ?? null,
        section: s.section?.name ?? null,
        parent: s.parent?.name ?? null,
        parentPhone: s.parent?.phone || s.phone || null,
      },
      totals: totalsOf(count),
      rows: mine.map((r) => ({
        id: r.id,
        date: r.date.toISOString().slice(0, 10),
        status: r.status,
        note: r.note,
        shift: r.shift?.name ?? null,
        className: className.get(r.classId) ?? null,
      })),
    };
  });
}
