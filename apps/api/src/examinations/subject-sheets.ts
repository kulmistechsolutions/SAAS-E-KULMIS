import PDFDocument from "pdfkit";
import { docx, para, picture, run, table, type DocxCell, type DocxImage } from "../documents/docx";
import { PdfText } from "../documents/pdf-text";

/**
 * Exam sheets: one class, one subject, one sheet — every student with an empty
 * box for the mark and one for a remark, filled in by hand.
 *
 * The PDF and the Word file are laid out from the same numbers here, so a
 * school may print either and hand out the same paper.
 */

export interface SheetStudent {
  no: number;
  code: string;
  name: string;
}

export interface SubjectSheet {
  subject: string;
  /** What the sheet is for: "Class" → "Grade 7", "Section" → "B"… */
  facts: { label: string; value: string }[];
  /** Printed in the heading of the marks column. */
  maxMarks?: number;
  students: SheetStudent[];
}

export interface SheetLetterhead {
  schoolName: string;
  tagline?: string | null;
  banner?: DocxImage | null;
  /** Points; 0 = as tall as the full width makes it. */
  bannerHeight?: number;
  logo?: DocxImage | null;
}

export interface SheetOptions {
  title: string;
  /** Already written the way it is printed: 28/12/2026. */
  date: string;
  remarks: boolean;
  signatures: string[];
}

const PAGE = { w: 595.28, h: 841.89 };
const M = 28;
const W = PAGE.w - M * 2;
const FOOT = 16;
const HEAD_ROW = 22;
const SIGN = 44;
/** A row a mark can be written in, and the shortest that still is one. */
const ROW_MAX = 23;
const ROW_MIN = 14;
const WORD_ROW_MIN = 13.5;
/** Smaller than this a letterhead cannot be read. */
const BANNER_MIN = 62;
const INK = "#111827";
const LINE = "#334155";
const SHADE = "#eef2f7";

/** The letterhead picture as printed: across the page, never taller than a fifth of it. */
export function bannerSize(b: DocxImage, wantedHeight = 0): { w: number; h: number } {
  const ratio = b.width / b.height;
  const h = Math.min(wantedHeight > 0 ? wantedHeight : W / ratio, W / ratio, PAGE.h * 0.2);
  return { w: h * ratio, h };
}

/**
 * The same picture for one sheet: a little smaller when that, and only that,
 * keeps the class on a single page. `room` is what the picture and the rows share.
 */
export function bannerFor(b: DocxImage, wantedHeight: number | undefined, room: number, students: number, row = ROW_MIN) {
  const full = bannerSize(b, wantedHeight);
  const left = room - students * row;
  return left >= full.h || left < BANNER_MIN ? full : bannerSize(b, left);
}

/**
 * How tall to make the rows: as tall as they can be on the fewest pages.
 * 24 students get generous rows on one page; 40 get closer ones rather than a
 * second page with three names on it.
 */
export function planRows(
  students: number,
  firstRoom: number,
  nextRoom: number,
  shortest = ROW_MIN,
): { height: number; pages: number } {
  const pagesAt = (h: number) => {
    let left = students - Math.floor(firstRoom / h);
    let pages = 1;
    while (left > 0) {
      left -= Math.max(1, Math.floor(nextRoom / h));
      pages++;
    }
    return pages;
  };
  const fewest = pagesAt(shortest);
  let height = ROW_MAX;
  while (height > shortest && pagesAt(height) > fewest) {
    height = Math.max(shortest, Math.round((height - 0.5) * 10) / 10);
  }
  return { height, pages: fewest };
}

/** The columns, as wide as what is in them; the hand-written ones take the rest. */
export function planColumns(
  sheet: SubjectSheet,
  remarks: boolean,
  measure: (t: string, bold: boolean) => number,
): { label: string; width: number; align: "left" | "center" }[] {
  const longest = (label: string, values: string[]) =>
    Math.max(measure(label, true), ...values.map((v) => measure(v, false))) + 14;
  const no = Math.max(32, longest("S/N", sheet.students.map((s) => String(s.no))));
  const id = Math.min(110, Math.max(58, longest("Student ID", sheet.students.map((s) => s.code))));
  const marks = remarks ? 82 : 130;
  const room = W - no - id - marks;
  const wanted = Math.max(190, longest("Student Name", sheet.students.map((s) => s.name)));
  const name = remarks ? Math.min(wanted, room - 105) : room;
  return [
    { label: "S/N", width: no, align: "center" as const },
    { label: "Student ID", width: id, align: "left" as const },
    { label: "Student Name", width: name, align: "left" as const },
    { label: sheet.maxMarks ? `Marks / ${sheet.maxMarks}` : "Marks", width: marks, align: "center" as const },
    ...(remarks ? [{ label: "Remarks", width: room - name, align: "center" as const }] : []),
  ];
}

/** The facts in rows of three, the subject first. */
function factRows(sheet: SubjectSheet): { label: string; value: string }[][] {
  const all = [{ label: "Subject", value: sheet.subject }, ...sheet.facts].filter((f) => f.value);
  const rows: { label: string; value: string }[][] = [];
  for (let i = 0; i < all.length; i += 3) rows.push(all.slice(i, i + 3));
  return rows;
}

const FACT_ROW = 17;

export function subjectSheetsPdf(
  sheets: SubjectSheet[],
  head: SheetLetterhead,
  opts: SheetOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false, info: { Title: opts.title } });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const t = new PdfText(doc);
    // Opened once and drawn many times, so 100 sheets carry one letterhead.
    const open = (i?: DocxImage | null) => {
      try {
        return i ? (doc as unknown as { openImage(b: Buffer): Buffer }).openImage(i.data) : null;
      } catch {
        return null; // a picture that cannot be read never stops the sheet
      }
    };
    const banner = open(head.banner);
    const logo = open(head.logo);

    const letterhead = (room: number, students: number): number => {
      if (banner && head.banner) {
        const { w, h } = bannerFor(head.banner, head.bannerHeight, room, students);
        doc.image(banner, M + (W - w) / 2, M, { width: w, height: h });
        return M + h + 8;
      }
      const side = 52;
      if (logo) doc.image(logo, M, M, { fit: [side, side], align: "center", valign: "center" });
      const x = logo ? M + side + 12 : M;
      const width = W - (logo ? (side + 12) * 2 : 0);
      t.line(head.schoolName, x, M + (head.tagline ? 25 : 32), { width, size: 17, bold: true, align: "center" });
      if (head.tagline) t.line(head.tagline, x, M + 42, { width, size: 9.5, align: "center", color: "#475569" });
      return M + side + 8;
    };

    for (const sheet of sheets) {
      const cols = planColumns(sheet, opts.remarks, (s, bold) => t.width(s, 10, bold));
      const facts = factRows(sheet);
      const sign = opts.signatures.length ? SIGN : 0;

      doc.addPage();
      const boxH = facts.length * FACT_ROW + 8;
      let y = letterhead(PAGE.h - M * 2 - sign - boxH - HEAD_ROW - 48, sheet.students.length);
      doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.75).strokeColor(LINE).stroke();
      y += 22;
      t.line(opts.title, M + 110, y, { width: W - 220, size: 15, bold: true, align: "center" });
      t.line(`Date: ${opts.date}`, M + W - 110, y, { width: 110, size: 9, align: "right" });
      y += 10;

      doc.rect(M, y, W, boxH).lineWidth(1).strokeColor(LINE).stroke();
      facts.forEach((r, i) =>
        r.forEach((f, k) => {
          const x = M + 10 + (W / 3) * k;
          const by = y + 4 + FACT_ROW * i + 12;
          const label = `${f.label}:`;
          const lw = t.width(label, 9.5) + 5;
          t.line(label, x, by, { width: lw, size: 9.5, color: "#475569" });
          t.line(f.value, x + lw, by, { width: W / 3 - 18 - lw, size: 10.5, bold: true });
        }),
      );
      y += boxH + 8;

      // The page number needs its strip only when there is a second page; a
      // class of forty fits one page because of it.
      const planTo = (end: number) =>
        planRows(sheet.students.length, end - sign - y - HEAD_ROW, end - sign - M - 16 - HEAD_ROW);
      let bottom = PAGE.h - M;
      let plan = planTo(bottom);
      if (plan.pages > 1) {
        bottom -= FOOT;
        plan = planTo(bottom);
      }

      const tableHead = (top: number) => {
        doc.rect(M, top, W, HEAD_ROW).lineWidth(0.9).fillAndStroke(SHADE, LINE);
        let x = M;
        cols.forEach((c, i) => {
          if (i) doc.moveTo(x, top).lineTo(x, top + HEAD_ROW).strokeColor(LINE).stroke();
          t.line(c.label, x + 6, top + HEAD_ROW / 2 + 3.6, { width: c.width - 12, size: 10, bold: true, align: c.align });
          x += c.width;
        });
        return top + HEAD_ROW;
      };

      let page = 1;
      const foot = () => {
        if (plan.pages < 2) return;
        t.line(`Page ${page} of ${plan.pages}`, M, PAGE.h - M - 2, { width: W, size: 8, align: "right", color: "#64748b" });
      };

      y = tableHead(y);
      for (const s of sheet.students) {
        if (y + plan.height > bottom - sign + 0.01) {
          foot();
          doc.addPage();
          page++;
          // Loose pages get mixed up: each says whose it is.
          const whose = [...sheet.facts.filter((f) => /^(Class|Section)$/.test(f.label)).map((f) => f.value), sheet.subject].filter(Boolean);
          t.line(whose.join(" · "), M, M + 8, { width: W, size: 9.5, bold: true });
          y = tableHead(M + 16);
        }
        doc.rect(M, y, W, plan.height).lineWidth(0.9).strokeColor(LINE).stroke();
        const cells = [String(s.no), s.code, s.name];
        let x = M;
        cols.forEach((c, i) => {
          if (i) doc.moveTo(x, y).lineTo(x, y + plan.height).strokeColor(LINE).stroke();
          if (cells[i]) {
            t.line(cells[i], x + 6, y + plan.height / 2 + 3.6, { width: c.width - 12, size: 10, align: c.align });
          }
          x += c.width;
        });
        y += plan.height;
      }
      if (sheet.students.length === 0) {
        doc.rect(M, y, W, ROW_MAX).lineWidth(0.9).strokeColor(LINE).stroke();
        t.line("No active students", M, y + ROW_MAX / 2 + 3.6, { width: W, size: 10, align: "center", color: "#64748b" });
        y += ROW_MAX;
      }

      if (opts.signatures.length) {
        const slot = W / opts.signatures.length;
        const at = y + 34;
        opts.signatures.forEach((label, i) => {
          const len = Math.min(slot - 24, 150);
          const x = M + slot * i + (slot - len) / 2;
          doc.moveTo(x, at).lineTo(x + len, at).lineWidth(0.75).strokeColor(INK).stroke();
          t.line(label, x, at + 11, { width: len, size: 8.5, align: "center", color: "#475569" });
        });
      }
      foot();
    }
    doc.end();
  });
}

export function subjectSheetsDocx(sheets: SubjectSheet[], head: SheetLetterhead, opts: SheetOptions): Buffer {
  // Only measuring; nothing is drawn on it.
  const ruler = new PdfText(new PDFDocument({ size: "A4", autoFirstPage: false }));
  const images: DocxImage[] = [];
  if (head.banner) images.push(head.banner);
  else if (head.logo) images.push(head.logo);

  const hex = (c: string) => c.slice(1).toUpperCase();
  const cell = (width: number, text: string, size: number, o: { bold?: boolean; align?: "left" | "center"; shade?: string } = {}): DocxCell => ({
    width,
    shade: o.shade,
    content: para(text ? run(fitted(text, width - 9, size, o.bold), { size: fittedSize(text, width - 9, size, o.bold), bold: o.bold }) : "", { align: o.align }),
  });
  // Rows have a fixed height, so a long name is set smaller instead of wrapping out of sight.
  function fittedSize(text: string, width: number, size: number, bold = false) {
    const w = ruler.width(text, size, bold) * 1.03;
    return w <= width ? size : Math.max(size * 0.7, Math.floor(((size * width) / w) * 2) / 2);
  }
  function fitted(text: string, width: number, size: number, bold = false) {
    const s = fittedSize(text, width, size, bold);
    let out = text;
    while (out.length > 1 && ruler.width(out, s, bold) * 1.03 > width + 0.5) {
      out = out.replace(/…$/, "").slice(0, -1).trimEnd() + "…";
    }
    return out;
  }

  const body = sheets.map((sheet, n) => {
    const cols = planColumns(sheet, opts.remarks, (s, bold) => ruler.width(s, 10, bold));
    const facts = factRows(sheet);
    const newPage = n > 0;
    // Word rounds every row to its own grid, so a little is kept back.
    const room = PAGE.h - M * 2 - 12 - (opts.signatures.length ? SIGN + 2 : 0) - HEAD_ROW;
    const boxH = facts.length * (FACT_ROW + 2) + 8;
    let top: string;
    let used: number;
    if (head.banner) {
      const b = bannerFor(head.banner, head.bannerHeight, room - boxH - 33, sheet.students.length, WORD_ROW_MIN);
      top = para(picture("rId10", b.w, b.h), { align: "center", newPage, after: 4 });
      used = b.h + 8;
    } else {
      let logo = "";
      if (head.logo) {
        const k = 42 / Math.max(head.logo.width, head.logo.height);
        logo = para(picture("rId10", head.logo.width * k, head.logo.height * k), { align: "center", newPage, after: 2 });
      }
      top =
        logo +
        para(run(head.schoolName, { size: 17, bold: true }), { align: "center", newPage: newPage && !logo, line: 21 }) +
        (head.tagline ? para(run(head.tagline, { size: 9.5, color: "475569" }), { align: "center", line: 13 }) : "");
      used = (logo ? 48 : 0) + 21 + (head.tagline ? 13 : 0);
    }
    const title =
      table(
        [
          {
            height: 22,
            cells: [
              { width: 110, content: para("") },
              { width: W - 220, content: para(run(opts.title, { size: 15, bold: true }), { align: "center" }) },
              { width: 110, content: para(run(`Date: ${opts.date}`, { size: 9 }), { align: "right" }) },
            ],
          },
        ],
        { borders: "none" },
      ) + para("", { line: 3 });
    used += 22 + 3;

    const box = table(
      facts.map((r) => ({
        height: FACT_ROW + 2,
        cells: [0, 1, 2].map((k) => ({
          width: W / 3,
          content: para(
            r[k]
              ? run(`${r[k].label}: `, { size: 9.5, color: "475569" }) +
                  run(fitted(r[k].value, W / 3 - 14 - ruler.width(`${r[k].label}: `, 9.5), 10.5, true), {
                    size: fittedSize(r[k].value, W / 3 - 14 - ruler.width(`${r[k].label}: `, 9.5), 10.5, true),
                    bold: true,
                  })
              : "",
          ),
        })),
      })),
      { borders: "box" },
    );
    used += boxH;

    const plan = planRows(sheet.students.length, room - used, room, WORD_ROW_MIN);
    const rows = [
      { height: HEAD_ROW, cells: cols.map((c) => cell(c.width, c.label, 10, { bold: true, align: c.align, shade: hex(SHADE) })) },
      ...sheet.students.map((s) => ({
        height: plan.height,
        cells: cols.map((c, i) => cell(c.width, [String(s.no), s.code, s.name][i] ?? "", 10, { align: c.align })),
      })),
      ...(sheet.students.length
        ? []
        : [{ height: ROW_MAX, cells: cols.map((c, i) => cell(c.width, i === 2 ? "No active students" : "", 10)) }]),
    ];
    const sign = opts.signatures.length
      ? para("", { line: 16 }) +
        table(
          [
            {
              height: 16,
              cells: opts.signatures.map(() => ({
                width: W / opts.signatures.length,
                content: para(run("_".repeat(26), { size: 8.5 }), { align: "center" }),
              })),
            },
            {
              height: 13,
              cells: opts.signatures.map((label) => ({
                width: W / opts.signatures.length,
                content: para(run(label, { size: 8.5, color: "475569" }), { align: "center" }),
              })),
            },
          ],
          { borders: "none" },
        )
      : "";
    return top + title + box + para("", { line: 8 }) + table(rows, { headRows: 1 }) + sign + para("", { line: 1 });
  });
  return docx(body.join(""), { marginPt: M, images });
}
