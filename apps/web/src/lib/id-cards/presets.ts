"use client";

import type { CardDesign, CardElement } from "./elements";
import { GALLERY, type GalleryGroup } from "./gallery";
import type { CardOrientation, CardType } from "./types";

/**
 * Built-in designs, expressed on the same millimetre grid the designer edits.
 *
 * Both orientations come from one description per style, so a school can print
 * any design portrait or landscape and the two stay visually consistent. These
 * are starting points: once opened in the designer every element can be moved,
 * resized, retyped or deleted.
 */

export interface PresetStyle {
  id: string;
  name: string;
  cardType: CardType;
  accent: string;
  /** Header treatment: logo centred over the name, or beside it. */
  centeredHeader: boolean;
  /** Solid bar under the header carrying the card title. */
  titlebar: boolean;
  /** ID shown as an outlined chip rather than a solid one. */
  outlinePill: boolean;
  /** Footer band: accent, light grey, or none. */
  footer: "accent" | "light" | "none";
  /** Extra detail rows beyond class/section/year. */
  rows: { label: string; field: CardElement["field"] }[];
}

const STUDENT_ROWS: PresetStyle["rows"] = [
  { label: "Class", field: "className" },
  { label: "Section", field: "section" },
  { label: "Academic Year", field: "academicYear" },
];

export const PRESET_STYLES: PresetStyle[] = [
  { id: "modern-blue", name: "Modern Blue", cardType: "STUDENT_ID", accent: "#1d4ed8", centeredHeader: true, titlebar: true, outlinePill: false, footer: "accent", rows: STUDENT_ROWS },
  { id: "classic", name: "Classic Style", cardType: "STUDENT_ID", accent: "#0f766e", centeredHeader: false, titlebar: true, outlinePill: true, footer: "light", rows: [...STUDENT_ROWS, { label: "Guardian", field: "guardianName" }] },
  { id: "minimal", name: "Minimal Style", cardType: "STUDENT_ID", accent: "#334155", centeredHeader: false, titlebar: false, outlinePill: true, footer: "none", rows: STUDENT_ROWS },
  { id: "premium", name: "Premium Style", cardType: "STUDENT_ID", accent: "#6d28d9", centeredHeader: true, titlebar: true, outlinePill: false, footer: "accent", rows: STUDENT_ROWS },
  { id: "photo-focused", name: "Photo Focused", cardType: "STUDENT_ID", accent: "#b91c1c", centeredHeader: false, titlebar: false, outlinePill: false, footer: "accent", rows: STUDENT_ROWS },
  { id: "exam-office", name: "Exam Card — Blue", cardType: "EXAM_CARD", accent: "#1e40af", centeredHeader: true, titlebar: true, outlinePill: true, footer: "accent", rows: [
    { label: "Exam", field: "examName" }, { label: "Session", field: "examSession" },
    { label: "Date", field: "examDate" }, { label: "Class", field: "className" },
  ] },
  { id: "exam-academic", name: "Exam Card — Academic", cardType: "EXAM_CARD", accent: "#155e75", centeredHeader: false, titlebar: true, outlinePill: true, footer: "light", rows: [
    { label: "Exam", field: "examName" }, { label: "Date", field: "examDate" },
    { label: "Class", field: "className" }, { label: "Year", field: "academicYear" },
  ] },
  // No photo: a QR code and the written details only. Drawn by `entryCard`.
  { id: "exam-entry", name: "Exam Card — Entry Card", cardType: "EXAM_CARD", accent: "#1d7fc4", centeredHeader: true, titlebar: false, outlinePill: false, footer: "accent", rows: [] },
  // Gold and navy hall ticket with a QR code and no photo. Drawn by `hallTicket`.
  { id: "exam-hall-ticket", name: "Exam Hall Ticket — Gold", cardType: "EXAM_CARD", accent: "#0f766e", centeredHeader: true, titlebar: false, outlinePill: false, footer: "none", rows: [] },
  { id: "clearance-official", name: "Clearance Card", cardType: "CLEARANCE_CARD", accent: "#047857", centeredHeader: true, titlebar: true, outlinePill: true, footer: "accent", rows: [
    { label: "Class", field: "className" }, { label: "Section", field: "section" },
    { label: "Status", field: "clearanceStatus" }, { label: "Issued", field: "issueDate" },
  ] },
  { id: "custom-basic", name: "Custom Card", cardType: "CUSTOM_CARD", accent: "#c2410c", centeredHeader: false, titlebar: true, outlinePill: true, footer: "light", rows: [
    { label: "Class", field: "className" }, { label: "Detail", field: "customLine1" },
    { label: "Note", field: "customLine2" }, { label: "Valid", field: "academicYear" },
  ] },
];

let n = 0;
const id = (p: string) => `${p}-${(n += 1)}`;

/** Label + value pair on one baseline — the pattern the detail rows use. */
function row(
  y: number,
  label: string,
  field: CardElement["field"],
  labelX: number,
  labelW: number,
  valueX: number,
  valueW: number,
): CardElement[] {
  return [
    { id: id("lbl"), type: "text", text: label, x: labelX, y, w: labelW, h: 3, fontSize: 4.6, color: "#64748b", align: "left" },
    { id: id("val"), type: "field", field, x: valueX, y, w: valueW, h: 3, fontSize: 4.8, bold: true, align: "right" },
  ];
}

function portrait(s: PresetStyle, W: number, H: number): CardElement[] {
  const els: CardElement[] = [];
  const headerH = s.titlebar ? 15 : 17;
  const plain = s.footer === "none" && !s.titlebar;

  // Header band
  els.push({ id: id("hdr"), type: "box", x: 0, y: 0, w: W, h: headerH, bg: plain ? "#ffffff" : "accentGradient" });
  const fg = plain ? "#0f172a" : "#ffffff";

  if (s.centeredHeader) {
    els.push({ id: id("logo"), type: "logo", x: W / 2 - 4, y: 1.4, w: 8, h: 8, color: fg });
    els.push({ id: id("sch"), type: "field", field: "schoolName", x: 2, y: 9.6, w: W - 4, h: 3.4, fontSize: 6, bold: true, align: "center", color: fg });
    els.push({ id: id("mot"), type: "field", field: "schoolMotto", x: 2, y: 12.6, w: W - 4, h: 2.6, fontSize: 4.1, align: "center", color: fg, opacity: 0.9 });
  } else {
    els.push({ id: id("logo"), type: "logo", x: 2.4, y: 3, w: 8.4, h: 8.4, color: fg });
    els.push({ id: id("sch"), type: "field", field: "schoolName", x: 12, y: 3.6, w: W - 14, h: 3.6, fontSize: 6, bold: true, color: fg });
    els.push({ id: id("mot"), type: "field", field: "schoolMotto", x: 12, y: 7.1, w: W - 14, h: 2.6, fontSize: 4.1, color: fg, opacity: 0.9 });
  }

  let y = headerH;
  if (s.titlebar) {
    els.push({ id: id("tbbg"), type: "box", x: 0, y, w: W, h: 5, bg: "accentDark" });
    els.push({ id: id("ttl"), type: "field", field: "cardTitle", x: 0, y: y + 0.6, w: W, h: 3.8, fontSize: 5.2, bold: true, align: "center", color: "#ffffff", uppercase: true, letterSpacing: 0.1 });
    y += 5;
  } else if (!plain) {
    els.push({ id: id("strip"), type: "box", x: 0, y, w: W, h: 1.2, bg: "accent" });
    y += 1.2;
  } else {
    els.push({ id: id("rule"), type: "line", x: 0, y, w: W, h: 0.3, borderColor: "#e2e8f0" });
    y += 0.3;
  }

  // Identity block
  const photoW = s.id === "photo-focused" ? 25 : 20;
  const photoH = s.id === "photo-focused" ? 29 : 24;
  const photoY = y + 2;
  els.push({ id: id("photo"), type: "photo", x: (W - photoW) / 2, y: photoY, w: photoW, h: photoH, radius: 1.2, borderWidth: 0.4, borderColor: "accent" });

  let cy = photoY + photoH + 1.4;
  els.push({ id: id("name"), type: "field", field: "studentName", x: 2, y: cy, w: W - 4, h: 4.4, fontSize: 7.2, bold: true, align: "center", color: "accentDark" });
  cy += 4.8;
  els.push({ id: id("idlbl"), type: "field", field: "idLabel", x: 2, y: cy, w: W - 4, h: 2.6, fontSize: 4, align: "center", color: "#64748b", uppercase: true, letterSpacing: 0.09 });
  cy += 2.8;
  els.push({
    id: id("idbg"), type: "box", x: (W - 28) / 2, y: cy, w: 28, h: 6.4, radius: 1,
    bg: s.outlinePill ? "#ffffff" : "accent",
    borderWidth: s.outlinePill ? 0.4 : undefined,
    borderColor: s.outlinePill ? "accent" : undefined,
  });
  els.push({
    id: id("idval"), type: "field", field: "studentId", x: (W - 28) / 2, y: cy, w: 28, h: 6.4,
    fontSize: 7, bold: true, align: "center", mono: true,
    color: s.outlinePill ? "accentDark" : "#ffffff",
  });
  cy += 8;

  // Detail rows
  for (const r of s.rows.slice(0, 4)) {
    els.push(...row(cy, r.label, r.field, 3, 24, W - 27, 24));
    cy += 3.4;
  }

  // Footer, QR and signature sit against the bottom edge.
  const footH = s.footer === "none" ? 0 : 4.4;
  if (s.footer !== "none") {
    els.push({ id: id("ftbg"), type: "box", x: 0, y: H - footH, w: W, h: footH, bg: s.footer === "accent" ? "accentDark" : "#f1f5f9" });
    els.push({ id: id("ft"), type: "field", field: "footerText", x: 1, y: H - footH, w: W - 2, h: footH, fontSize: 4, align: "center", color: s.footer === "accent" ? "#ffffff" : "#475569" });
  }
  const bottom = H - footH - 1;
  els.push({ id: id("qr"), type: "qr", x: 3, y: bottom - 9, w: 9, h: 9 });
  els.push({ id: id("sig"), type: "signature", x: W - 25, y: bottom - 6.5, w: 22, h: 6.5, fontSize: 3.8, color: "#64748b", align: "center" });

  return els;
}

function landscape(s: PresetStyle, W: number, H: number): CardElement[] {
  const els: CardElement[] = [];
  const plain = s.footer === "none" && !s.titlebar;
  const headerH = 11;

  els.push({ id: id("hdr"), type: "box", x: 0, y: 0, w: W, h: headerH, bg: plain ? "#ffffff" : "accentGradient" });
  const fg = plain ? "#0f172a" : "#ffffff";
  els.push({ id: id("logo"), type: "logo", x: 2.4, y: 1.4, w: 8.2, h: 8.2, color: fg });
  els.push({ id: id("sch"), type: "field", field: "schoolName", x: 12, y: 2, w: W - 30, h: 3.6, fontSize: 6.2, bold: true, color: fg });
  els.push({ id: id("mot"), type: "field", field: "schoolMotto", x: 12, y: 5.6, w: W - 30, h: 2.6, fontSize: 4.1, color: fg, opacity: 0.9 });

  let y = headerH;
  if (s.titlebar) {
    els.push({ id: id("tbbg"), type: "box", x: 0, y, w: W, h: 5, bg: "accentDark" });
    els.push({ id: id("ttl"), type: "field", field: "cardTitle", x: 0, y: y + 0.6, w: W, h: 3.8, fontSize: 5.2, bold: true, align: "center", color: "#ffffff", uppercase: true, letterSpacing: 0.1 });
    y += 5;
  } else if (!plain) {
    els.push({ id: id("strip"), type: "box", x: 0, y, w: W, h: 1.2, bg: "accent" });
    y += 1.2;
  }

  // Left column: photo above QR. Right column: identity then details.
  const px = 3;
  const py = y + 2;
  els.push({ id: id("photo"), type: "photo", x: px, y: py, w: 16, h: 20, radius: 1.2, borderWidth: 0.4, borderColor: "accent" });
  els.push({ id: id("qr"), type: "qr", x: px, y: py + 21, w: 8.6, h: 8.6 });

  const rx = 23;
  const rw = W - rx - 3;
  let cy = py;
  els.push({ id: id("name"), type: "field", field: "studentName", x: rx, y: cy, w: rw, h: 4.2, fontSize: 6.8, bold: true, color: "accentDark" });
  cy += 4.6;
  els.push({ id: id("idlbl"), type: "field", field: "idLabel", x: rx, y: cy, w: 22, h: 2.6, fontSize: 4, color: "#64748b", uppercase: true, letterSpacing: 0.09 });
  cy += 2.8;
  els.push({
    id: id("idbg"), type: "box", x: rx, y: cy, w: 27, h: 6.2, radius: 1,
    bg: s.outlinePill ? "#ffffff" : "accent",
    borderWidth: s.outlinePill ? 0.4 : undefined,
    borderColor: s.outlinePill ? "accent" : undefined,
  });
  els.push({
    id: id("idval"), type: "field", field: "studentId", x: rx, y: cy, w: 27, h: 6.2,
    fontSize: 6.8, bold: true, align: "center", mono: true,
    color: s.outlinePill ? "accentDark" : "#ffffff",
  });
  cy += 7.4;

  for (const r of s.rows.slice(0, 4)) {
    els.push(...row(cy, r.label, r.field, rx, 24, W - 27, 24));
    cy += 3.2;
  }

  const footH = s.footer === "none" ? 0 : 4.2;
  if (s.footer !== "none") {
    els.push({ id: id("ftbg"), type: "box", x: 0, y: H - footH, w: W, h: footH, bg: s.footer === "accent" ? "accentDark" : "#f1f5f9" });
    els.push({ id: id("ft"), type: "field", field: "footerText", x: 1, y: H - footH, w: W - 2, h: footH, fontSize: 4, align: "center", color: s.footer === "accent" ? "#ffffff" : "#475569" });
  }
  els.push({ id: id("sig"), type: "signature", x: W - 27, y: H - footH - 7.5, w: 24, h: 6.4, fontSize: 3.8, color: "#64748b", align: "center" });

  return els;
}

/**
 * The exam entry card schools hand out at the door: school banner, then the
 * student's details line by line beside a QR code. It carries no photo.
 * The branch and the slogan are plain text, so a school retypes them freely.
 */
function entryCard(W: number, H: number): CardElement[] {
  const wide = W > H;
  const els: CardElement[] = [];
  const text = (t: string, x: number, y: number, w: number, h: number, fontSize: number, extra: Partial<CardElement> = {}) =>
    els.push({ id: id("t"), type: "text", text: t, x, y, w, h, fontSize, bold: true, color: "#0f172a", ...extra });
  const field = (f: CardElement["field"], x: number, y: number, w: number, h: number, fontSize: number, extra: Partial<CardElement> = {}) =>
    els.push({ id: id("f"), type: "field", field: f, x, y, w, h, fontSize, color: "#0f172a", ...extra });

  els.push({ id: id("hdr"), type: "box", x: 0, y: 0, w: W, h: 9, bg: "accent" });
  els.push({ id: id("band"), type: "box", x: 0, y: 9, w: W, h: 7, bg: "#dbeafe" });
  els.push({ id: id("logo"), type: "logo", x: 1.5, y: 1.5, w: 13, h: 13, color: "accentDark" });
  field("schoolName", 15.5, 0.8, W - 17, 7.4, wide ? 9 : 6.5, { bold: true, align: "center", color: "#ffffff", uppercase: true });
  field("schoolMotto", 15.5, 9.5, W - 17, 6, wide ? 8 : 6, { bold: true, align: "center", color: "#7f1d1d" });

  text("Exam Class Entry Card", 2, 17, wide ? 48 : W - 4, 4.6, wide ? 7.5 : 6.5);
  field("examName", wide ? 50 : 2, wide ? 17 : 21.6, wide ? W - 52 : W - 4, 4.6, 6.5, { bold: true, align: wide ? "right" : "left" });

  const left = wide ? 22 : 2;
  const top = wide ? 22.4 : 27;
  const step = wide ? 4.9 : 5.6;
  const full = W - left - 1.5;
  const half = full / 2;
  const line = (i: number) => top + i * step;

  text("RNO:", left, line(0), 9, 4.4, 7);
  field("studentId", left + 9, line(0), wide ? 21 : full - 9, 4.4, 7);
  const dateX = wide ? left + 31 : left;
  const dateY = line(wide ? 0 : 1);
  text("Date:", dateX, dateY, 8.5, 4.4, 7);
  field("examDateDmy", dateX + 8.5, dateY, W - dateX - 9.5, 4.4, 7);
  const n = wide ? 1 : 2;
  text("Name:", left, line(n), 10.5, 4.4, 7);
  field("studentName", left + 10.5, line(n), full - 10.5, 4.4, 7, { bold: true });
  text("M-Name:", left, line(n + 1), 13.5, 4.4, 7);
  field("motherName", left + 13.5, line(n + 1), full - 13.5, 4.4, 6.5);
  text("A/Year:", left, line(n + 2), 11.5, 4.4, 7);
  field("academicYear", left + 11.5, line(n + 2), (wide ? half + 4 : full) - 11.5, 4.4, 6);
  const brX = wide ? left + half + 5 : left;
  const brY = line(wide ? n + 2 : n + 3);
  text("Branch:", brX, brY, 12, 4.4, 7);
  text("HQ", brX + 12, brY, 12, 4.4, 6.5, { bold: false });
  const c = wide ? n + 3 : n + 4;
  text("Class:", left, line(c), 10, 4.4, 7);
  field("className", left + 10, line(c), (wide ? half : full) - 10, 4.4, 7, { bold: true });
  const secX = wide ? left + half + 5 : left;
  const secY = line(wide ? c : c + 1);
  text("Section:", secX, secY, 12.5, 4.4, 7);
  field("section", secX + 12.5, secY, 12, 4.4, 7, { bold: true });

  els.push(
    wide
      ? { id: id("qr"), type: "qr", x: 2, y: 24, w: 18, h: 18 }
      : { id: id("qr"), type: "qr", x: (W - 16) / 2, y: H - 22.5, w: 16, h: 16 },
  );
  els.push({ id: id("ftbg"), type: "box", x: 0, y: H - 5.5, w: W, h: 5.5, bg: "accent" });
  text("GUUSHAADU WAXAY KUXIRAN TAHAY DADAAL KAAGA", 1, H - 5.5, W - 2, 5.5, wide ? 6 : 4.2, { align: "center", color: "#ffffff" });
  return els;
}

/**
 * Frame of the hall ticket, as one vector picture: the ornament is far past
 * what plain boxes can draw, and a picture still prints when the browser is
 * told to leave background colours out.
 */
const HALL_TICKET_ART = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 678" width="1080" height="678" preserveAspectRatio="none">
<defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b2a4a"/><stop offset=".45" stop-color="#0f766e"/><stop offset="1" stop-color="#0a1f44"/></linearGradient>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3dc8c"/><stop offset=".5" stop-color="#c9982f"/><stop offset="1" stop-color="#ecd07a"/></linearGradient>
<linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d2350"/><stop offset="1" stop-color="#081633"/></linearGradient></defs>
<rect width="1080" height="678" fill="url(#t)"/>
<g stroke="#2dd4bf" stroke-opacity=".28" stroke-width="2"><path d="M0 90L90 0M0 130L130 0M0 170L170 0M1080 90L990 0M1080 130L950 0M1080 588L990 678M1080 548L950 678M0 588L90 678M0 548L130 678"/></g>
<path d="M46 226H1034V596L990 640H90L46 596Z" fill="#f7fbfb" stroke="url(#g)" stroke-width="4"/>
<g fill="none" stroke="url(#g)" stroke-width="4"><path d="M32 100V32H140M940 32H1048V100M32 578V648H140M940 648H1048V578"/><path d="M32 250V578M1048 250V578M140 648H940M140 32H490M590 32H940" stroke-width="2"/></g>
<path d="M46 46H100L46 100ZM1034 46H980L1034 100Z" fill="url(#g)"/>
<path d="M24 138L104 54H486L540 22L594 54H976L1056 138L976 226H104Z" fill="url(#n)" stroke="url(#g)" stroke-width="5"/>
<path d="M42 138L110 66H490L540 37L590 66H970L1038 138L970 214H110Z" fill="none" stroke="url(#g)" stroke-width="1.8"/>
<path d="M68 138L86 119L104 138L86 157ZM976 138L994 119L1012 138L994 157Z" fill="url(#g)"/>
<circle cx="540" cy="132" r="71" fill="#fff" stroke="url(#g)" stroke-width="5"/>
<path d="M326 222H400V276H326L346 249ZM754 222H680V276H754L734 249Z" fill="#a87a1f"/>
<path d="M362 210H718V266H362Z" fill="url(#g)" stroke="#8a6214" stroke-width="1.5"/>
</svg>`,
)}`;

/**
 * Exam hall ticket in gold and navy. The left of the banner is the school's
 * name, the right is free for a second language; both are ordinary elements.
 * Laid out on the art's own 1080×678 grid, which is a standard 86×54 mm card.
 */
function hallTicket(W: number, H: number): CardElement[] {
  const X = (v: number) => (v / 1080) * W;
  const Y = (v: number) => (v / 678) * H;
  const pt = (v: number) => Math.round(v * (W / 1080) * 28.35) / 10;
  const navy = "#0a1d44";
  const gold = "#f0d583";
  const els: CardElement[] = [
    { id: id("art"), type: "image", src: HALL_TICKET_ART, fit: "fill", x: 0, y: 0, w: W, h: H, locked: true },
    { id: id("logo"), type: "logo", x: X(540) - X(62), y: Y(132) - X(62), w: X(124), h: X(124), radius: X(62), color: navy },
  ];
  const put = (what: { text: string } | { field: CardElement["field"] }, x: number, y: number, w: number, h: number, size: number, extra: Partial<CardElement> = {}) =>
    els.push({ id: id("h"), type: "text" in what ? "text" : "field", ...what, x: X(x), y: Y(y), w: X(w), h: Y(h), fontSize: pt(size), color: navy, ...extra });

  put({ field: "schoolName" }, 112, 72, 346, 76, 21, { bold: true, align: "center", color: gold, uppercase: true });
  put({ field: "schoolMotto" }, 112, 146, 346, 50, 18, { align: "center", color: "#ffffff" });
  put({ field: "schoolAddress" }, 622, 84, 346, 56, 21, { bold: true, align: "center", color: gold });
  put({ field: "schoolPhone" }, 622, 146, 346, 40, 19, { align: "center", color: "#ffffff" });
  put({ text: "EXAM HALL TICKET" }, 362, 210, 356, 56, 34, { bold: true, align: "center" });

  const row = (y: number, label: string, labelW: number, lineEnd: number) => {
    els.push({ id: id("lb"), type: "box", x: X(88), y: Y(y), w: X(labelW), h: Y(48), bg: "#dcb655" });
    put({ text: label }, 100, y, labelW - 12, 48, 25, { bold: true });
    els.push({ id: id("ln"), type: "line", x: X(88), y: Y(y + 48), w: X(lineEnd - 88), h: 0.25, borderColor: "#c9982f" });
    return 88 + labelW + 14;
  };
  let v = row(290, "Student's Name:", 236, 992);
  put({ field: "studentName" }, v, 290, 992 - v, 48, 29, { bold: true });
  v = row(368, "Academic Year:", 226, 770);
  put({ field: "academicYear" }, v, 368, 770 - v, 48, 29, { bold: true });
  v = row(446, "Student's Class:", 232, 770);
  put({ field: "className" }, v, 446, 160, 48, 29, { bold: true });
  put({ text: "|  Section:" }, v + 162, 446, 140, 48, 29, { bold: true });
  put({ field: "section" }, v + 306, 446, 770 - v - 306, 48, 29, { bold: true });
  v = row(524, "Exam Type:", 176, 770);
  put({ field: "examName" }, v, 524, 770 - v, 48, 29, { bold: true });

  els.push({ id: id("qr"), type: "qr", x: X(812), y: Y(356), w: X(180), h: X(180) });
  put({ field: "studentId" }, 792, 540, 220, 28, 22, { bold: true, align: "center" });
  put({ text: "STUDENT EXAM CARD" }, 700, 592, 292, 30, 20, { align: "right" });
  return els;
}

/** Build a fresh design for a style at the given physical size. */
export function presetDesign(
  styleId: string,
  orientation: CardOrientation,
  width: number,
  height: number,
): CardDesign {
  const drawn = GALLERY.find((g) => g.id === styleId);
  if (drawn) return { width, height, accent: drawn.accent, elements: drawn.draw(width, height) };
  const s = PRESET_STYLES.find((p) => p.id === styleId) ?? PRESET_STYLES[0];
  return {
    width,
    height,
    accent: s.accent,
    elements:
      s.id === "exam-entry"
        ? entryCard(width, height)
        : s.id === "exam-hall-ticket"
        ? hallTicket(width, height)
        : orientation === "PORTRAIT" ? portrait(s, width, height) : landscape(s, width, height),
  };
}

/** A template as the chooser sees it, whichever way it is drawn. */
export interface CardStyle {
  id: string;
  name: string;
  cardType: CardType;
  accent: string;
  group: GalleryGroup;
  /** The one shape it is drawn for; absent when it can be turned either way. */
  shape?: CardOrientation;
}

const GROUP_OF_TYPE: Record<CardType, GalleryGroup> = {
  STUDENT_ID: "STUDENT",
  EXAM_CARD: "ENTRY",
  CLEARANCE_CARD: "CLEARANCE",
  CUSTOM_CARD: "LIBRARY",
};

/** Every template there is: the ones schools already print with come first. */
export const CARD_STYLES: CardStyle[] = [
  ...PRESET_STYLES.map(({ id, name, cardType, accent }) => ({
    id, name, cardType, accent, group: GROUP_OF_TYPE[cardType],
  })),
  ...GALLERY.map(({ id, name, cardType, accent, group, orientation }) => ({
    id, name, cardType, accent, group, shape: orientation,
  })),
];

export function presetsForType(cardType: string): CardStyle[] {
  return CARD_STYLES.filter((p) => p.cardType === cardType);
}

export function presetById(id: string): CardStyle | undefined {
  return CARD_STYLES.find((p) => p.id === id);
}
