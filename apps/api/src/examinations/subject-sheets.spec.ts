import { inflateRawSync } from "node:zlib";
import { textRuns } from "../documents/pdf-text";
import { bannerFor, planRows, subjectSheetsDocx, subjectSheetsPdf, type SubjectSheet } from "./subject-sheets";
import { SubjectSheetsService, subjectSheetsSchema } from "./subject-sheets.service";

const text = (s: string) => textRuns(s).map((r) => r.text);

describe("a line with Arabic in it", () => {
  it("leaves plain names alone", () => {
    expect(textRuns("English 2 (A)")).toEqual([{ text: "English 2 (A)", arabic: false }]);
  });
  it("draws an Arabic line that carries a number from the right", () => {
    expect(text("الصف 7")).toEqual(["7", "الصف"]);
  });
  it("keeps Latin first when the line starts with it, and turns the brackets", () => {
    expect(text("Mathematics (المستوى 2)")).toEqual(["Mathematics", "(2", ")المستوى"]);
  });
  it("copes with nothing", () => expect(textRuns("  ")).toEqual([]));
});

describe("the rows of a sheet", () => {
  it("are tall when there is room and closer before a second page is started", () => {
    expect(planRows(20, 560, 680)).toEqual({ height: 23, pages: 1 });
    const forty = planRows(38, 560, 680);
    expect(forty.pages).toBe(1);
    expect(forty.height * 38).toBeLessThanOrEqual(560);
  });
  it("always hold every student", () => {
    for (let n = 0; n <= 200; n++) {
      const { height, pages } = planRows(n, 560, 680);
      expect(height).toBeGreaterThanOrEqual(14);
      expect(Math.floor(560 / height) + (pages - 1) * Math.floor(680 / height)).toBeGreaterThanOrEqual(n);
    }
  });
});

const sheet = (subject: string, n: number): SubjectSheet => ({
  subject,
  facts: [{ label: "Class", value: "Grade 7" }],
  students: Array.from({ length: n }, (_, i) => ({ no: i + 1, code: `S${i}`, name: `Student & <${i}>` })),
});
const HEAD = { schoolName: "Test" };
const OPTS = { title: "Exam Sheet", date: "29/12/2026", remarks: true, signatures: ["Teacher"] };

function unzip(buf: Buffer, name: string): string {
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const start = at + 30 + nameLen + buf.readUInt16LE(at + 28);
    const data = buf.subarray(start, start + size);
    if (buf.toString("utf8", at + 30, at + 30 + nameLen) === name) {
      return (buf.readUInt16LE(at + 8) === 8 ? inflateRawSync(data) : data).toString("utf8");
    }
    at = start + size;
  }
  throw new Error(`${name} is not in the file`);
}

describe("a tall letterhead", () => {
  const b = { data: Buffer.alloc(0), type: "png" as const, width: 470, height: 100 };
  const full = bannerFor(b, 0, 700, 10);
  it("keeps its size unless a smaller one saves the page", () => {
    expect(full.w).toBeCloseTo(539.28);
    expect(bannerFor(b, 0, 640, 40).h).toBe(80);
    expect(bannerFor(b, 0, 640, 60)).toEqual(full);
  });
});

describe("the files", () => {
  it("give every subject its own page in the PDF", async () => {
    const pdf = await subjectSheetsPdf([sheet("Maths", 5), sheet("العلوم", 5), sheet("Art", 0)], HEAD, OPTS);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g)).toHaveLength(3);
  });
  it("start every subject on a new page in Word, with the names safely written", () => {
    const xml = unzip(subjectSheetsDocx([sheet("Maths", 2), sheet("العلوم", 2)], HEAD, OPTS), "word/document.xml");
    expect(xml.match(/<w:pageBreakBefore/g)).toHaveLength(1);
    expect(xml).toContain("Student &amp; &lt;1&gt;");
    expect(xml).toContain("العلوم");
  });
});

function service() {
  const student = (id: string, sectionId: string | null, over: object = {}) => ({
    id, code: id.toUpperCase(), fullName: `Name ${id}`, status: "ACTIVE", classId: "c1", sectionId,
    rosterAt: new Date(2026, 0, Number(id.slice(1))), extraClasses: [], ...over,
  });
  const students = [
    student("s3", "a", { fullName: "Aamina" }),
    student("s1", "a"),
    student("s2", "a", { status: "INACTIVE" }),
    // Enrolled a second time in the class they already sit in: still one student.
    student("s4", null, { extraClasses: [{ classId: "c1", sectionId: null }] }),
    student("s5", "z", { classId: "c9", extraClasses: [{ classId: "c1", sectionId: "a" }] }),
  ];
  const asked: { schoolId?: string }[] = [];
  const many = (rows: unknown[]) => jest.fn(({ where }: { where: { schoolId?: string } }) => {
    asked.push(where);
    return Promise.resolve(rows);
  });
  const tx = {
    class: { findMany: many([{ id: "c1", name: "Grade 7", academicYear: { name: "2026-2027" }, division: null, sections: [{ id: "a", name: "A" }] }]) },
    exam: { findMany: many([{ id: "e1", name: "Mid Term", term: "Term 1", maxMarks: 40, classId: "c1" }]) },
    subject: { findMany: many([{ id: "m", name: "Maths" }, { id: "e", name: "English" }]) },
    student: { findMany: many(students) },
  };
  const forTenant = jest.fn((_: string, fn: (t: typeof tx) => unknown) => fn(tx));
  return { svc: new SubjectSheetsService({ forTenant } as never, {} as never), asked, forTenant };
}

describe("who is on a sheet", () => {
  const codes = (s: SubjectSheet) => s.students.map((x) => `${x.no}:${x.code}`);

  it("lists the active students in register order, a second-class student last", async () => {
    const { svc } = service();
    const [maths, english] = await svc.sheets("s", {
      order: "register",
      items: [{ classId: "c1", sectionId: "a", examId: "e1", subjects: ["Maths", "e"] }],
    });
    expect(maths!.students.map((x) => x.code)).toEqual(["S1", "S3", "S5"]);
    expect(new Set(maths!.students.map((x) => x.no)).size).toBe(3);
    expect(maths!.maxMarks).toBe(40);
    expect(english!.subject).toBe("English");
  });
  it("counts for itself when sorted by name", async () => {
    const { svc } = service();
    const [one] = await svc.sheets("s", { order: "name", items: [{ classId: "c1", sectionId: "a", subjects: ["m"] }] });
    expect(codes(one!)).toEqual(["1:S3", "2:S1", "3:S5"]);
  });
  it("can print the students who are in no section", async () => {
    const { svc } = service();
    const [one] = await svc.sheets("s", { order: "register", items: [{ classId: "c1", sectionId: null, subjects: ["m"] }] });
    expect(one!.students.map((x) => x.code)).toEqual(["S4"]);
    const seats = await svc.seats("s");
    expect(seats).toContainEqual({ classId: "c1", sectionId: null, students: 1 });
  });
  it("only ever asks for the school's own records", async () => {
    const { svc, asked, forTenant } = service();
    await svc.sheets("mine", { order: "register", items: [{ classId: "c1", examId: "e1", subjects: ["m"] }] });
    expect(forTenant.mock.calls.map((c) => c[0])).toEqual(["mine"]);
    expect(asked).toHaveLength(4);
    expect(asked.every((w) => w.schoolId === "mine")).toBe(true);
  });
  it("refuses what the school does not have", async () => {
    const { svc } = service();
    const ask = (item: object) => svc.sheets("s", { order: "register", items: [{ classId: "c1", subjects: ["m"], ...item }] });
    await expect(ask({ classId: "other" })).rejects.toThrow("not found");
    await expect(ask({ sectionId: "b" })).rejects.toThrow("not found");
    await expect(ask({ examId: "e2" })).rejects.toThrow("not found");
    await expect(ask({ subjects: ["Latin"] })).rejects.toThrow("not found");
  });
  it("refuses more sheets than one file can hold", async () => {
    const { svc } = service();
    const items = Array.from({ length: 31 }, () => ({ classId: "c1", subjects: Array(20).fill("m") }));
    await expect(svc.build("s", subjectSheetsSchema.parse({ format: "pdf", date: "2026-12-29", items }))).rejects.toThrow("620");
  });
});
