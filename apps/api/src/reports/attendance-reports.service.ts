import { byName, compareNames, comparePeople } from "../common/names";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { ReportData } from "./fee-reports.service";
import {
  dateWindow,
  historyWhere,
  studentSheets,
  totalsOf,
  type HistoryFilters,
} from "../attendance/student-history";

export interface AttendanceReportFilters {
  academicYear?: string;
  date?: string;
  month?: string;
  className?: string;
  /** One division of the school; blank covers them all. */
  divisionId?: string;
  section?: string;
  status?: string;
  /** Teacher-attendance shift enum (MORNING/AFTERNOON) — see teacherDaily/teacherMonthly. */
  shift?: string;
  /** Student-attendance shift id (AttendanceShift.id) — schools can define any number of named shifts. */
  shiftId?: string;
  /** A stretch of days; takes the place of `month` when either is given. */
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  /** What this user may see (ScopeService.studentWhere). Empty = everything. */
  scopeWhere?: Record<string, unknown>;
}

/** The most rows one history report carries; past it the report says so. */
const HISTORY_LIMIT = 20000;

/** The days a report covers: the dates given, else the month, else all. */
function periodWhere(f: AttendanceReportFilters) {
  if (f.dateFrom || f.dateTo) return dateWindow(f);
  const range = monthRange(f.month);
  return range ? { date: range } : {};
}

function monthRange(value?: string): { gte: Date; lt: Date } | null {
  const m = value ? /^(\d{4})-(\d{2})$/.exec(value) : null;
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return {
    gte: new Date(Date.UTC(year, month - 1, 1)),
    lt: new Date(Date.UTC(month === 12 ? year + 1 : year, month % 12, 1)),
  };
}

function dateOnly(value?: string): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

function pct(present: number, total: number): string {
  return total > 0 ? `${((present / total) * 100).toFixed(1)}%` : "—";
}

/**
 * Every status counted on its own. The reports showed Present and at most
 * Absent, so a school reading a student's history could not see how often
 * they were late or excused. Rate counts Late as attending, as it always has.
 */
function statusCounts(statuses: string[]) {
  const c = { present: 0, late: 0, absent: 0, excused: 0 };
  for (const st of statuses) {
    if (st === "PRESENT") c.present += 1;
    else if (st === "LATE") c.late += 1;
    else if (st === "ABSENT") c.absent += 1;
    else if (st === "EXCUSED") c.excused += 1;
  }
  return c;
}

function statusSummary(statuses: string[]) {
  const c = statusCounts(statuses);
  return [
    { label: "Present", value: String(c.present) },
    { label: "Late", value: String(c.late) },
    { label: "Absent", value: String(c.absent) },
    { label: "Excused", value: String(c.excused) },
    { label: "Rate", value: pct(c.present + c.late, statuses.length) },
  ];
}

/**
 * Student attendance reports, computed straight from student_attendance.
 *
 * Previously these were built in the browser by fetching one day's roster at
 * a time (fetchStudentRecordsForDate) — correct for a single day, but the
 * Monthly/Class/Section/History reports never actually used their `month`
 * filter, so selecting a month silently fell back to "today" every time,
 * making the whole category look broken. This queries the real date range
 * server-side instead, and treats section purely as an optional narrowing
 * filter — a class with no sections at all must still report normally.
 */
/**
 * Who to call about a student. An attendance list is read to chase absences,
 * and a school asked for the parent's phone on it so the office can ring home
 * straight from the printout instead of looking each child up.
 */
const STUDENT_CONTACT = {
  code: true,
  fullName: true,
  phone: true,
  parent: { select: { name: true, phone: true } },
} as const;

const PARENT_COLUMNS = [
  { key: "parent", label: "Parent" },
  { key: "parentPhone", label: "Parent Phone" },
];

type Contact = {
  phone: string | null;
  parent: { name: string; phone: string } | null;
} | null | undefined;

/** The parent's phone, or the student's own when no parent number is held. */
function parentContact(s: Contact) {
  return {
    parent: s?.parent?.name || "—",
    parentPhone: s?.parent?.phone || s?.phone || "—",
  };
}

function contactMatches(s: Contact, q: string): boolean {
  return [s?.parent?.phone, s?.phone, s?.parent?.name].some(
    (v) => !!v && v.toLowerCase().includes(q),
  );
}

@Injectable()
export class AttendanceReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async build(
    schoolId: string,
    slug: string,
    filters: AttendanceReportFilters,
  ): Promise<ReportData> {
    switch (slug) {
      case "student-monthly":
        return this.monthly(schoolId, filters);
      case "student-class":
        return this.byGroup(schoolId, filters, "class");
      case "student-section":
        return this.byGroup(schoolId, filters, "section");
      case "student-history":
        return this.history(schoolId, filters);
      case "teacher-daily":
        return this.teacherDaily(schoolId, filters);
      case "teacher-monthly":
        return this.teacherMonthly(schoolId, filters, "list");
      case "teacher-shift":
        return this.teacherMonthly(schoolId, filters, "byShift");
      case "student-daily":
      default:
        return this.daily(schoolId, filters);
    }
  }

  /**
   * Every student with how they attended over the period, one line each — the
   * list a student's own history is opened from.
   *
   * Students nobody marked are listed too, with no rate rather than 0%: "not
   * recorded" and "never came" are different facts about a child.
   */
  async studentList(schoolId: string, filters: AttendanceReportFilters) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const classId = await this.resolveClassId(tx, schoolId, filters.className, filters.academicYear);
      if (filters.className && !classId) return { students: [] };
      const sectionId = await this.resolveSectionId(tx, schoolId, classId, filters.section);
      const classes = await this.classScope(tx, classId, filters.divisionId);
      const scope = filters.scopeWhere ?? {};
      const inClass = { ...classes, ...(sectionId ? { sectionId } : {}) };

      const counts = await tx.studentAttendance.groupBy({
        by: ["studentId", "status"],
        where: {
          ...historyWhere({ ...filters, status: undefined }),
          AND: [scope],
          ...inClass,
        },
        _count: { _all: true },
      });
      const byStudent = new Map<string, Record<string, number>>();
      for (const c of counts) {
        const cur = byStudent.get(c.studentId) ?? {};
        cur[c.status] = c._count._all;
        byStudent.set(c.studentId, cur);
      }

      const students = await tx.student.findMany({
        where: {
          OR: [
            { id: { in: [...byStudent.keys()] } },
            { status: "ACTIVE", AND: [scope], ...inClass },
          ],
        },
        select: {
          id: true,
          ...STUDENT_CONTACT,
          class: { select: { name: true, orderIndex: true } },
          section: { select: { name: true } },
        },
      });
      return {
        students: students
          .sort(
            (a, b) =>
              a.class.orderIndex - b.class.orderIndex ||
              compareNames(a.class.name, b.class.name) ||
              comparePeople(a, b),
          )
          .map((s) => ({
            id: s.id,
            code: s.code,
            name: s.fullName,
            className: s.class.name,
            section: s.section?.name ?? null,
            parent: s.parent?.name ?? null,
            parentPhone: s.parent?.phone || s.phone || null,
            ...totalsOf(byStudent.get(s.id) ?? {}),
          })),
      };
    });
  }

  /** The full history of up to 60 students at a time, for printing a class. */
  sheets(
    schoolId: string,
    studentIds: string[],
    filters: HistoryFilters,
    scopeWhere: Record<string, unknown> = {},
  ) {
    return this.prisma.forTenant(schoolId, (tx) =>
      studentSheets(tx, { id: { in: studentIds.slice(0, 60) }, AND: [scopeWhere] }, filters),
    );
  }

  /** The classes a report covers: the one named, else its division's, else all. */
  private async classScope(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    classId: string | undefined,
    divisionId: string | undefined,
  ): Promise<{ classId?: string | { in: string[] } }> {
    if (classId) return { classId };
    if (!divisionId) return {};
    const rows = await tx.class.findMany({ where: { divisionId }, select: { id: true } });
    return { classId: { in: rows.map((r) => r.id) } };
  }

  private async resolveClassId(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    schoolId: string,
    className?: string,
    academicYear?: string,
  ): Promise<string | undefined> {
    if (!className) return undefined;
    const year = academicYear
      ? await tx.academicYear.findFirst({ where: { schoolId, name: academicYear }, select: { id: true } })
      : await tx.academicYear.findFirst({ where: { schoolId, isActive: true }, select: { id: true } });
    if (!year) return undefined;
    const cls = await tx.class.findFirst({
      where: { schoolId, academicYearId: year.id, name: className },
      select: { id: true },
    });
    return cls?.id;
  }

  private async resolveSectionId(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    schoolId: string,
    classId: string | undefined,
    section?: string,
  ): Promise<string | undefined> {
    if (!section || !classId) return undefined;
    const sec = await tx.section.findFirst({
      where: { schoolId, classId, name: section },
      select: { id: true },
    });
    return sec?.id;
  }

  private async daily(schoolId: string, filters: AttendanceReportFilters): Promise<ReportData> {
    const date = dateOnly(filters.date) ?? new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    return this.prisma.forTenant(schoolId, async (tx) => {
      const classId = await this.resolveClassId(tx, schoolId, filters.className, filters.academicYear);
      const sectionId = await this.resolveSectionId(tx, schoolId, classId, filters.section);
      if (filters.className && !classId) {
        return { columns: [], rows: [], summary: [{ label: "Records", value: "0" }] };
      }

      const rows = await tx.studentAttendance.findMany({
        where: {
          date,
          AND: [filters.scopeWhere ?? {}],
          ...(await this.classScope(tx, classId, filters.divisionId)),
          ...(sectionId ? { sectionId } : {}),
          ...(filters.status ? { status: filters.status as never } : {}),
          ...(filters.shiftId ? { shiftId: filters.shiftId } : {}),
        },
        include: {
          student: { select: STUDENT_CONTACT },
          shift: { select: { name: true } },
        },
        orderBy: [{ createdAt: "asc" }],
      });
      // classId/sectionId on the row are historical (as marked), so class/section
      // names are looked up once rather than per-row.
      const classIds = [...new Set(rows.map((r) => r.classId))];
      const sectionIds = [...new Set(rows.map((r) => r.sectionId).filter((v): v is string => !!v))];
      const [classes, sections] = await Promise.all([
        classIds.length ? tx.class.findMany({ where: { id: { in: classIds } }, select: { id: true, name: true } }) : [],
        sectionIds.length ? tx.section.findMany({ where: { id: { in: sectionIds } }, select: { id: true, name: true } }) : [],
      ]);
      const classById = new Map(classes.map((c) => [c.id, c.name]));
      const sectionById = new Map(sections.map((s) => [s.id, s.name]));

      const q = filters.search?.trim().toLowerCase();
      const filtered = q
        ? rows.filter(
            (r) =>
              r.student.fullName.toLowerCase().includes(q) ||
              r.student.code.toLowerCase().includes(q) ||
              contactMatches(r.student, q),
          )
        : rows;
      // Class by class, A–Z: the order the register itself is in, whatever
      // order the marks were saved in.
      const classOf = (r: (typeof rows)[number]) => classById.get(r.classId) ?? "";
      filtered.sort(
        (a, b) =>
          compareNames(classOf(a), classOf(b)) || comparePeople(a.student, b.student),
      );

      return {
        columns: [
          { key: "student", label: "Student" },
          { key: "code", label: "ID", mono: true },
          { key: "className", label: "Class" },
          { key: "section", label: "Section" },
          ...PARENT_COLUMNS,
          { key: "shift", label: "Shift" },
          { key: "date", label: "Date" },
          { key: "status", label: "Status" },
          ...(filtered.some((r) => r.note) ? [{ key: "note", label: "Note" }] : []),
        ],
        rows: filtered.map((r) => ({
          studentId: r.studentId,
          student: r.student.fullName,
          code: r.student.code,
          className: classById.get(r.classId) ?? "—",
          section: r.sectionId ? (sectionById.get(r.sectionId) ?? "—") : "—",
          ...parentContact(r.student),
          shift: r.shift?.name ?? "—",
          date: r.date.toISOString().slice(0, 10),
          status: r.status,
          note: r.note ?? "",
        })),
        summary: [
          { label: "Records", value: String(filtered.length) },
          ...statusSummary(filtered.map((r) => r.status)),
        ],
      };
    });
  }

  private async monthly(schoolId: string, filters: AttendanceReportFilters): Promise<ReportData> {
    const period = periodWhere(filters);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const classId = await this.resolveClassId(tx, schoolId, filters.className, filters.academicYear);
      const sectionId = await this.resolveSectionId(tx, schoolId, classId, filters.section);
      if (filters.className && !classId) {
        return { columns: [], rows: [], summary: [{ label: "Students", value: "0" }] };
      }

      const rows = await tx.studentAttendance.findMany({
        where: {
          ...period,
          AND: [filters.scopeWhere ?? {}],
          ...(filters.shiftId ? { shiftId: filters.shiftId } : {}),
          ...(await this.classScope(tx, classId, filters.divisionId)),
          ...(sectionId ? { sectionId } : {}),
        },
        select: { studentId: true, status: true },
      });

      const studentIds = [...new Set(rows.map((r) => r.studentId))];
      const students = studentIds.length
        ? await tx.student.findMany({
            where: { id: { in: studentIds } },
            select: {
              id: true,
              ...STUDENT_CONTACT,
              class: { select: { name: true } },
              section: { select: { name: true } },
            },
          })
        : [];
      const studentById = new Map(students.map((s) => [s.id, s]));

      const byStudent = new Map<string, { statuses: string[]; present: number; total: number }>();
      for (const r of rows) {
        const cur = byStudent.get(r.studentId) ?? { statuses: [], present: 0, total: 0 };
        cur.total += 1;
        cur.statuses.push(r.status);
        // Attending: present or late — what the rate has always counted.
        if (r.status === "PRESENT" || r.status === "LATE") cur.present += 1;
        byStudent.set(r.studentId, cur);
      }

      const q = filters.search?.trim().toLowerCase();
      const entries = [...byStudent.entries()].filter(([id]) => {
        if (!q) return true;
        const s = studentById.get(id);
        return s ? s.fullName.toLowerCase().includes(q) || s.code.toLowerCase().includes(q) : false;
      });
      // Class by class, A–Z.
      const whose = (id: string) => studentById.get(id);
      entries.sort(
        ([a], [b]) =>
          compareNames(whose(a)?.class.name ?? "", whose(b)?.class.name ?? "") ||
          compareNames(whose(a)?.fullName ?? "", whose(b)?.fullName ?? ""),
      );

      const totalRate =
        entries.length > 0
          ? entries.reduce((sum, [, v]) => sum + v.present / v.total, 0) / entries.length
          : 0;

      return {
        columns: [
          { key: "student", label: "Student" },
          { key: "code", label: "ID", mono: true },
          { key: "className", label: "Class" },
          { key: "section", label: "Section" },
          ...PARENT_COLUMNS,
          { key: "presentOnly", label: "Present", align: "right" },
          { key: "late", label: "Late", align: "right" },
          { key: "absent", label: "Absent", align: "right" },
          { key: "excused", label: "Excused", align: "right" },
          { key: "total", label: "Total Days", align: "right" },
          { key: "rate", label: "Attendance %", align: "right" },
        ],
        rows: entries.map(([id, v]) => {
          const s = studentById.get(id);
          return {
            studentId: id,
            student: s?.fullName ?? "—",
            code: s?.code ?? "—",
            className: s?.class.name ?? "—",
            section: s?.section?.name ?? "—",
            ...parentContact(s),
            ...(() => {
              const c = statusCounts(v.statuses);
              return { presentOnly: c.present, late: c.late, absent: c.absent, excused: c.excused };
            })(),
            total: v.total,
            rate: pct(v.present, v.total),
          };
        }),
        summary: [
          { label: "Students", value: String(entries.length) },
          { label: "Average Attendance", value: `${(totalRate * 100).toFixed(1)}%` },
          ...statusSummary(entries.flatMap(([, v]) => v.statuses)).slice(0, 4),
        ],
      };
    });
  }

  private async byGroup(
    schoolId: string,
    filters: AttendanceReportFilters,
    mode: "class" | "section",
  ): Promise<ReportData> {
    const period = periodWhere(filters);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const classId = await this.resolveClassId(tx, schoolId, filters.className, filters.academicYear);
      if (filters.className && !classId) {
        return { columns: [], rows: [], summary: [{ label: "Groups", value: "0" }] };
      }

      const rows = await tx.studentAttendance.findMany({
        where: {
          ...period,
          AND: [filters.scopeWhere ?? {}],
          ...(filters.shiftId ? { shiftId: filters.shiftId } : {}),
          ...(await this.classScope(tx, classId, filters.divisionId)),
        },
        select: { classId: true, sectionId: true, status: true },
      });

      const classIds = [...new Set(rows.map((r) => r.classId))];
      const sectionIds = [...new Set(rows.map((r) => r.sectionId).filter((v): v is string => !!v))];
      const [classes, sections] = await Promise.all([
        classIds.length ? tx.class.findMany({ where: { id: { in: classIds } }, select: { id: true, name: true } }) : [],
        sectionIds.length ? tx.section.findMany({ where: { id: { in: sectionIds } }, select: { id: true, name: true } }) : [],
      ]);
      const classById = new Map(classes.map((c) => [c.id, c.name]));
      const sectionById = new Map(sections.map((s) => [s.id, s.name]));

      const byGroup = new Map<string, { present: number; total: number }>();
      for (const r of rows) {
        const key =
          mode === "section"
            ? `${classById.get(r.classId) ?? "—"} — ${r.sectionId ? (sectionById.get(r.sectionId) ?? "—") : "—"}`
            : (classById.get(r.classId) ?? "—");
        const cur = byGroup.get(key) ?? { present: 0, total: 0 };
        cur.total += 1;
        if (r.status === "PRESENT" || r.status === "LATE") cur.present += 1;
        byGroup.set(key, cur);
      }

      return {
        columns: [
          { key: "group", label: mode === "section" ? "Class / Section" : "Class" },
          { key: "rate", label: "Attendance %", align: "right" },
          { key: "present", label: "Present", align: "right" },
          { key: "total", label: "Records", align: "right" },
        ],
        rows: [...byGroup.entries()]
          .sort((a, b) => compareNames(a[0], b[0]))
          .map(([group, v]) => ({
            group,
            rate: pct(v.present, v.total),
            present: v.present,
            total: v.total,
          })),
        summary: [{ label: "Groups", value: String(byGroup.size) }],
      };
    });
  }

  private async history(schoolId: string, filters: AttendanceReportFilters): Promise<ReportData> {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const classId = await this.resolveClassId(tx, schoolId, filters.className, filters.academicYear);
      const sectionId = await this.resolveSectionId(tx, schoolId, classId, filters.section);
      if (filters.className && !classId) {
        return { columns: [], rows: [], summary: [{ label: "Records", value: "0" }] };
      }

      // Searched in the database: looking through only the newest rows is how
      // a student with older marks used to come back as having none.
      const q = filters.search?.trim();
      const text = q ? { contains: q, mode: "insensitive" as const } : null;
      const where = {
        ...historyWhere({ shiftId: filters.shiftId, status: filters.status }),
        ...periodWhere(filters),
        AND: [filters.scopeWhere ?? {}],
        ...(await this.classScope(tx, classId, filters.divisionId)),
        ...(sectionId ? { sectionId } : {}),
        ...(text
          ? {
              student: {
                OR: [
                  { fullName: text },
                  { code: text },
                  { phone: text },
                  { parent: { OR: [{ name: text }, { phone: text }] } },
                ],
              },
            }
          : {}),
      };
      const counts = await tx.studentAttendance.groupBy({ by: ["status"], where, _count: { _all: true } });
      const total = totalsOf(Object.fromEntries(counts.map((c) => [c.status, c._count._all])));
      const rows = await tx.studentAttendance.findMany({
        where,
        include: {
          student: { select: STUDENT_CONTACT },
          shift: { select: { name: true } },
        },
        orderBy: [{ date: "desc" }, { student: { fullName: "asc" } }],
        take: HISTORY_LIMIT,
      });

      const classIds = [...new Set(rows.map((r) => r.classId))];
      const sectionIds = [...new Set(rows.map((r) => r.sectionId).filter((v): v is string => !!v))];
      const [classes, sections] = await Promise.all([
        classIds.length ? tx.class.findMany({ where: { id: { in: classIds } }, select: { id: true, name: true } }) : [],
        sectionIds.length ? tx.section.findMany({ where: { id: { in: sectionIds } }, select: { id: true, name: true } }) : [],
      ]);
      const classById = new Map(classes.map((c) => [c.id, c.name]));
      const sectionById = new Map(sections.map((s) => [s.id, s.name]));
      // Newest day first, and each day class by class, A–Z.
      const classOf = (r: (typeof rows)[number]) => classById.get(r.classId) ?? "";
      rows.sort(
        (a, b) =>
          b.date.getTime() - a.date.getTime() ||
          compareNames(classOf(a), classOf(b)) ||
          comparePeople(a.student, b.student),
      );

      return {
        columns: [
          { key: "student", label: "Student" },
          { key: "code", label: "ID", mono: true },
          { key: "className", label: "Class" },
          { key: "section", label: "Section" },
          ...PARENT_COLUMNS,
          { key: "shift", label: "Shift" },
          { key: "date", label: "Date" },
          { key: "status", label: "Status" },
        ],
        rows: rows.map((r) => ({
          studentId: r.studentId,
          student: r.student.fullName,
          code: r.student.code,
          className: classById.get(r.classId) ?? "—",
          section: r.sectionId ? (sectionById.get(r.sectionId) ?? "—") : "—",
          ...parentContact(r.student),
          shift: r.shift?.name ?? "—",
          date: r.date.toISOString().slice(0, 10),
          status: r.status,
        })),
        summary: [
          {
            label: "Records",
            value:
              total.total > rows.length
                ? `${rows.length} newest of ${total.total}`
                : String(total.total),
          },
          { label: "Present", value: String(total.present) },
          { label: "Late", value: String(total.late) },
          { label: "Absent", value: String(total.absent) },
          { label: "Excused", value: String(total.excused) },
          { label: "Rate", value: pct(total.present + total.late, total.total) },
        ],
      };
    });
  }

  private async teacherDaily(schoolId: string, filters: AttendanceReportFilters): Promise<ReportData> {
    const date = dateOnly(filters.date) ?? new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    return this.prisma.forTenant(schoolId, async (tx) => {
      const rows = await tx.teacherAttendance.findMany({
        where: {
          date,
          ...(filters.status ? { status: filters.status as never } : {}),
          ...(filters.shift ? { shiftId: filters.shift } : {}),
        },
        include: {
          teacher: { select: { code: true, fullName: true } },
          shift: { select: { name: true } },
        },
        orderBy: [{ createdAt: "asc" }],
      });
      const q = filters.search?.trim().toLowerCase();
      const filtered = q
        ? rows.filter(
            (r) =>
              r.teacher.fullName.toLowerCase().includes(q) ||
              r.teacher.code.toLowerCase().includes(q),
          )
        : rows;
      return {
        columns: [
          { key: "teacher", label: "Teacher" },
          { key: "code", label: "ID", mono: true },
          { key: "date", label: "Date" },
          { key: "shift", label: "Shift" },
          { key: "status", label: "Status" },
        ],
        rows: byName(filtered, (r) => r.teacher.fullName).map((r) => ({
          teacher: r.teacher.fullName,
          code: r.teacher.code,
          date: r.date.toISOString().slice(0, 10),
          shift: r.shift?.name ?? "—",
          status: r.status,
        })),
        summary: [
          { label: "Records", value: String(filtered.length) },
          { label: "Present", value: String(filtered.filter((r) => r.status === "PRESENT").length) },
        ],
      };
    });
  }

  private async teacherMonthly(
    schoolId: string,
    filters: AttendanceReportFilters,
    mode: "list" | "byShift",
  ): Promise<ReportData> {
    const range = monthRange(filters.month);
    const shift = filters.shift;
    return this.prisma.forTenant(schoolId, async (tx) => {
      const rows = await tx.teacherAttendance.findMany({
        where: {
          ...(range ? { date: { gte: range.gte, lt: range.lt } } : {}),
          ...(shift ? { shiftId: shift } : {}),
        },
        select: {
          teacherId: true,
          status: true,
          shift: { select: { name: true } },
        },
      });

      if (mode === "byShift") {
        const byShift = new Map<string, { present: number; total: number }>();
        for (const r of rows) {
          const label = r.shift?.name ?? "—";
          const cur = byShift.get(label) ?? { present: 0, total: 0 };
          cur.total += 1;
          if (r.status === "PRESENT" || r.status === "LATE") cur.present += 1;
          byShift.set(label, cur);
        }
        return {
          columns: [
            { key: "group", label: "Shift" },
            { key: "rate", label: "Attendance %", align: "right" },
            { key: "present", label: "Present", align: "right" },
            { key: "total", label: "Records", align: "right" },
          ],
          rows: [...byShift.entries()].map(([group, v]) => ({
            group,
            rate: pct(v.present, v.total),
            present: v.present,
            total: v.total,
          })),
          summary: [{ label: "Shifts", value: String(byShift.size) }],
        };
      }

      const teacherIds = [...new Set(rows.map((r) => r.teacherId))];
      const teachers = teacherIds.length
        ? await tx.teacher.findMany({ where: { id: { in: teacherIds } }, select: { id: true, code: true, fullName: true } })
        : [];
      const teacherById = new Map(teachers.map((t) => [t.id, t]));

      const byTeacher = new Map<string, { present: number; total: number }>();
      for (const r of rows) {
        const cur = byTeacher.get(r.teacherId) ?? { present: 0, total: 0 };
        cur.total += 1;
        if (r.status === "PRESENT" || r.status === "LATE") cur.present += 1;
        byTeacher.set(r.teacherId, cur);
      }

      const q = filters.search?.trim().toLowerCase();
      const entries = [...byTeacher.entries()].filter(([id]) => {
        if (!q) return true;
        const t = teacherById.get(id);
        return t ? t.fullName.toLowerCase().includes(q) || t.code.toLowerCase().includes(q) : false;
      });

      return {
        columns: [
          { key: "teacher", label: "Teacher" },
          { key: "code", label: "ID", mono: true },
          { key: "present", label: "Present Days", align: "right" },
          { key: "total", label: "Total Days", align: "right" },
          { key: "rate", label: "Attendance %", align: "right" },
        ],
        rows: byName(entries, ([id]) => teacherById.get(id)?.fullName ?? "").map(([id, v]) => {
          const t = teacherById.get(id);
          return {
            teacher: t?.fullName ?? "—",
            code: t?.code ?? "—",
            present: v.present,
            total: v.total,
            rate: pct(v.present, v.total),
          };
        }),
        summary: [{ label: "Teachers", value: String(entries.length) }],
      };
    });
  }
}
