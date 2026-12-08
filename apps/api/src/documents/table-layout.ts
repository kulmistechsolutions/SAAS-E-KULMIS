/**
 * Column widths for a printed table, taken from what is in the columns.
 *
 * Stretching every column by the same factor to fill the page left a
 * two-digit mark sitting in a column as wide as a name, and sent a
 * five-subject sheet out landscape with half of every row empty. Here each
 * column is as wide as its widest value or label (a long subject name may
 * wrap onto a second heading line instead of widening the column), the
 * paper turns landscape only when the columns do not fit upright, and any
 * room left over goes to the columns that can use it: blank columns meant
 * for handwriting first, otherwise the text columns such as the name.
 */

export const A4 = { w: 595.28, h: 841.89 };

export interface Measure {
  /** Width of `text` in the bold heading face at `size`. */
  head(text: string, size: number): number;
  /** Width of `text` in the body face at `size`. */
  body(text: string, size: number): number;
}

export interface ColumnPlan {
  landscape: boolean;
  font: number;
  /** Width of every column, in points. */
  widths: number[];
  /** Left edge of the table. */
  x: number;
  /** Total table width. */
  width: number;
  /** Lines the heading row needs (1–3). */
  headLines: number;
  /** Centre short columns (marks, grades); text columns are left-aligned. */
  align: ("left" | "center")[];
}

const PAD = 2.5;
const AIR = 2; // a little breathing room either side of the widest value
const MAX_HEAD_LINES = 3;
const PORTRAIT_MIN_FONT = 7;

export function planColumns(
  m: Measure,
  columns: { key: string; label: string; width?: number }[],
  rows: Record<string, string | number>[],
  opts: { landscape?: boolean; margin: number },
): ColumnPlan {
  const n = columns.length;
  const values = columns.map((c) =>
    rows.map((r) => String(r[c.key] ?? "").trim()),
  );
  const blank = values.map((v) => v.every((s) => s === ""));
  // A text column is one whose widest value is long, like a name or a remark.
  const longest = values.map((v) => v.reduce((a, s) => Math.max(a, s.length), 0));
  const isText = longest.map((len, i) => !blank[i] && len > 12);

  const natural = (font: number) => {
    const widths = columns.map((c, i) => {
      const data = values[i]!.reduce((a, s) => Math.max(a, m.body(s, font)), 0);
      const label = m.head(c.label, font);
      const word = c.label
        .split(/\s+/)
        .reduce((a, w) => Math.max(a, m.head(w, font)), 0);
      // A heading may wrap so it is never what makes a column wide.
      let head = label;
      if (label > data) head = Math.max(word, data, label / MAX_HEAD_LINES);
      // A blank column is there to be written in: keep the room it asked for.
      const want = blank[i] ? Math.max(c.width ?? 44, 44) : 0;
      return Math.max(data, head, want) + PAD * 2 + AIR;
    });
    return { widths };
  };

  const contentW = (landscape: boolean) => (landscape ? A4.h : A4.w) - opts.margin * 2;
  const total = (w: number[]) => w.reduce((a, b) => a + b, 0);

  // Full-size type to start with; it only gets smaller when the columns
  // need the room.
  let font = 8;
  let plan = natural(font);
  let landscape = opts.landscape;
  if (landscape === undefined) {
    // Upright A4 is what a school files and photocopies, so a sheet stays
    // portrait if slightly smaller type (down to 7 pt, still easy to read
    // on paper) makes it fit; only a wider table turns the page.
    landscape = true;
    for (let f = font; f >= PORTRAIT_MIN_FONT - 0.01; f -= 0.5) {
      const p = natural(f);
      if (total(p.widths) <= contentW(false)) {
        font = f;
        plan = p;
        landscape = false;
        break;
      }
    }
  }
  const room = contentW(landscape);

  // Too wide even so: smaller type before anything is cut short.
  while (total(plan.widths) > room && font > 6) {
    font = Math.max(6, font - 0.5);
    plan = natural(font);
  }

  let widths = plan.widths.slice();
  let over = total(widths) - room;
  if (over > 0) {
    // Still too wide: the text columns give up width (their ends are
    // ellipsized), then everything shrinks alike.
    const textW = widths.reduce((a, w, i) => a + (isText[i] ? w : 0), 0);
    const floor = 60;
    const give = widths.reduce((a, w, i) => a + (isText[i] ? Math.max(0, w - floor) : 0), 0);
    if (give > 0 && textW > 0) {
      const take = Math.min(over, give);
      widths = widths.map((w, i) =>
        isText[i] ? w - (Math.max(0, w - floor) / give) * take : w,
      );
      over -= take;
    }
    if (over > 0) {
      const k = room / total(widths);
      widths = widths.map((w) => w * k);
    }
  } else {
    // Room to spare: it goes where it helps, and no column is padded out.
    let spare = -over;
    const takers = blank.some(Boolean)
      ? blank.map((b) => b)
      : isText.some(Boolean)
        ? isText
        : null;
    if (takers) {
      const cap = (w: number, i: number) =>
        blank[i] ? w * 4 : Math.max(w * 1.6, w + 60);
      const share = widths.reduce((a, w, i) => a + (takers[i] ? w : 0), 0);
      const grant = widths.map((w, i) => (takers[i] ? Math.min(cap(w, i) - w, (w / share) * spare) : 0));
      widths = widths.map((w, i) => w + grant[i]!);
      spare -= total(grant);
    }
    // What is left is spread thinly; beyond that the table is centred.
    const each = Math.min(spare / n, 14);
    widths = widths.map((w) => w + each);
  }

  const width = total(widths);
  // Lines each heading needs at its final width (a word wider than the
  // column is ellipsized rather than given a line of its own).
  const headLines = widths.reduce((a, w, i) => {
    const words = columns[i]!.label.split(/\s+/).filter(Boolean);
    const inner = w - PAD * 2;
    let lines = 1;
    let line = 0;
    for (const word of words) {
      const ww = m.head(word, font);
      const sp = line > 0 ? m.head(" ", font) : 0;
      if (line > 0 && line + sp + ww > inner) {
        lines++;
        line = ww;
      } else line += sp + ww;
    }
    return Math.max(a, Math.min(MAX_HEAD_LINES, lines));
  }, 1);
  const align = columns.map((_, i) => (isText[i] || blank[i] ? "left" : "center") as "left" | "center");
  return {
    landscape,
    font,
    widths,
    x: opts.margin + Math.max(0, (room - width) / 2),
    width,
    headLines,
    align,
  };
}
