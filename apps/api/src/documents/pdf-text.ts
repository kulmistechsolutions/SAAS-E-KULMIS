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
    opts: {
      width: number;
      size: number;
      bold?: boolean;
      align?: "left" | "center" | "right";
      /** null keeps the colour the document is already drawing in. */
      color?: string | null;
    },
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
      if (opts.color !== null) this.doc.fillColor(opts.color ?? "#111827");
      this.doc.text(run.text, at, y, { ...o, lineBreak: false, baseline: "alphabetic" });
      at += width + m.gap;
    }
  }
}

/**
 * Makes a document that writes in Helvetica able to print any name.
 *
 * Helvetica holds only Western letters, so an Arabic name came out as a row of
 * odd signs. Text it can write is still written exactly as before; the rest
 * goes through PdfText, in the size, weight and colour already set.
 */
export function printsAnyName(doc: PDFKit.PDFDocument): PDFKit.PDFDocument {
  const inner = doc as unknown as { _font: { name: string }; _fontSize: number };
  const write = doc.text.bind(doc) as (...a: unknown[]) => PDFKit.PDFDocument;
  const measure = doc.widthOfString.bind(doc);
  const pdf = new PdfText(doc);
  let busy = false;

  /** Do it with PdfText, then put the font back as it was. */
  const own = <T>(run: (size: number, bold: boolean) => T): T => {
    const { name } = inner._font;
    const size = inner._fontSize;
    busy = true;
    try {
      return run(size, /bold/i.test(name));
    } finally {
      busy = false;
      doc.font(name).fontSize(size);
    }
  };

  doc.widthOfString = ((text: string, options?: PDFKit.Mixins.TextOptions) =>
    busy || PLAIN.test(text)
      ? measure(text, options)
      : own((size, bold) => pdf.width(text, size, bold))) as typeof doc.widthOfString;

  doc.text = ((text: string, x?: unknown, y?: unknown, options?: PDFKit.Mixins.TextOptions) => {
    if (busy || typeof x !== "number" || typeof y !== "number" || PLAIN.test(text.replace(/\s/g, " "))) {
      return write(text, x, y, options);
    }
    return own((size, bold) => {
      const width = options?.width ?? doc.page.width - doc.page.margins.right - x;
      const align = options?.align === "justify" ? "left" : (options?.align as "left" | "center" | "right" | undefined);
      const oneLine = options?.lineBreak === false || options?.ellipsis;
      const lines = oneLine ? [text] : text.split("\n").flatMap((l) => wrap(l, width, (t) => pdf.width(t, size, bold)));
      lines.forEach((l, i) =>
        // Helvetica's letters stand 0.718 of the size above the line.
        pdf.line(l, x, y + size * (0.718 + 1.2 * i), { width, size, bold, align, color: null }),
      );
      doc.x = x;
      doc.y = y + size * 1.2 * lines.length;
      return doc;
    });
  }) as typeof doc.text;
  return doc;
}

function wrap(text: string, width: number, measure: (t: string) => number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && measure(`${last} ${word}`) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}
