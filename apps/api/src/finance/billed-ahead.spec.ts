import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BalanceEngineService, type ChargeLine } from "./balance-engine.service";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * MAANKAAB set January up on 29 December. Fee Management moved to January and
 * said $901 was owed across every month; the main dashboard still said $180,
 * and the fee page counted the 87 families who had paid December in full as
 * "Partial".
 */
type Rules = {
  toLines(rows: unknown[], liveYm: number, free: boolean): ChargeLine[];
  billedUpTo(
    positions: { free: boolean; lines: ChargeLine[] }[],
    through: { ym: number; monthKey: string },
  ): { monthKey: string; outstanding: number; outstandingInMonth: number; partial: number };
};
const rules = new BalanceEngineService(null as unknown as PrismaService) as unknown as Rules;

const charge = (year: number, month: number, amount: number, paidAmount = 0, status = "UNPAID") => ({
  id: `${year}-${month}`, kind: "MONTHLY", label: null, year, month, amount, paidAmount, status,
});
const student = (rows: unknown[], free = false) => ({
  free,
  lines: rules.toLines(rows, 202612, free),
});
const JAN = { ym: 202701, monthKey: "2027-01" };
const DEC = { ym: 202612, monthKey: "2026-12" };

describe("what is owed once next month is set up early", () => {
  const school = [
    student([charge(2026, 12, 5, 5, "PAID"), charge(2027, 1, 5)]),
    student([charge(2026, 12, 7), charge(2027, 1, 7)]),
  ];

  it("holds both open months and says which part is the new one", () => {
    expect(rules.billedUpTo(school, JAN)).toEqual({
      monthKey: "2027-01", outstanding: 19, outstandingInMonth: 12, partial: 0,
    });
  });

  it("is the ordinary debt when nothing is set up ahead", () => {
    expect(rules.billedUpTo(school, DEC)).toEqual({
      monthKey: "2026-12", outstanding: 7, outstandingInMonth: 7, partial: 0,
    });
  });

  it("leaves out withdrawn charges and months never set up", () => {
    const s = student([charge(2027, 1, 5, 0, "INACTIVE"), charge(2027, 2, 5)]);
    expect(rules.billedUpTo([s], JAN).outstanding).toBe(0);
  });

  it("counts a part-paid month, and only that, as partial", () => {
    const s = student([charge(2026, 12, 5, 5, "PAID"), charge(2027, 1, 5, 2, "PARTIAL")]);
    expect(rules.billedUpTo([s], JAN).partial).toBe(1);
  });

  it("keeps the browser on the same meaning of partial", () => {
    const store = readFileSync(join(__dirname, "../../../web/src/lib/fees/store.ts"), "utf8");
    expect(store).not.toContain("paidUpTo(");
    expect(store.match(/hasPartPaidMonth\(/g)).toHaveLength(3);
  });
});
