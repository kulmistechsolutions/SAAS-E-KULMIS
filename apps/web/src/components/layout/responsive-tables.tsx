"use client";

import { useEffect } from "react";

/**
 * Every wide table, readable and usable on a phone.
 *
 * The system has over a hundred tables and each was drawn for a desk. On a
 * phone the names were cut off and the buttons at the end of a row sat a
 * thousand pixels to the side, so a school could look at a list but not work
 * from it. Rather than a second, hand-kept phone version of every table, this
 * reads each one's own headings and marks its cells with them; globals.css
 * then lays each row out as a card.
 *
 * It only marks: nothing is added to or taken from the page, so React keeps
 * full ownership of the table. A table that fits the screen is left alone,
 * and one that is a grid by nature (a timetable, a results sheet with a
 * column for each subject) keeps scrolling sideways with its names held still.
 *
 * `data-mobile="scroll"` on a table opts it out of cards, and
 * `data-mobile="keep"` leaves it untouched altogether.
 */

const PHONE = "(max-width: 767px)";
/** Past this many columns a card is longer than the screen it was meant to fit. */
const MAX_CARD_COLUMNS = 16;

const text = (el: Element | null | undefined) =>
  (el?.textContent ?? "").replace(/\s+/g, " ").trim();

const set = (el: Element, name: string, value: string | null) => {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};

/** The width a table may take before its box starts to scroll or cut it off. */
function roomFor(table: HTMLTableElement): number {
  let p = table.parentElement;
  while (p && p !== document.body) {
    if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return p.clientWidth;
    p = p.parentElement;
  }
  return document.documentElement.clientWidth;
}

interface Head {
  /** One label for each column, spans counted. */
  labels: string[];
  cells: HTMLTableCellElement[];
}

function readHead(table: HTMLTableElement): Head | null {
  const rows = table.tHead?.rows;
  if (!rows || rows.length !== 1) return null;
  const cells = [...rows[0]!.cells];
  if (cells.some((c) => c.colSpan > 1)) return null;
  // Arrows and sort marks are drawn with icons, so the text is the name alone.
  return { labels: cells.map((c) => text(c).replace(/[▲▼↕↑↓]/g, "").trim()), cells };
}

/** The running number: "#", "S/N", or any narrow first column of plain counts. */
const isSerial = (label: string, c: Element, at: number) =>
  at <= 1 && /^\d{1,4}$/.test(text(c)) && !c.querySelector("a, button") && /^(#|s\/?n\.?|no\.?|t\/?t|م|الرقم التسلسلي|)$/i.test(label);

const isControl = (c: Element) => !!c.querySelector("input[type=checkbox], input[type=radio]") && !text(c);

/**
 * Which column says whose row this is: the first with real words in it. A
 * serial number, a code or a date never is.
 */
function titleColumn(rows: HTMLTableRowElement[], columns: number): number {
  const sample = rows.slice(0, 6);
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < Math.min(columns, 6); i++) {
    let score = 0;
    for (const r of sample) {
      const cell = r.cells[i];
      if (!cell || cell.querySelector("input, select, textarea")) continue;
      const s = text(cell);
      const letters = s.replace(/[^\p{L} ]/gu, "").trim().length;
      if (letters < 3 || /^\S*\d\S*$/.test(s)) continue;
      // A cell holding a whole list of things is not what the row is called.
      score += (letters > 60 ? 4 : Math.min(letters, 24)) + (cell.querySelector("img, a") ? 8 : 0);
    }
    // Earlier columns win a near tie: a list is named from its left.
    score /= 1 + i * 0.35;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

function clear(table: HTMLTableElement) {
  set(table, "data-m", null);
}

function mark(table: HTMLTableElement) {
  const wish = table.dataset.mobile;
  if (wish === "keep" || table.parentElement?.closest("table, [data-mobile=keep]")) return;

  const head = readHead(table);
  const bodyRows = [...table.tBodies].flatMap((b) => [...b.rows]);
  const full = head ? bodyRows.filter((r) => r.cells.length === head.labels.length) : [];

  if (!table.hasAttribute("data-m")) {
    const room = roomFor(table);
    if (room === 0 || table.offsetWidth <= room + 2) return;
  }

  const asCards =
    wish !== "scroll" &&
    !!head &&
    head.labels.length >= 3 &&
    head.labels.length <= MAX_CARD_COLUMNS &&
    !bodyRows.some((r) => [...r.cells].some((c) => c.rowSpan > 1));

  const columns = head?.labels.length ?? bodyRows[0]?.cells.length ?? 0;
  const title = titleColumn(full.length ? full : bodyRows, columns);
  set(table, "data-m", asCards ? "cards" : "scroll");

  if (!asCards) {
    // The names stay put while the marks slide under the thumb.
    if (title >= 0 && title <= 3) {
      for (const r of [...(table.tHead?.rows ?? []), ...bodyRows]) {
        const cell = r.cells[title];
        if (cell && r.cells.length > title + 1 && cell.colSpan === 1) set(cell, "data-m-stick", "");
      }
    }
    return;
  }

  // The heading row stays only for what can be pressed in it: "select all"
  // and the columns that sort.
  let anyControl = false;
  for (const c of head.cells) {
    const press = !!c.querySelector("input, button, select, [role=button]");
    anyControl ||= press;
    set(c, "data-m-press", press ? "" : null);
  }
  set(table, "data-m-head", anyControl ? "" : null);

  for (const r of [...bodyRows, ...[...(table.tFoot?.rows ?? [])]]) {
    const cells = [...r.cells];
    let col = 0;
    cells.forEach((c, i) => {
      const at = col;
      col += c.colSpan;
      // A line across the whole table: "no records", or a group's heading.
      if (cells.length === 1 || c.colSpan > 2) {
        set(c, "data-m-cell", "wide");
        set(c, "data-m-label", null);
        return;
      }
      const label = head.labels[at] ?? "";
      const press = c.querySelector("button, a");
      const isLast = i === cells.length - 1;
      // Only the tick that picks the row sits in its corner. A tick under a
      // heading of its own (view, create, delete…) is an answer, and stays one.
      const kind = at === 0 && isControl(c)
        ? "check"
        : at === title && r.parentElement?.tagName !== "TFOOT"
          ? "title"
          : isSerial(label, c, at)
            ? "serial"
          : press && (isLast || (!label && i > 0))
            ? "actions"
            : !text(c) && !c.querySelector("input, select, textarea, img, svg, button")
              ? "empty"
              : "field";
      set(c, "data-m-cell", kind);
      set(c, "data-m-label", kind === "field" && label ? label : null);
    });
  }
}

export function ResponsiveTables() {
  useEffect(() => {
    const phone = window.matchMedia(PHONE);
    const seen = new Set<HTMLTableElement>();
    let frame = 0;
    const waiting = new Set<HTMLTableElement>();

    const flush = () => {
      frame = 0;
      for (const table of waiting) if (table.isConnected) mark(table);
      waiting.clear();
    };
    const ask = (table: HTMLTableElement) => {
      if (!phone.matches) return;
      waiting.add(table);
      if (!frame) frame = requestAnimationFrame(flush);
    };

    // A table drawn inside a closed tab has no width until the tab opens.
    const resized = new ResizeObserver((entries) => {
      for (const e of entries) ask(e.target as HTMLTableElement);
    });
    const meet = (table: HTMLTableElement) => {
      if (!seen.has(table)) {
        seen.add(table);
        resized.observe(table);
      }
      ask(table);
    };
    const meetAll = (root: ParentNode) => root.querySelectorAll("table").forEach(meet);

    const watcher = new MutationObserver((changes) => {
      for (const c of changes) {
        const host = c.target instanceof Element ? c.target : c.target.parentElement;
        const table = host?.closest("table");
        if (table) meet(table);
        else
          c.addedNodes.forEach((n) => {
            if (n instanceof HTMLTableElement) meet(n);
            else if (n instanceof Element) meetAll(n);
          });
      }
      for (const table of seen)
        if (!table.isConnected) {
          resized.unobserve(table);
          seen.delete(table);
        }
    });

    // Turned to landscape, or a window made wide: measure again from nothing.
    const again = () => {
      for (const table of seen) {
        clear(table);
        ask(table);
      }
    };

    meetAll(document);
    watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
    phone.addEventListener("change", again);
    return () => {
      watcher.disconnect();
      resized.disconnect();
      phone.removeEventListener("change", again);
      cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
