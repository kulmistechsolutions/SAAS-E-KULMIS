import { TopStudentsService } from "./top-students.service";

const cfg = {
  bands: [
    { grade: "A", min: 80 },
    { grade: "F", min: 0 },
  ],
  passingPercentage: 50,
};
const subject = (id: string) => ({ subjectId: id, subject: { name: id } });
const exam = (id: string, classId: string, more: object = {}) => ({
  id,
  name: "Mid",
  term: "T1",
  maxMarks: 50,
  weightPercent: 100,
  classId,
  sectionId: null as string | null,
  examGroupId: null as string | null,
  class: { name: classId },
  examGroup: null as { name: string } | null,
  academicYear: { isActive: true },
  subjects: [subject("math"), subject("eng")],
  ...more,
});
const student = (id: string, classId: string, more: object = {}) => ({
  id,
  code: id,
  fullName: id,
  classId,
  sectionId: null as string | null,
  photoKey: null,
  ...more,
});

function make(exams: ReturnType<typeof exam>[], students: ReturnType<typeof student>[], marks: [string, string, string, number | null][]) {
  const rows = marks.map(([examId, studentId, subjectId, m]) => ({ examId, studentId, subjectId, marks: m }));
  const asked: { schoolId?: string }[] = [];
  const tx = {
    exam: { findMany: jest.fn(async ({ where }) => (asked.push(where), exams)) },
    examMark: {
      groupBy: jest.fn(async ({ where }) => {
        asked.push(where);
        return [...new Set(rows.filter((r) => r.marks !== null).map((r) => r.examId))].map((examId) => ({
          examId,
          _count: { _all: rows.filter((r) => r.examId === examId).length },
        }));
      }),
      findMany: jest.fn(async ({ where }) => (asked.push(where), rows.filter((r) => where.examId.in.includes(r.examId)))),
    },
    student: { findMany: jest.fn(async ({ where }) => (asked.push(where), students)) },
    section: { findMany: jest.fn(async ({ where }) => (asked.push(where), [{ id: "a", name: "A" }, { id: "b", name: "B" }])) },
  };
  const svc = new TopStudentsService(
    { forTenant: (_: string, fn: (t: typeof tx) => unknown) => fn(tx) } as never,
    { gradingConfig: async () => cfg } as never,
  );
  return { svc, asked };
}
const places = (g?: { students: { position: number; code: string }[] }) => g?.students.map((s) => `${s.position}:${s.code}`);

describe("top students", () => {
  it("ranks each class by total, gives equal totals one place, and lists A–Z within it", async () => {
    const { svc, asked } = make(
      [exam("e1", "G10"), exam("e2", "G2")],
      [student("zahra", "G2"), student("Ali", "G2"), student("Bile", "G2"), student("none", "G2"), student("Cali", "G10")],
      [
        ["e2", "zahra", "math", 40], ["e2", "zahra", "eng", 40],
        ["e2", "Ali", "math", 45], ["e2", "Ali", "eng", 35],
        ["e2", "Bile", "math", 30],
        ["e1", "Cali", "math", 50], ["e1", "Cali", "eng", 50],
      ],
    );
    const out = await svc.top("s", { academicYearId: "y" });
    expect(out.groups.map((g) => g.className)).toEqual(["G2", "G10"]);
    expect(places(out.groups[0])).toEqual(["1:Ali", "1:zahra", "3:Bile"]);
    expect(out.groups[0]!.ranked).toBe(3);
    expect(out.groups[0]!.students[2]!.missing).toBe(1);
    expect(out.groups[1]!.students[0]).toMatchObject({ average: 100, grade: "A", total: 100, totalMax: 100 });
    expect(asked.every((w) => w.schoolId === "s")).toBe(true);
  });

  it("gives one place to equal totals however the tenths were added", async () => {
    const { svc } = make(
      [exam("e", "G", { subjects: [subject("a"), subject("b"), subject("c")] })],
      [student("p", "G"), student("q", "G")],
      [["e", "p", "a", 0.1], ["e", "p", "b", 0.2], ["e", "p", "c", 0.3], ["e", "q", "a", 0.3], ["e", "q", "b", 0.2], ["e", "q", "c", 0.1]],
    );
    const g = (await svc.top("s", { academicYearId: "y" })).groups[0]!;
    expect(places(g)).toEqual(["1:p", "1:q"]);
    expect(g.students.map((s) => s.total)).toEqual([0.6, 0.6]);
  });

  it("stops at tenth place", async () => {
    const all = Array.from({ length: 15 }, (_, i) => student(`S${i}`, "G"));
    const { svc } = make([exam("e", "G")], all, all.map((s, i) => ["e", s.id, "math", 50 - i]));
    const out = await svc.top("s", { academicYearId: "y" });
    expect(out.groups[0]!.students).toHaveLength(10);
    expect(out.groups[0]!.ranked).toBe(15);
  });

  it("can rank each section, and joins sections that sat their own paper", async () => {
    const { svc } = make(
      [exam("ea", "G", { sectionId: "a" }), exam("eb", "G", { sectionId: "b", maxMarks: 100 })],
      [student("p", "G", { sectionId: "a" }), student("q", "G", { sectionId: "b" })],
      [["ea", "p", "math", 40], ["ea", "p", "eng", 40], ["eb", "q", "math", 70], ["eb", "q", "eng", 70]],
    );
    expect(places((await svc.top("s", { academicYearId: "y" })).groups[0])).toEqual(["1:p", "2:q"]);
    const bySection = await svc.top("s", { academicYearId: "y", by: "section" });
    expect(bySection.groups.map((g) => [g.sectionName, ...places(g)!])).toEqual([["A", "1:p"], ["B", "1:q"]]);
  });

  it("uses the marked exam when two share a name, and offers a group as one choice", async () => {
    const group = { examGroupId: "g", examGroup: { name: "Year" } };
    const { svc } = make(
      [exam("empty", "G"), exam("full", "G", group), exam("final", "G", { name: "Final", ...group })],
      [student("p", "G"), student("q", "G")],
      [["full", "p", "math", 50], ["full", "q", "math", 10], ["final", "p", "math", 10], ["final", "q", "math", 50], ["final", "q", "eng", 50]],
    );
    const first = await svc.top("s", { academicYearId: "y" });
    expect(first.exams.map((e) => e.key)).toEqual(["exam:Mid|T1", "exam:Final|T1", "group:g"]);
    expect(places(first.groups[0])).toEqual(["1:p", "2:q"]);
    const both = await svc.top("s", { academicYearId: "y", exam: "group:g" });
    expect(places(both.groups[0])).toEqual(["1:q", "2:p"]);
  });

  it("says so plainly when nothing is marked", async () => {
    const { svc } = make([exam("e", "G")], [], []);
    expect(await svc.top("s", { academicYearId: "y" })).toEqual({ exams: [], exam: "", groups: [] });
  });
});
