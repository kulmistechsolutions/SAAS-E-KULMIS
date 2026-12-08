import { classPositions, ordinal } from "./examinations.service";

describe("results sheet positions", () => {
  it("ranks by total with shared places for ties", () => {
    const p = classPositions([
      { studentId: "a", totalObtained: 120 },
      { studentId: "b", totalObtained: 137 },
      { studentId: "c", totalObtained: 120 },
      { studentId: "d", totalObtained: 90 },
    ]);
    expect([p.get("b"), p.get("a"), p.get("c"), p.get("d")]).toEqual([1, 2, 2, 4]);
  });

  it("writes places the way a sheet does", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 0].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "—",
    ]);
  });
});
