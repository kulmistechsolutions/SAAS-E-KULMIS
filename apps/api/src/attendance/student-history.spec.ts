import { BadRequestException } from "@nestjs/common";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dateWindow, historyWhere, noteFor, studentSheets, totalsOf } from "./student-history";
import { ScopeService } from "../scope/scope.service";
import { AttendanceReportsService } from "../reports/attendance-reports.service";

/**
 * The history report read only the newest 2,000 marks of the school, so in a
 * busy school hundreds of students came back as having no history at all, and
 * a student's own could not be asked for.
 */
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("a student's attendance history", () => {
  it("covers both ends of the period asked for", () => {
    expect(dateWindow({ dateFrom: "2026-11-01", dateTo: "2026-11-30" })).toEqual({
      date: { gte: d("2026-11-01"), lte: d("2026-11-30") },
    });
    expect(dateWindow({})).toEqual({});
  });

  it("refuses dates and statuses that make no sense", () => {
    expect(() => dateWindow({ dateFrom: "2026-12-01", dateTo: "2026-11-01" })).toThrow(BadRequestException);
    expect(() => dateWindow({ dateFrom: "yesterday" })).toThrow(BadRequestException);
    expect(() => dateWindow({ dateFrom: "2026-13-45" })).toThrow(BadRequestException);
    expect(() => historyWhere({ status: "SLEEPING" })).toThrow(BadRequestException);
  });

  it("counts late as attending and leaves the unmarked without a rate", () => {
    expect(totalsOf({ PRESENT: 6, LATE: 2, ABSENT: 1, EXCUSED: 1 })).toMatchObject({ total: 10, rate: 80 });
    expect(totalsOf({}).rate).toBeNull();
  });

  it("gives each student their own marks, in day and roll-call order", async () => {
    const student = (id: string) => ({
      id, code: id, fullName: id, phone: "61", class: { name: "Grade 2" }, section: null, parent: null,
    });
    const tx = {
      student: { findMany: async () => [student("a"), student("b")] },
      studentAttendance: {
        findMany: async () => [
          { studentId: "a", classId: "c1", date: d("2026-11-02"), status: "ABSENT", shift: { name: "PM", orderIndex: 1 } },
          { studentId: "a", classId: "c1", date: d("2026-11-02"), status: "PRESENT", shift: { name: "AM", orderIndex: 0 } },
          { studentId: "a", classId: "c1", date: d("2026-11-01"), status: "LATE", shift: null },
        ],
      },
      class: { findMany: async () => [{ id: "c1", name: "Grade 1" }] },
    };
    const [a, b] = await studentSheets(tx as never, {}, {});
    expect(a!.rows.map((r) => [r.date, r.shift, r.status])).toEqual([
      ["2026-11-01", null, "LATE"],
      ["2026-11-02", "AM", "PRESENT"],
      ["2026-11-02", "PM", "ABSENT"],
    ]);
    // The class it was taken in, not the one the student sits in today.
    expect(a!.rows[0]!.className).toBe("Grade 1");
    expect(a!.totals).toMatchObject({ present: 1, late: 1, absent: 1, total: 3 });
    expect(b!.totals.total).toBe(0);
  });

  it("searches the whole school's history in the database, within what the user may see", async () => {
    const seen: { where?: Record<string, unknown> } = {};
    const tx = {
      studentAttendance: {
        groupBy: async () => [{ status: "PRESENT", _count: { _all: 26024 } }],
        findMany: async (q: { where: Record<string, unknown> }) => {
          seen.where = q.where;
          return [];
        },
      },
    };
    const prisma = { forTenant: (_: string, fn: (t: unknown) => unknown) => fn(tx) };
    const scopeWhere = { classId: { in: ["mine"] } };
    const report = await new AttendanceReportsService(prisma as never).build("s1", "student-history", {
      search: "Asha", dateFrom: "2026-11-01", dateTo: "2026-11-30", shiftId: "am", status: "ABSENT", scopeWhere,
    });
    expect(seen.where).toMatchObject({
      date: { gte: d("2026-11-01"), lte: d("2026-11-30") },
      shiftId: "am",
      status: "ABSENT",
      AND: [scopeWhere],
    });
    expect(JSON.stringify(seen.where)).toContain('"contains":"Asha"');
    // Cut short, it says so instead of passing for the whole.
    expect(report.summary[0]).toEqual({ label: "Records", value: "0 newest of 26024" });
  });

  it("shows a teacher the classes they teach, an officer the ones they were given, the head everything", async () => {
    const tx = {
      attendanceAssignment: {
        findMany: async (q: { where: { userId: string } }) =>
          q.where.userId === "officer" ? [{ classId: "g1", sectionId: null }] : [],
      },
      teacherAssignment: { findMany: async () => [{ classId: "g2", sectionId: "a" }] },
    };
    const scope = new ScopeService({ forTenant: (_: string, fn: (t: unknown) => unknown) => fn(tx) } as never);
    const who = (userId: string, role: string, permissionRole = role) => ({ schoolId: "s1", userId, role, permissionRole });
    expect(await scope.attendanceScope(who("officer", "ATTENDANCE_OFFICER"))).toEqual([{ classId: "g1", sectionId: null }]);
    expect(await scope.attendanceScope(who("teacher", "TEACHER", "custom-role-id"))).toEqual([{ classId: "g2", sectionId: "a" }]);
    expect(await scope.attendanceScope(who("head", "ADMINISTRATOR"))).toBeNull();
    // Given nothing, sees nothing — not everything.
    expect(scope.attendeeWhere(await scope.attendanceScope(who("new", "ATTENDANCE_OFFICER")))).toEqual({
      OR: [{ classId: { in: [] } }, { extraClasses: { some: { classId: { in: [] } } } }],
    });
  });
});

describe("the reason a student was excused", () => {
  it("is kept on an excused day only", () => {
    expect(noteFor("EXCUSED", "  Clinic ")).toBe("Clinic");
    expect(noteFor("EXCUSED", "   ")).toBeNull();
    expect(noteFor("ABSENT", "Clinic")).toBeNull();
    expect(noteFor("PRESENT")).toBeNull();
  });

  it("stays when a screen that knows nothing of it saves the register again", () => {
    expect(noteFor("EXCUSED")).toBeUndefined();
  });

  it("is not sent to the parent or student portal", () => {
    for (const f of ["parent-portal/parent-portal.service.ts", "student-portal/student-portal.service.ts"]) {
      const src = readFileSync(join(__dirname, "..", f), "utf8");
      const reads = src.split("studentAttendance.findMany(").slice(1);
      expect(reads.length).toBeGreaterThan(0);
      for (const r of reads) expect(r.slice(0, 200)).toContain("omit: { note: true }");
    }
  });
});
