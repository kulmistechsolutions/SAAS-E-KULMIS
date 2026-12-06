import { expandAcrossShifts } from "./attendance-scope.service";

const grant = (id: string, classId: string, order: number, shiftId: string | null = null) => ({
  id,
  classId,
  sectionId: null,
  shiftId,
  class: { id: classId, name: classId, orderIndex: order },
  section: null,
  shift: shiftId ? { id: shiftId, name: shiftId } : null,
});

const shifts = [
  { id: "early", name: "Early", orderIndex: 0, classes: [{ classId: "g8" }, { classId: "g12" }] },
  { id: "am", name: "Before break", orderIndex: 1, classes: [] },
  { id: "pm", name: "After break", orderIndex: 2, classes: [] },
];

describe("an officer's day lists every roll call", () => {
  it("opens a shiftless grant out into one register per shift the class takes", () => {
    const out = expandAcrossShifts([grant("a", "g8", 8), grant("b", "g5", 5)], shifts);
    expect(out.map((g) => `${g.classId}/${g.shiftId}`)).toEqual([
      "g5/am",
      "g5/pm",
      "g8/early",
      "g8/am",
      "g8/pm",
    ]);
  });

  it("does not list a register twice when the class is also held for one shift", () => {
    const out = expandAcrossShifts([grant("a", "g8", 8), grant("b", "g8", 8, "am")], shifts);
    expect(out.map((g) => g.shiftId)).toEqual(["early", "am", "pm"]);
  });

  it("leaves grants alone for a school without shifts", () => {
    const out = expandAcrossShifts([grant("a", "g8", 8)], []);
    expect(out).toHaveLength(1);
    expect(out[0].shiftId).toBeNull();
  });
});
