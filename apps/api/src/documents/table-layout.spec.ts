import PDFDocument from "pdfkit";
import { writeFileSync } from "node:fs";
import { planColumns } from "./table-layout";
import { DocumentsService } from "./documents.service";

const ruler = new PDFDocument({ size: "A4", autoFirstPage: false });
const m = {
  head: (t: string, s: number) => ruler.font("Helvetica-Bold").fontSize(s).widthOfString(t),
  body: (t: string, s: number) => ruler.font("Helvetica").fontSize(s).widthOfString(t),
};

const names = ["fadumo abdirahman mahmed mohamud", "Maxamed Cabdullaahi Xasan", "Faadumo Axmed Cali", "Cabdiraxmaan Yuusuf Maxamuud Nuur", "Hodan Ismaaciil"];
function results(subjects: string[], n = 30) {
  const columns = [
    { key: "sn", label: "No" },
    { key: "code", label: "Student ID", width: 70 },
    { key: "name", label: "Student Name", width: 120 },
    ...subjects.map((s) => ({ key: s, label: s, width: 56 })),
    { key: "total", label: "Total", width: 48 },
    { key: "average", label: "Avg", width: 40 },
    { key: "grade", label: "Grade", width: 40 },
    { key: "pos", label: "Pos" },
  ];
  const rows = Array.from({ length: n }, (_, i) => {
    const r: Record<string, string | number> = {
      sn: i + 1,
      pos: `${i + 1}th`,
      code: `KTS-${String(i + 1).padStart(4, "0")}`,
      name: names[i % names.length]!,
      total: 400 + i,
      average: "78.5",
      grade: "B+",
      remark: "Pass",
    };
    for (const s of subjects) r[s] = 60 + ((i * 7) % 40);
    return r;
  });
  return { columns, rows };
}

const FEW = ["Math", "English", "Somali", "Arabic", "Science"];
const SEVEN = ["Islamic", "Arabic", "Maths", "English", "Somali", "Science", "Social"];
const MANY = ["Mathematics", "English Language", "Somali", "Arabic", "Islamic Studies", "Physics", "Chemistry", "Biology", "Geography", "History", "Business", "ICT", "Technical Drawing", "Agriculture"];

describe("planColumns", () => {
  it("keeps a few-subject sheet portrait with columns sized to their data", () => {
    const { columns, rows } = results(FEW);
    const p = planColumns(m, columns, rows, { margin: 36 });
    expect(p.landscape).toBe(false);
    const markCol = p.widths[3]!;
    const nameCol = p.widths[2]!;
    expect(markCol).toBeLessThan(60);
    expect(nameCol).toBeGreaterThan(markCol * 2);
    expect(p.width).toBeLessThanOrEqual(595.28 - 72 + 0.01);
  });

  it("keeps a seven-subject class sheet on upright A4, as schools print it", () => {
    const { columns, rows } = results(SEVEN);
    const p = planColumns(m, columns, rows, { margin: 36 });
    expect(p.landscape).toBe(false);
    expect(p.font).toBeGreaterThanOrEqual(7);
  });

  it("turns landscape only when the columns do not fit upright", () => {
    const { columns, rows } = results(MANY);
    const p = planColumns(m, columns, rows, { margin: 36 });
    expect(p.landscape).toBe(true);
    expect(p.width).toBeLessThanOrEqual(841.89 - 72 + 0.01);
  });

  it("honours an explicit orientation", () => {
    const { columns, rows } = results(FEW);
    expect(planColumns(m, columns, rows, { margin: 36, landscape: true }).landscape).toBe(true);
  });

  it("gives spare room to blank handwriting columns", () => {
    const columns = [
      { key: "sn", label: "#" },
      { key: "name", label: "Student Name" },
      { key: "a", label: "Math", width: 56 },
      { key: "b", label: "English", width: 56 },
    ];
    const rows = names.map((n, i) => ({ sn: i + 1, name: n }));
    const p = planColumns(m, columns, rows, { margin: 36 });
    expect(p.landscape).toBe(false);
    expect(p.widths[2]!).toBeGreaterThan(80);
    expect(p.widths[0]!).toBeLessThan(30);
  });

  it("renders sample sheets", async () => {
    const out = process.env.SAMPLE_PDF_DIR;
    if (!out) return;
    const docs = new DocumentsService();
    for (const [name, subj] of [["few", FEW], ["seven", SEVEN], ["many", MANY]] as const) {
      const { columns, rows } = results([...subj]);
      const buf = await docs.buildBrandedPdfReport({
        schoolName: "Kulmis Test School",
        title: "Class Examination Results",
        headerLines: ["2026-2027 · Mid Term", "Grade 5 · Section A"],
        columns, rows, signatures: ["Class Teacher", "Principal", "School Stamp"],
      });
      writeFileSync(`${out}/${name}.pdf`, buf);
    }
  });
});
