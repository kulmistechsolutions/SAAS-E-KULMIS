import { readFileSync } from "node:fs";
import { join } from "node:path";
import { markSpecialAttendanceSchema, saveSpecialGroupSchema } from "@ekulmis/shared";
import { registerDay } from "./special-groups.service";

const root = join(__dirname, "../..");
const now = Date.parse("2026-12-27T22:30:00Z");

describe("the day of a special register", () => {
  it("allows today, also where it is already tomorrow", () => {
    expect(registerDay("2026-12-27", false, now)).toEqual(new Date("2026-12-27T00:00:00Z"));
    expect(registerDay("2026-12-28", false, now)).toEqual(new Date("2026-12-28T00:00:00Z"));
  });
  it("refuses a day that has not come, even to the administrator", () => {
    expect(() => registerDay("2026-12-30", true, now)).toThrow("not come yet");
  });
  it("keeps old registers for the administrator", () => {
    expect(registerDay("2026-12-20", false, now)).toBeInstanceOf(Date);
    expect(() => registerDay("2026-12-10", false, now)).toThrow("administrator");
    expect(registerDay("2026-01-10", true, now)).toBeInstanceOf(Date);
  });
  it.each(["2026-02-31", "27/12/2026", ""])("refuses %p", (d) => {
    expect(() => registerDay(d, true, now)).toThrow("valid date");
  });
});

describe("the group form", () => {
  const time = { name: "Morning", days: [6, 0], startTime: "08:00", endTime: "09:00" };
  it("needs a name, a time, and days on every time", () => {
    expect(saveSpecialGroupSchema.safeParse({ name: "Hifz", sessions: [time] }).success).toBe(true);
    expect(saveSpecialGroupSchema.safeParse({ name: " ", sessions: [time] }).success).toBe(false);
    expect(saveSpecialGroupSchema.safeParse({ name: "Hifz", sessions: [] }).success).toBe(false);
    expect(saveSpecialGroupSchema.safeParse({ name: "Hifz", sessions: [{ ...time, days: [] }] }).success).toBe(false);
  });
  it("refuses an end before the start and an unknown mark", () => {
    expect(
      saveSpecialGroupSchema.safeParse({ name: "Hifz", sessions: [{ ...time, endTime: "07:00" }] }).success,
    ).toBe(false);
    expect(
      markSpecialAttendanceSchema.safeParse({
        sessionId: "s",
        date: "2026-12-27",
        records: [{ studentId: "a", status: "SICK" }],
      }).success,
    ).toBe(false);
  });
});

describe("special attendance stands apart", () => {
  const sql = readFileSync(join(root, "prisma/migrations/20261227120000_special_attendance/migration.sql"), "utf8");
  const service = readFileSync(join(__dirname, "special-groups.service.ts"), "utf8");

  it("locks every one of its tables to the school", () => {
    const tables = [...sql.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]);
    expect(tables).toHaveLength(5);
    for (const name of tables) {
      expect(sql).toContain(`ALTER TABLE "${name}" ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`ALTER TABLE "${name}" FORCE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`CREATE POLICY "${name}_tenant_isolation"`);
    }
  });
  it("changes no existing table and never touches the class registers", () => {
    const altered = [...sql.matchAll(/ALTER TABLE "(\w+)"/g)].map((m) => m[1]);
    expect(altered.every((n) => n!.startsWith("special_"))).toBe(true);
    expect(sql).not.toMatch(/DROP|DELETE FROM|UPDATE "/);
    expect(service).not.toMatch(/tx\.(studentAttendance|attendanceShift|attendanceAssignment)\b/);
  });
});
