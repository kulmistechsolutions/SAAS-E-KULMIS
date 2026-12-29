import PDFDocument from "pdfkit";
import { printsAnyName } from "./pdf-text";

/** An Arabic name used to come out of every table PDF as a row of odd signs. */
function finish(doc: PDFKit.PDFDocument): Promise<string> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    doc.on("data", (c: Buffer) => parts.push(c));
    doc.on("end", () => resolve(Buffer.concat(parts).toString("latin1")));
    doc.end();
  });
}
const make = (any: boolean, text: string) => {
  const doc = new PDFDocument({ compress: false, info: { CreationDate: new Date(0) } });
  if (any) printsAnyName(doc);
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#334155");
  doc.text(text, 40, 60, { width: 120, align: "center", ellipsis: true, height: 11 });
  return doc;
};
const content = (pdf: string) => pdf.slice(pdf.indexOf("stream"), pdf.indexOf("endstream"));

describe("a document that prints any name", () => {
  it("draws Western text exactly as before", async () => {
    const text = "Cabdiqani Aadan Cabdi";
    expect(content(await finish(make(true, text)))).toBe(content(await finish(make(false, text))));
  });
  it("draws Arabic with a font that has the letters, and hands the old font back", async () => {
    const doc = make(true, "محمد أحمد علي");
    const inner = doc as unknown as { _font: { name: string }; _fontSize: number };
    expect([inner._font.name, inner._fontSize]).toEqual(["Helvetica-Bold", 9]);
    expect(doc.widthOfString("محمد")).toBeGreaterThan(5);
    expect(await finish(doc)).toContain("DejaVu");
  });
});
