import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BalanceEngineService, parseMonthKey } from "./balance-engine.service";

/**
 * On 1 January, with January live, Maankaab turned Fee Management back to
 * December: the card read $28 owed, the list behind it $18. The $10 was a
 * student who had left. A month other than the live one now comes from the
 * same engine, so the card and the list cannot differ.
 */
type Charge = { studentId: string; year: number; month: number; amount: number; paidAmount: number; status: string };
const charge = (studentId: string, year: number, month: number, amount: number, paidAmount = 0): Charge => ({
  studentId, year, month, amount, paidAmount, status: paidAmount >= amount ? "PAID" : "UNPAID",
});
const student = (id: string, status: string, monthlyFee: number) => ({
  id, code: id, fullName: id, status, monthlyFee, feeWaived: false, class: { name: "Grade 6" }, section: null,
});

const students = [student("paid", "ACTIVE", 10), student("owes", "ACTIVE", 8), student("left", "INACTIVE", 10)];
const charges = [
  charge("paid", 2026, 12, 10, 10), charge("paid", 2027, 1, 10),
  charge("owes", 2026, 12, 8), charge("owes", 2027, 1, 8),
  charge("left", 2026, 12, 10),
];

const aggregate = jest.fn(async (_: any) => ({ _sum: { amount: 0 } }));
const tx = {
  monthlyFeeActivation: { findFirst: async () => ({ year: 2027, month: 1 }) },
  academicYear: { findFirst: async () => null },
  student: { findMany: async ({ where }: any) => students.filter((s) => s.status === where.status) },
  feeCharge: {
    findMany: async ({ where }: any) =>
      charges.filter((c) => where.studentId.in.includes(c.studentId)).map((c, i) => ({ id: String(i), kind: "MONTHLY", label: null, ...c })),
  },
  payment: { aggregate },
};
const engine = new BalanceEngineService({ forTenant: (_: string, fn: any) => fn(tx) } as never);
const dec = parseMonthKey("2026-12")!;

describe("a month other than the live one", () => {
  it("leaves out a student who has left, on the card and in the list", async () => {
    const pos = await engine.schoolPosition("s", {}, dec);
    const list = await engine.allPositions("s", {}, dec);
    const owed = list.flatMap((p) => p.lines).filter((l) => l.monthKey === "2026-12").reduce((n, l) => n + l.outstanding, 0);
    expect(pos).toMatchObject({ monthKey: "2026-12", expectedThisMonth: 18, outstandingThisMonth: 8, outstanding: 8 });
    expect(owed).toBe(pos.outstandingThisMonth);
    expect(pos.students).toMatchObject({ total: 2, paid: 1, unpaid: 1 });
    expect(list.filter((p) => p.state === "UNPAID")).toHaveLength(1);
  });

  it("does not hold January against December's classes", async () => {
    const [grade] = (await engine.analytics("s", {}, dec)).byClass;
    expect(grade).toMatchObject({ expected: 18, collected: 10, outstanding: 8 });
  });

  it("counts the money that month took", async () => {
    aggregate.mockClear();
    await engine.schoolPosition("s", {}, dec);
    expect(aggregate.mock.calls[0][0].where.paidAt.gte.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("still answers for the live month when none is asked", async () => {
    expect(await engine.schoolPosition("s")).toMatchObject({
      monthKey: "2027-01", liveMonth: { monthKey: "2027-01" }, outstandingThisMonth: 18, outstanding: 26,
    });
  });

  it("refuses what is not a month", () => {
    for (const k of ["2026-13", "2026-1", "december", "2026-12-01"]) expect(parseMonthKey(k)).toBeNull();
  });

  it("is what the page asks for", () => {
    const web = (f: string) => readFileSync(join(__dirname, "../../../web/src", f), "utf8");
    expect(web("app/(app)/finance/page.tsx")).toContain("showMonthPosition(month");
    expect(web("components/fees/metric-breakdown-dialog.tsx")).toContain('q.set("month"');
    expect(web("components/fees/collection-charts.tsx")).toContain('q.set("month"');
  });
});
