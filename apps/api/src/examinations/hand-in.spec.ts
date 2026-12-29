import { ExaminationsService } from "./examinations.service";

/** A sheet a teacher handed in must reach the office, and stay handed in. */
type Subject = { id: string; subjectId: string; submissionStatus: string; submittedAt: Date | null };
const day = new Date("2026-12-29T15:40:38Z");

function build(subjects: Subject[], counts: Record<string, number>, students = 22) {
  const tx = {
    exam: { findFirst: async () => ({ classId: "c8", sectionId: "a" }) },
    student: { count: async () => students },
    examSubject: {
      findMany: async () => subjects,
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: Partial<Subject> }) => {
        for (const s of subjects) if (where.id.in.includes(s.id)) Object.assign(s, data);
      },
    },
    examMark: {
      groupBy: async () => Object.entries(counts).map(([subjectId, n]) => ({ subjectId, _count: { _all: n } })),
    },
  };
  const svc = Object.create(ExaminationsService.prototype);
  return svc.refreshSubmissionStatuses(tx, "s", "e") as Promise<void>;
}
const subject = (id: string, submissionStatus: string, submittedAt: Date | null): Subject => ({
  id, subjectId: id, submissionStatus, submittedAt,
});

describe("handing marks in", () => {
  it("is not undone by the next save when some children were away", async () => {
    const tech = subject("tech", "SUBMITTED", day);
    await build([tech, subject("math", "PENDING", null)], { tech: 21, math: 3 });
    expect(tech).toMatchObject({ submissionStatus: "SUBMITTED", submittedAt: day });
  });

  it("still waits for a teacher who has only saved part of a sheet", async () => {
    const math = subject("math", "PENDING", null);
    await build([math], { math: 3 });
    expect(math.submissionStatus).toBe("PENDING");
  });

  it("counts a full sheet as handed in, and an emptied one as not", async () => {
    const full = subject("full", "PENDING", null);
    const emptied = subject("emptied", "SUBMITTED", day);
    await build([full, emptied], { full: 22 });
    expect(full.submissionStatus).toBe("SUBMITTED");
    expect(emptied).toMatchObject({ submissionStatus: "PENDING", submittedAt: null });
  });

  it("gives a subject back its state when the exam is unlocked", async () => {
    const handedIn = subject("a", "LOCKED", day);
    const not = subject("b", "LOCKED", null);
    await build([handedIn, not], { a: 21, b: 3 });
    expect([handedIn.submissionStatus, not.submissionStatus]).toEqual(["SUBMITTED", "PENDING"]);
  });
});

describe("one test given to several sections", () => {
  const exams = [
    { id: "pt", name: "Monthly Test", term: "Term 1", classId: "c8", sectionId: "pt", startDate: day },
    { id: "b1", name: "Monthly Test", term: "Term 1", classId: "c8", sectionId: "b", startDate: day },
    { id: "b0", name: "Monthly Test", term: "Term 1", classId: "c8", sectionId: "b", startDate: new Date("2026-10-01") },
  ];
  const all = { id: "all", name: "Final", term: "Term 1", classId: "c8", sectionId: null, startDate: day };
  const open = (examId: string, sectionId?: string) => {
    const tx = {
      exam: {
        findFirst: async ({ where }: { where: { id: string } }) => [...exams, all].find((e) => e.id === where.id),
        findMany: async () => exams.filter((e) => e.sectionId === sectionId),
      },
    };
    return Object.create(ExaminationsService.prototype).examForSection(tx, examId, sectionId) as Promise<string>;
  };

  it("opens the chosen section's own exam, the nearest in date", async () => {
    expect(await open("pt", "b")).toBe("b1");
  });
  it("leaves the exam alone when it is that section's, the whole class's, or no section is chosen", async () => {
    expect([await open("b0", "b"), await open("all", "b"), await open("pt")]).toEqual(["b0", "all", "pt"]);
  });
  it("says so when that section never had the test", async () => {
    await expect(open("pt", "ma")).rejects.toThrow("was not set for that section");
  });
});
