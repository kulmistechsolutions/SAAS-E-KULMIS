import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { byName } from "../common/names";
import { inNameOrder } from "../students/roster";
import { AttendanceReportsService } from "./attendance-reports.service";

/**
 * A school prints a sheet, fills it in by hand and types it back in later. If
 * the paper and the screen hold the children in different orders, one child's
 * attendance or marks land on another, so every list is A–Z by one rule.
 */
const CLASSES = [
  { id: "c2", name: "Grade 2" },
  { id: "c10", name: "Grade 10" },
];
const mark = (id: string, classId: string, fullName: string, day = "2026-12-28") => ({
  id,
  classId,
  sectionId: null,
  studentId: id,
  status: "PRESENT",
  date: new Date(`${day}T00:00:00.000Z`),
  shift: null,
  student: { id, code: id, fullName, phone: null, parent: null },
});

function service(marks: unknown[]) {
  const tx = {
    studentAttendance: {
      findMany: async () => [...marks],
      groupBy: async () => [{ status: "PRESENT", _count: { _all: marks.length } }],
    },
    class: { findMany: async () => CLASSES, findFirst: async () => null },
    section: { findMany: async () => [], findFirst: async () => null },
  };
  const prisma = { forTenant: (_: string, fn: (t: typeof tx) => unknown) => fn(tx) };
  return new AttendanceReportsService(prisma as never) as unknown as Record<
    "daily" | "history",
    (school: string, filters: object) => Promise<{ rows: { student: string }[] }>
  >;
}

describe("attendance on paper is A–Z", () => {
  it("lists a day class by class and A–Z, whatever order it was marked in", async () => {
    const { rows } = await service([
      mark("1", "c10", "Aamina"),
      mark("2", "c2", "Zakariye"),
      mark("3", "c2", "bile"),
      mark("4", "c2", "  Caasha   Cali"),
    ]).daily("s", { date: "2026-12-28" });
    expect(rows.map((r) => r.student.trim())).toEqual(["bile", "Caasha   Cali", "Zakariye", "Aamina"]);
  });

  it("keeps the newest day first in a history, and A–Z within the day", async () => {
    const { rows } = await service([
      mark("1", "c2", "Aamina", "2026-12-27"),
      mark("2", "c2", "Zakariye"),
      mark("3", "c2", "Bile"),
    ]).history("s", {});
    expect(rows.map((r) => r.student)).toEqual(["Bile", "Zakariye", "Aamina"]);
  });
});

describe("one order everywhere", () => {
  it("gives a list from the database the register's own order", () => {
    const rows = [
      { code: "STD2", fullName: "Maxamed Cali" },
      { code: "STD10", fullName: "Maxamed Cali" },
      { code: "STD1", fullName: " Zahra" },
      { code: "STD3", fullName: "Axmed  Yuusuf" },
      { code: "STD4", fullName: "axmed Aadan" },
    ];
    const codes = byName(rows, (r) => r.fullName).map((r) => r.code);
    expect(codes).toEqual(["STD4", "STD3", "STD2", "STD10", "STD1"]);
    expect(inNameOrder(rows as never[]).map((r: { code: string }) => r.code)).toEqual(codes);
  });

  it("leaves no page sorting people by the browser's own rule", () => {
    const web = join(__dirname, "../../../web/src");
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && /(fullName|studentName|parentName)\.localeCompare/.test(readFileSync(path, "utf8")))
          bad.push(path);
      }
    };
    walk(web);
    expect(bad).toEqual([]);
  });
});
