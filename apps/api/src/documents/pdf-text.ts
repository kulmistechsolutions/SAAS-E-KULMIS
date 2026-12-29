import { join } from "node:path";

/**
 * Text for a PDF, in whatever script it was typed.
 *
 * The PDF's built-in Helvetica holds no Arabic at all: "التربية" came out as a
 * row of stray symbols. A run Helvetica cannot write is set in DejaVu Sans,
 * and a line mixing Arabic with Latin letters or numbers is put in the order
 * it is read, which the PDF library does not do by itself.
 */

const FONTS = join(__dirname, "../../assets/fonts");
const ARABIC = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** What Helvetica can write: the Windows Latin set. */
const PLAIN = /^[\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

export interface TextRun {
  text: string;
  arabic: boolean;
}

const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "«": "»", "»": "«" };
const mirror = (s: string) => s.replace(/[()[\]«»]/g, (c) => MIRROR[c]!);

/**
 * The runs of a line, left to right as they are drawn. A number or a sign
 * beside Arabic is read with it: "(المستوى 2)" keeps its 2 on the left.
 */
export function textRuns(input: string): TextRun[] {
  type Word = TextRun & { rtl: boolean };
  const words: Word[] = [];
  for (const w of input.trim().split(/\s+/).filter(Boolean)) {
    const arabic = ARABIC.test(w);
    const rtl = arabic || (!/\p{L}/u.test(w) && (words[words.length - 1]?.rtl ?? false));
    let text = w;
    // Drawn right to left, so its brackets face the other way.
    if (arabic) text = mirror(w);
    else if (rtl) {
      const [, open, core, close] = /^([([«]*)(.*?)([)\]»]*)$/.exec(w)!;
      text = mirror(close!) + core + mirror(open!);
    }
    words.push({ text, arabic, rtl });
  }
  // Join neighbours of one kind, then turn each right-to-left stretch around.
  const runs: Word[] = [];
  for (const w of words) {
    const last = runs[runs.length - 1];
    if (last && last.arabic === w.arabic && last.rtl === w.rtl) last.text += ` ${w.text}`;
    else runs.push({ ...w });
  }
  const stretches: Word[][] = [];
  for (const r of runs) {
    const last = stretches[stretches.length - 1];
    if (last && last[0]!.rtl === r.rtl) last.push(r);
    else stretches.push([r]);
  }
  for (const st of stretches) if (st[0]!.rtl) st.reverse();
  if (ARABIC.test(input.match(/\p{L}/u)?.[0] ?? "")) stretches.reverse();
  return stretches.flat().map(({ text, arabic }) => ({ text, arabic }));
}

/** Draws and measures single lines on a pdfkit document. */
export class PdfText {
  constructor(private readonly doc: PDFKit.PDFDocument) {
    doc.registerFont("dejavu", join(FONTS, "DejaVuSans.ttf"));
    doc.registerFont("dejavu-bold", join(FONTS, "DejaVuSans-Bold.ttf"));
  }

  private use(run: TextRun, size: number, bold: boolean) {
    const plain = !run.arabic && PLAIN.test(run.text);
    this.doc
      .font(plain ? (bold ? "Helvetica-Bold" : "Helvetica") : bold ? "dejavu-bold" : "dejavu")
      .fontSize(size);
    // Naming a feature keeps the library from laying the run out word by
    // word, which would put the Arabic words in the wrong order.
    return run.arabic ? { features: ["rtla" as PDFKit.Mixins.OpenTypeFeatures] } : {};
  }

  private measured(text: string, size: number, bold: boolean) {
    const runs = textRuns(text).map((run) => {
      const opts = this.use(run, size, bold);
      return { run, opts, width: this.doc.widthOfString(run.text, opts) };
    });
    const gap = size * 0.28;
    const width = runs.reduce((a, r) => a + r.width, 0) + gap * Math.max(0, runs.length - 1);
    return { runs, gap, width };
  }

  width(text: string, size: number, bold = false): number {
    return this.measured(text, size, bold).width;
  }

  /**
   * One line with its baseline at `y`. Too long for `width`, it is set smaller
   * (down to 70 %) and only then cut short.
   */
  line(
    text: string,
    x: number,
    y: number,
    opts: { width: number; size: number; bold?: boolean; align?: "left" | "center" | "right"; color?: string },
  ): void {
    const bold = opts.bold ?? false;
    let shown = text;
    let size = opts.size;
    let m = this.measured(shown, size, bold);
    if (m.width > opts.width) {
      size = Math.max(opts.size * 0.7, (size * opts.width) / m.width - 0.05);
      m = this.measured(shown, size, bold);
      while (m.width > opts.width && shown.length > 1) {
        shown = shown.replace(/…$/, "").slice(0, -1).trimEnd() + "…";
        m = this.measured(shown, size, bold);
        if (shown === "…") break;
      }
    }
    const spare = opts.width - m.width;
    let at = x + (opts.align === "center" ? spare / 2 : opts.align === "right" ? spare : 0);
    for (const { run, width } of m.runs) {
      const o = this.use(run, size, bold);
      this.doc
        .fillColor(opts.color ?? "#111827")
        .text(run.text, at, y, { ...o, lineBreak: false, baseline: "alphabetic" });
      at += width + m.gap;
    }
  }
}
