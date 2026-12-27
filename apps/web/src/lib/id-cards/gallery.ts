"use client";

import type { CardElement } from "./elements";
import type { CardOrientation, CardType } from "./types";

/**
 * The template gallery: finished designs a school can print as they are or
 * open in the designer. Each is drawn for one shape, on the same millimetre
 * grid as every other card.
 *
 * Ids are permanent — a school's saved layout is filed under them. Add new
 * ones freely; never rename or reuse one.
 */

/** What a card is for, so the chooser can group what is there. */
export type GalleryGroup =
  | "ENTRY" | "MONTHLY" | "MIDTERM" | "FINAL" | "QURAN" | "NATIONAL" | "PRACTICAL"
  | "STUDENT" | "CLEARANCE" | "LIBRARY";

export interface GalleryStyle {
  id: string;
  name: string;
  cardType: CardType;
  group: GalleryGroup;
  accent: string;
  orientation: CardOrientation;
  draw: (W: number, H: number) => CardElement[];
}

let n = 0;
const INK = "#0f172a";
const GREY = "#64748b";
type Extra = Partial<CardElement>;

/** Draws in millimetres on the standard card, then fits the size asked for. */
function sheet(W: number, H: number, wide: boolean) {
  const kx = W / (wide ? 86 : 54);
  const ky = H / (wide ? 54 : 86);
  const k = Math.min(kx, ky);
  const els: CardElement[] = [];
  const add = (type: CardElement["type"], x: number, y: number, w: number, h: number, extra: Extra) => {
    const el: CardElement = { ...extra, id: `g-${(n += 1)}`, type, x: x * kx, y: y * ky, w: w * kx, h: h * ky };
    if (extra.fontSize) el.fontSize = Math.round(extra.fontSize * k * 10) / 10;
    els.push(el);
  };
  return {
    els,
    text: (text: string, x: number, y: number, w: number, h: number, fontSize: number, extra: Extra = {}) =>
      add("text", x, y, w, h, { text, fontSize, color: INK, ...extra }),
    field: (field: CardElement["field"], x: number, y: number, w: number, h: number, fontSize: number, extra: Extra = {}) =>
      add("field", x, y, w, h, { field, fontSize, color: INK, ...extra }),
    box: (x: number, y: number, w: number, h: number, bg: string, extra: Extra = {}) => add("box", x, y, w, h, { bg, ...extra }),
    frame: (x: number, y: number, w: number, h: number, borderColor: string, extra: Extra = {}) =>
      add("box", x, y, w, h, { borderColor, borderWidth: 0.3, ...extra }),
    rule: (x: number, y: number, w: number, borderColor = "#cbd5e1", h = 0.25) => add("line", x, y, w, h, { borderColor }),
    logo: (x: number, y: number, s: number, extra: Extra = {}) => add("logo", x, y, s, s, { color: "accentDark", ...extra }),
    qr: (x: number, y: number, s: number) => add("qr", x, y, s, s, {}),
    photo: (x: number, y: number, w: number, h: number, extra: Extra = {}) =>
      add("photo", x, y, w, h, { borderWidth: 0.5, borderColor: "accent", radius: 1.2, ...extra }),
    mark: (x: number, y: number, s: number, opacity = 0.08) => add("watermark", x, y, s, s, { opacity, locked: true }),
    sign: (x: number, y: number, w: number, text: string, extra: Extra = {}) =>
      add("signature", x, y, w, 6, { text, fontSize: 4.2, color: GREY, align: "center", ...extra }),
    /** One vector picture under everything; ACCENTHEX/DARKHEX follow the card's colour. */
    art: (body: string) =>
      add("image", 0, 0, wide ? 86 : 54, wide ? 54 : 86, {
        fit: "fill",
        locked: true,
        src: `data:image/svg+xml,${encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${wide ? "860 540" : "540 860"}" width="${wide ? 860 : 540}" height="${wide ? 540 : 860}" preserveAspectRatio="none">${body}</svg>`,
        )}`,
      }),
  };
}
type Sheet = ReturnType<typeof sheet>;

/** "Label  value" lines sharing one label column, each on a hairline. */
function lines(s: Sheet, x: number, y: number, w: number, step: number, labelW: number, size: number, rows: [string, CardElement["field"]][], ink = INK, rule = "#dbe2ea") {
  rows.forEach(([label, field], i) => {
    const at = y + i * step;
    s.text(label, x, at, labelW, step - 0.6, size - 1, { color: ink === INK ? GREY : ink });
    s.field(field, x + labelW, at, w - labelW, step - 0.6, size, { bold: true, color: ink });
    s.rule(x, at + step - 0.5, w, rule, 0.2);
  });
}

const A = "ACCENTHEX";
const D = "DARKHEX";
const GOLD = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e3a1"/><stop offset=".5" stop-color="#c9982f"/><stop offset="1" stop-color="#eed27e"/></linearGradient>`;
const BRAND = `<linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${A}"/><stop offset="1" stop-color="${D}"/></linearGradient>`;

// ── Exam cards (86 × 54) ──────────────────────────────────────────────────

/** Banner, watermark crest, details beside the QR, slogan along the foot. */
function entryCrest(W: number, H: number) {
  const s = sheet(W, H, true);
  s.mark(23, 13, 40, 0.1);
  s.box(0, 0, 86, 8.4, "accent");
  s.box(0, 8.4, 86, 6.6, "#dbeafe");
  s.box(1.6, 0.9, 13, 13.4, "#ffffff");
  s.logo(2, 1.3, 12.2);
  s.field("schoolName", 15.6, 0.6, 69.4, 7.4, 8.2, { bold: true, align: "center", color: "#ffffff", uppercase: true });
  s.text("Exam Class Entry Card", 15.6, 8.6, 38, 6.2, 8.6, { bold: true, font: "serif", align: "right", color: "#0b1f3a" });
  s.field("examName", 55, 8.6, 30, 6.2, 7.6, { bold: true });
  s.qr(1.6, 19, 20.4);
  const x = 23.4;
  const row = (y: number, label: string, w: number, field: CardElement["field"], fw: number, at = x) => {
    s.text(label, at, y, w, 4.6, 7, { bold: true });
    s.field(field, at + w, y, fw, 4.6, 7);
  };
  row(16.4, "RNO:", 8.4, "studentId", 22);
  row(16.4, "Date:", 8.6, "examDateDmy", 20, 55.5);
  row(21.6, "Name:", 9.4, "studentName", 52);
  row(26.8, "M-Name:", 12, "motherName", 49);
  row(32, "A/Year:", 10.6, "academicYear", 20);
  s.field("section", 55.5, 32, 28, 4.6, 7, { bold: true, before: "Section: (", after: ")" });
  s.field("className", 23.4, 37.4, 60, 4.8, 7.4, { bold: true, short: true, before: "Grade: (", after: ")" });
  s.field("schoolMotto", 22, 42.6, 62, 6, 11, { bold: true, align: "center", color: "#7f1d1d" });
  s.box(0, 49.2, 86, 4.8, "accent");
  return s.els;
}

/** Flowing header; the details keep the left, the code the right. */
function midWave(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${BRAND}</defs><rect width="860" height="540" fill="#fff"/>
<path d="M0 0H860V118C700 205 560 70 370 128C220 172 110 190 0 142Z" fill="${A}" opacity=".28"/>
<path d="M0 0H860V92C700 176 560 48 370 104C220 150 110 166 0 118Z" fill="url(#b)"/>
<path d="M860 540H470C590 520 640 470 860 478Z" fill="url(#b)"/><path d="M860 540H560C680 505 740 440 860 450Z" fill="${A}" opacity=".25"/>`);
  s.logo(2.6, 1.8, 9.4, { color: "#ffffff" });
  s.field("schoolName", 13.4, 1.4, 70, 6, 7.4, { bold: true, color: "#ffffff" });
  s.field("schoolMotto", 13.4, 7, 34, 2.8, 4.4, { color: "#ffffff", opacity: 0.92 });
  s.text("MID TERM EXAM", 40, 15.2, 43, 5.4, 10, { bold: true, align: "right", color: "accentDark" });
  lines(s, 4, 21, 55, 5.5, 14, 6.2, [["Name", "studentName"], ["Student ID", "studentId"], ["Class", "className"], ["Section", "section"], ["Exam", "examName"]]);
  s.frame(61.4, 22, 21, 21, "accent", { radius: 1.6, borderWidth: 0.5, bg: "#ffffff" });
  s.qr(62.6, 23.2, 18.6);
  s.field("academicYear", 4, 49, 30, 3.6, 5.4, { bold: true, color: GREY });
  s.field("examDateDmy", 57, 49.6, 27, 3.2, 5.2, { bold: true, align: "right", color: "#ffffff" });
  return s.els;
}

/** Dark panel with a gold edge: the formal one, for the end of the year. */
function finalGold(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${GOLD}<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${A}"/><stop offset="1" stop-color="${D}"/></linearGradient></defs><rect width="860" height="540" fill="#fffdf7"/>
<path d="M0 0H300L232 540H0Z" fill="url(#b)"/><path d="M300 0H318L250 540H232Z" fill="url(#g)"/><path d="M332 0H337L269 540H264Z" fill="#c9982f" opacity=".6"/>
<path d="M860 540H760L860 440Z" fill="url(#g)"/><path d="M860 540H782L860 462Z" fill="url(#b)"/>`);
  s.box(7.6, 3.2, 13, 13, "#ffffff", { radius: 6.5 });
  s.logo(8.6, 4.2, 11, { radius: 5.5 });
  s.box(4.4, 20, 19, 19, "#ffffff", { radius: 1 });
  s.qr(5.2, 20.8, 17.4);
  s.field("studentId", 1.4, 40.2, 22.6, 4.4, 7, { bold: true, align: "center", color: "#f6e3a1" });
  s.field("academicYear", 1.4, 45, 21.6, 3.4, 5.2, { align: "center", color: "#ffffff" });
  s.field("schoolName", 34.4, 2.6, 49.6, 6.6, 7, { bold: true, color: "accentDark", uppercase: true });
  s.text("Final Examination", 34, 9.6, 50, 7, 13, { bold: true, font: "serif", color: "#8a6214" });
  s.rule(33.6, 17.4, 48, "#c9982f", 0.4);
  lines(s, 32.4, 19.4, 50, 5.8, 11, 6.4, [["Name", "studentName"], ["Mother", "motherName"], ["Class", "className"], ["Section", "section"], ["Date", "examDateDmy"]], INK, "#eadfbf");
  s.text("Bring this card to every paper", 30.4, 49, 42, 3.2, 4.8, { italic: true, color: GREY });
  return s.els;
}

/** A tear-off stub: the invigilator keeps the right-hand end. */
function monthlyTicket(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${BRAND}</defs><rect width="860" height="540" fill="#fff"/><rect width="620" height="112" fill="url(#b)"/><rect x="620" width="240" height="540" fill="${A}" opacity=".12"/><rect x="620" width="240" height="112" fill="${D}"/>
<path d="M620 34V506" stroke="${D}" stroke-width="4" stroke-dasharray="4 13" stroke-linecap="round"/><circle cx="620" cy="0" r="24" fill="#cbd5e1"/><circle cx="620" cy="540" r="24" fill="#cbd5e1"/>
<rect y="500" width="596" height="40" fill="${A}" opacity=".12"/>`);
  s.logo(2, 1.6, 8, { color: "#ffffff" });
  s.field("schoolName", 11.4, 1.2, 48, 5.6, 6.4, { bold: true, color: "#ffffff" });
  s.text("MONTHLY TEST CARD", 11.4, 6.8, 48, 3.4, 5.4, { bold: true, color: "#ffffff", letterSpacing: 0.12 });
  s.field("studentName", 3, 12, 57, 7.8, 8.6, { bold: true, color: "accentDark" });
  lines(s, 3, 20.4, 55, 5.6, 15, 6.8, [["Class", "className"], ["Section", "section"], ["Test", "examName"], ["Date", "examDateDmy"], ["Year", "academicYear"]]);
  s.field("footerText", 3, 50, 55, 3.6, 4.6, { color: GREY });
  s.text("ADMIT ONE", 64, 3.4, 20, 4.4, 7, { bold: true, align: "center", color: "#ffffff", letterSpacing: 0.08 });
  s.box(65, 15, 18, 18, "#ffffff", { radius: 1 });
  s.qr(65.8, 15.8, 16.4);
  s.field("studentId", 63.6, 34.6, 21, 4.6, 7.2, { bold: true, align: "center" });
  s.field("className", 63.6, 39.2, 21, 3.8, 5.8, { align: "center" });
  s.sign(65, 43, 18, "Invigilator");
  return s.els;
}

/** Ruled boxes for the invigilator to initial, one for every paper sat. */
function finalSignGrid(W: number, H: number) {
  const s = sheet(W, H, true);
  s.box(0, 0, 86, 11, "accentGradient");
  s.logo(2, 1.4, 8.2, { color: "#ffffff" });
  s.field("schoolName", 11.6, 0.8, 72, 5.4, 6.8, { bold: true, color: "#ffffff" });
  s.text("FINAL EXAM — ATTENDANCE CARD", 11.6, 6, 60, 4, 6, { bold: true, color: "#ffffff", letterSpacing: 0.06 });
  s.qr(68.4, 13, 15.2);
  lines(s, 3, 12.6, 62, 5, 14, 6.8, [["Name", "studentName"], ["ID", "studentId"], ["Class", "className"]]);
  s.text("Section", 37, 22.6, 11, 4.4, 5.8, { color: GREY });
  s.field("section", 48, 22.6, 16, 4.4, 6.8, { bold: true });
  s.text("Each paper is signed by the invigilator", 3, 28.6, 60, 3, 4.6, { italic: true, color: GREY });
  for (let i = 0; i < 10; i += 1) {
    const x = 3 + (i % 5) * 16;
    const y = 32 + Math.floor(i / 5) * 8.4;
    s.box(x, y, 16, 3, "accent", { borderWidth: 0.2, borderColor: "accentDark" });
    s.text(`Paper ${i + 1}`, x, y, 16, 3, 4.4, { bold: true, align: "center", color: "#ffffff" });
    s.frame(x, y + 3, 16, 5.4, "accentDark", { borderWidth: 0.2 });
  }
  s.field("examName", 3, 49.4, 44, 3.6, 5.2, { bold: true, color: "accentDark" });
  s.field("academicYear", 53, 49.4, 30, 3.6, 5.2, { bold: true, align: "right", color: "accentDark" });
  return s.els;
}

const star = (cx: number, cy: number, r: number, o: string) =>
  `<g transform="translate(${cx} ${cy})" fill="none" stroke="url(#g)" stroke-width="2.4" opacity="${o}"><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}"/><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" transform="rotate(45)"/><circle r="${r * 0.62}"/></g>`;

/** Arches and eight-pointed stars, for Qur'an, Islamic studies and oral tests. */
function quranArch(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${GOLD}${BRAND}</defs><rect width="860" height="540" fill="url(#b)"/>
${[0, 1, 2, 3, 4, 5, 6].map((i) => star(40 + i * 130, 30, 34, ".45") + star(40 + i * 130, 510, 34, ".45")).join("")}${[1, 2, 3].map((i) => star(24, 30 + i * 120, 34, ".45") + star(836, 30 + i * 120, 34, ".45")).join("")}
<path d="M64 500V176C64 140 104 128 150 128H300C362 128 384 82 430 44C476 82 498 128 560 128H710C756 128 796 140 796 176V500Z" fill="#fffef8" stroke="url(#g)" stroke-width="7"/>
<path d="M78 487V182C78 154 112 142 152 142H304C368 142 392 100 430 66C468 100 492 142 556 142H708C748 142 782 154 782 182V487Z" fill="none" stroke="#c9982f" stroke-width="2"/>`);
  s.logo(39, 8.6, 8);
  s.field("schoolName", 11, 17.5, 64, 5.4, 6.2, { bold: true, align: "center", color: "accentDark" });
  s.text("Qur'an & Oral Examination", 11, 22.8, 64, 5, 8.6, { bold: true, font: "serif", align: "center", color: "#8a6214" });
  lines(s, 11, 28.6, 45, 4.7, 9, 5.4, [["Name", "studentName"], ["ID", "studentId"], ["Class", "className"], ["Date", "examDateDmy"]], INK, "#e6d9b0");
  s.qr(58.4, 29.4, 16.6);
  s.field("academicYear", 58.4, 46, 16.6, 2.6, 4.6, { bold: true, align: "center", color: GREY });
  return s.els;
}

/** A ruled official form with the photograph, for board and mock exams. */
function nationalForm(W: number, H: number) {
  const s = sheet(W, H, true);
  s.frame(1.6, 1.6, 82.8, 50.8, "accentDark", { borderWidth: 0.6 });
  s.frame(2.7, 2.7, 80.6, 48.6, "accentDark", { borderWidth: 0.2 });
  s.mark(27, 15, 32, 0.06);
  s.logo(4.4, 4, 10);
  s.field("schoolName", 15.4, 3.8, 55, 6, 7, { bold: true, font: "serif", align: "center", uppercase: true });
  s.text("CANDIDATE ADMISSION CARD", 15.4, 9.8, 55, 4.2, 7.2, { bold: true, align: "center", color: "accentDark", letterSpacing: 0.06 });
  s.box(4.4, 15, 59.6, 4.6, "accentDark");
  s.field("examName", 5.2, 15, 37, 4.6, 6.2, { bold: true, color: "#ffffff" });
  s.field("academicYear", 43, 15, 20.2, 4.6, 6.2, { bold: true, align: "right", color: "#ffffff" });
  const cell = (x: number, y: number, w: number, label: string, field: CardElement["field"]) => {
    s.frame(x, y, w, 7.4, "#94a3b8", { borderWidth: 0.2 });
    s.text(label, x + 0.8, y + 0.4, w - 1.6, 2.4, 4.2, { color: GREY });
    s.field(field, x + 0.8, y + 2.7, w - 1.6, 4.2, 6.8, { bold: true });
  };
  cell(4.4, 20.4, 59.6, "Candidate's full name", "studentName");
  cell(4.4, 27.8, 30, "Roll number", "studentId");
  cell(34.4, 27.8, 29.6, "Date of birth", "dob");
  cell(4.4, 35.2, 20, "Class", "className");
  cell(24.4, 35.2, 14, "Section", "section");
  cell(38.4, 35.2, 25.6, "Exam date", "examDateDmy");
  s.photo(66, 15, 16, 19.6, { radius: 0, borderColor: "accentDark", borderWidth: 0.3 });
  s.qr(67, 35.6, 14);
  s.sign(5, 43.8, 26, "", {});
  s.sign(36, 43.8, 26, "Exam Office");
  return s.els;
}

/** Photo led, with the class written large enough to read across a hall. */
function practicalPhoto(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${BRAND}</defs><rect width="860" height="540" fill="#fff"/><path d="M0 0H860V70L560 118H0Z" fill="url(#b)"/><path d="M560 118L860 70V84L566 131Z" fill="#fbbf24"/>
<path d="M0 540V420L160 540Z" fill="url(#b)"/><path d="M0 400L186 540H170L0 412Z" fill="#fbbf24"/><g fill="${A}" opacity=".16">${[0, 1, 2, 3, 4].map((r) => [0, 1, 2, 3, 4, 5].map((c) => `<circle cx="${760 + c * 17}" cy="${156 + r * 17}" r="4"/>`).join("")).join("")}</g>`);
  s.logo(2, 1.6, 8.6, { color: "#ffffff" });
  s.field("schoolName", 12, 1.2, 52, 5.8, 6.8, { bold: true, color: "#ffffff" });
  s.text("PRACTICAL EXAM", 12, 6.8, 44, 3.8, 6, { bold: true, color: "#fde68a", letterSpacing: 0.12 });
  s.photo(4, 14, 20, 24.6, { borderColor: "accent", borderWidth: 0.7, radius: 1.6 });
  s.field("studentName", 27, 14.4, 47, 5.8, 8.6, { bold: true, color: "accentDark" });
  s.field("studentId", 27, 20.2, 40, 4.6, 7, { bold: true, color: "#b45309" });
  lines(s, 27, 26, 37, 5.2, 10, 5.8, [["Exam", "examName"], ["Date", "examDateDmy"], ["Session", "examSession"], ["Year", "academicYear"]]);
  s.box(66.4, 26, 16.8, 9, "accentGradient", { radius: 1.2 });
  s.field("className", 66.4, 26.2, 16.8, 5.2, 6.2, { bold: true, align: "center", color: "#ffffff" });
  s.field("section", 66.4, 31, 16.8, 3.6, 5.6, { bold: true, align: "center", color: "#fde68a" });
  s.qr(67.4, 36.4, 14.8);
  return s.els;
}

/** Boarding-pass style: dark, four facts across, nothing to search for. */
function midPass(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${BRAND}</defs><rect width="860" height="540" fill="#0b1220"/><rect x="24" y="112" width="812" height="404" rx="22" fill="#fff"/><path d="M24 392H836" stroke="#cbd5e1" stroke-width="3" stroke-dasharray="12 9"/><circle cx="24" cy="392" r="16" fill="#0b1220"/><circle cx="836" cy="392" r="16" fill="#0b1220"/><path d="M690 0H860V96H650Z" fill="url(#b)"/>`);
  s.logo(3, 1.4, 8, { color: "#ffffff" });
  s.field("schoolName", 12.4, 1.6, 52, 7.6, 6.8, { bold: true, color: "#ffffff" });
  s.text("EXAM PASS", 67, 2.6, 17.6, 4.8, 7, { bold: true, align: "center", color: "#ffffff" });
  s.text("STUDENT", 6, 12, 30, 2.8, 4.4, { color: GREY, letterSpacing: 0.1 });
  s.field("studentName", 6, 14.8, 55, 7.2, 8.4, { bold: true });
  const fact = (x: number, y: number, w: number, label: string, field: CardElement["field"], size = 8, c = INK) => {
    s.text(label, x, y, w, 2.8, 4.4, { color: GREY, letterSpacing: 0.1 });
    s.field(field, x, y + 2.7, w, 5, size, { bold: true, color: c });
  };
  fact(6, 22, 25, "ID NUMBER", "studentId", 8, "accent");
  fact(33, 22, 28, "EXAM", "examName", 7);
  fact(6, 30.4, 25, "DATE", "examDateDmy", 7);
  fact(33, 30.4, 28, "YEAR", "academicYear", 7);
  s.qr(63, 14.6, 19);
  fact(6, 41, 32, "CLASS", "className", 12, "accentDark");
  fact(40, 41, 14, "SECTION", "section", 12, "accentDark");
  s.sign(58, 43, 22, "Exam Office");
  return s.els;
}

// ── Student ID (54 × 86 unless said otherwise) ────────────────────────────

const under = (s: Sheet, y: number, rows: [string, CardElement["field"]][], x = 5, w = 44, labelW = 15) =>
  lines(s, x, y, w, 4.3, labelW, 5.8, rows);

function idWave(W: number, H: number) {
  const s = sheet(W, H, false);
  s.art(`<defs>${BRAND}</defs><rect width="540" height="860" fill="#fff"/><path d="M0 0H540V250C420 340 310 210 180 268C110 300 50 300 0 280Z" fill="${A}" opacity=".25"/><path d="M0 0H540V218C420 310 310 178 180 238C110 270 50 272 0 250Z" fill="url(#b)"/>
<path d="M0 860V806C130 770 250 850 380 812C450 792 500 792 540 800V860Z" fill="url(#b)"/>`);
  s.logo(22.8, 1.4, 8.4, { color: "#ffffff" });
  s.field("schoolName", 3, 11.2, 48, 5.6, 6.2, { bold: true, align: "center", color: "#ffffff" });
  s.photo(15.5, 18, 23, 23, { radius: 11.5, borderColor: "#ffffff", borderWidth: 1 });
  s.field("studentName", 2, 42, 50, 6, 8.4, { bold: true, align: "center", color: "accentDark" });
  s.box(16, 48.6, 22, 4.8, "accent", { radius: 2.4 });
  s.field("studentId", 16, 48.6, 22, 4.8, 6.8, { bold: true, align: "center", color: "#ffffff" });
  under(s, 55.4, [["Class", "className"], ["Section", "section"], ["Year", "academicYear"]], 5, 29, 10);
  s.qr(36, 55.4, 13);
  s.sign(5, 69.4, 24, "");
  s.field("schoolPhone", 3, 82, 48, 3, 5, { bold: true, align: "center", color: "#ffffff" });
  return s.els;
}

function idGoldBand(W: number, H: number) {
  const s = sheet(W, H, false);
  s.art(`<defs>${GOLD}${BRAND}</defs><rect width="540" height="860" fill="#fff"/><path d="M0 0H540V300L0 430Z" fill="url(#b)"/><path d="M0 430L540 300V318L0 448Z" fill="url(#g)"/><path d="M540 860H250L540 770Z" fill="url(#b)"/><path d="M250 860L540 770V758L212 860Z" fill="url(#g)"/>`);
  s.logo(3.4, 3, 9.6, { color: "#ffffff" });
  s.field("schoolName", 14.4, 2.6, 37, 7, 6.6, { bold: true, color: "#ffffff" });
  s.field("cardTitle", 14.4, 9.6, 37, 3.2, 5, { color: "#f6e3a1", uppercase: true, letterSpacing: 0.1 });
  s.photo(15, 16, 24, 29, { borderColor: "#e3c46a", borderWidth: 0.9, radius: 1.6 });
  s.field("studentName", 2, 46.4, 50, 6, 8.4, { bold: true, align: "center", color: "accentDark" });
  s.field("studentId", 2, 52, 50, 4.4, 7.4, { bold: true, align: "center", color: "#a87a1f" });
  under(s, 57.6, [["Class", "className"], ["Section", "section"], ["Guardian", "guardianPhone"], ["Year", "academicYear"]]);
  s.qr(4, 75.2, 9.6);
  return s.els;
}

function idArch(W: number, H: number) {
  const s = sheet(W, H, false);
  s.art(`<defs>${GOLD}${BRAND}</defs><rect width="540" height="860" fill="url(#b)"/>${[0, 1, 2, 3, 4].map((i) => star(30 + i * 120, 36, 32, ".4") + star(30 + i * 120, 824, 32, ".4")).join("")}
<path d="M34 826V250C34 150 190 142 270 44C350 142 506 150 506 250V826Z" fill="#fffef8" stroke="url(#g)" stroke-width="7"/><path d="M48 812V256C48 172 196 158 270 70C344 158 492 172 492 256V812Z" fill="none" stroke="#c9982f" stroke-width="2"/>`);
  s.logo(21.8, 10.6, 10.4);
  s.field("schoolName", 7, 21.6, 40, 6, 6.2, { bold: true, align: "center", color: "accentDark" });
  s.photo(17, 28.4, 20, 23, { borderColor: "#c9982f", borderWidth: 0.7, radius: 10 });
  s.field("studentName", 6, 52, 42, 5.8, 7.8, { bold: true, align: "center", color: "accentDark" });
  s.field("studentId", 6, 57.4, 42, 4.2, 7, { bold: true, align: "center", color: "#a87a1f" });
  lines(s, 7.4, 62.4, 26, 4.3, 8.4, 5.4, [["Class", "className"], ["Section", "section"], ["Year", "academicYear"]], INK, "#e6d9b0");
  s.qr(34.4, 63, 12);
  return s.els;
}

function idSideStripe(W: number, H: number) {
  const s = sheet(W, H, false);
  s.art(`<defs>${BRAND}</defs><rect width="540" height="860" fill="#fff"/><rect width="86" height="860" fill="url(#b)"/><rect x="86" width="12" height="860" fill="${A}" opacity=".3"/><g fill="#fff" opacity=".18"><path d="M0 700L86 614V660L0 746ZM0 790L86 704V750L0 836ZM0 610L86 524V570L0 656Z"/></g>`);
  s.logo(1, 2.4, 6.8, { color: "#ffffff" });
  s.field("schoolName", 11.6, 2.4, 40.6, 7, 6.8, { bold: true, color: "accentDark" });
  s.rule(11.6, 10.8, 12, "accent", 0.7);
  s.photo(11.6, 13, 24, 29, { radius: 2, borderWidth: 0 });
  s.qr(38.4, 13, 12.6);
  s.field("academicYear", 37, 26.4, 15.4, 3.4, 5.2, { bold: true, align: "center", color: GREY });
  s.field("studentName", 11.6, 44, 40.4, 8, 9, { bold: true });
  s.field("studentId", 11.6, 52.4, 40, 4.6, 7.6, { bold: true, color: "accent" });
  under(s, 59, [["Class", "className"], ["Section", "section"], ["Guardian", "guardianPhone"]], 11.6, 39.6);
  s.sign(27, 74.6, 24, "");
  return s.els;
}

function idCampus(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${GOLD}${BRAND}</defs><rect width="860" height="540" fill="#fff"/><rect width="860" height="128" fill="url(#b)"/><rect y="128" width="860" height="8" fill="url(#g)"/><path d="M860 540V356C800 372 760 420 740 540Z" fill="url(#b)" opacity=".14"/><rect y="500" width="860" height="40" fill="url(#b)"/>`);
  s.mark(38, 17, 30, 0.06);
  s.logo(2.6, 1.6, 9.8, { color: "#ffffff" });
  s.field("schoolName", 13.8, 1.4, 70, 6.6, 8, { bold: true, color: "#ffffff", uppercase: true });
  s.field("cardTitle", 13.8, 8, 60, 3.4, 5.4, { color: "#f6e3a1", uppercase: true, letterSpacing: 0.12 });
  s.photo(4, 16.4, 21, 25.6, { radius: 1 });
  s.field("studentId", 2, 43, 25, 4.6, 7.4, { bold: true, align: "center", color: "accentDark" });
  s.field("studentName", 29, 14.6, 54, 8.4, 9, { bold: true, color: "accentDark" });
  lines(s, 29, 23.6, 35, 5.1, 14, 6.4, [["Class", "className"], ["Section", "section"], ["Born", "dob"], ["Year", "academicYear"]]);
  s.qr(67, 24.6, 15.6);
  s.field("schoolPhone", 3, 50.4, 38, 3.2, 5, { bold: true, color: "#ffffff" });
  s.field("schoolAddress", 43, 50.4, 40, 3.2, 5, { align: "right", color: "#ffffff" });
  return s.els;
}

function idSplit(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${BRAND}</defs><rect width="860" height="540" fill="#f8fafc"/><path d="M0 0H330C300 130 380 260 330 390C310 450 316 500 330 540H0Z" fill="url(#b)"/><path d="M330 0H352C322 130 402 260 352 390C332 450 338 500 352 540H330C316 500 310 450 330 390C380 260 300 130 330 0Z" fill="${A}" opacity=".35"/>`);
  s.photo(5, 6, 22, 27, { borderColor: "#ffffff", borderWidth: 1, radius: 2 });
  s.field("studentId", 2, 35, 28, 5, 8, { bold: true, align: "center", color: "#ffffff" });
  s.field("academicYear", 2, 40.4, 28, 3.4, 5.4, { align: "center", color: "#ffffff" });
  s.logo(39.6, 3.6, 9.4);
  s.field("schoolName", 50, 3.4, 34, 9.6, 6.6, { bold: true, color: "accentDark" });
  s.field("studentName", 39.6, 17, 44, 6.4, 9, { bold: true });
  lines(s, 39.6, 25, 27, 5.2, 9, 6, [["Class", "className"], ["Section", "section"], ["Tel", "guardianPhone"]]);
  s.qr(68, 25, 15);
  s.sign(39.6, 43, 25, "");
  return s.els;
}

function clearanceStamp(W: number, H: number) {
  const s = sheet(W, H, true);
  s.art(`<defs>${BRAND}</defs><rect width="860" height="540" fill="#fff"/><rect width="860" height="112" fill="url(#b)"/><g transform="translate(700 372) rotate(-14)" fill="none" stroke="${A}" opacity=".9"><circle r="98" stroke-width="7"/><circle r="84" stroke-width="2.5"/></g><rect y="512" width="860" height="28" fill="${D}"/>`);
  s.logo(2.2, 1.4, 8.6, { color: "#ffffff" });
  s.field("schoolName", 12, 1, 72, 5.8, 7, { bold: true, color: "#ffffff" });
  s.text("CLEARANCE CARD", 12, 6.8, 60, 3.6, 6, { bold: true, color: "#ffffff", letterSpacing: 0.14 });
  s.field("studentName", 4, 13.6, 60, 6, 9, { bold: true, color: "accentDark" });
  lines(s, 4, 20.6, 50, 5.6, 14, 6.8, [["ID", "studentId"], ["Class", "className"], ["Section", "section"], ["Detail", "clearanceDetail"], ["Issued", "issueDate"]]);
  s.field("clearanceStatus", 60.4, 33.2, 19.4, 8, 8, { bold: true, align: "center", color: "accentDark", uppercase: true });
  s.qr(72, 12.6, 11.6);
  return s.els;
}

function libraryShelf(W: number, H: number) {
  const s = sheet(W, H, true);
  const books = ["#b45309", "#0f766e", "#1d4ed8", "#be123c", "#6d28d9", "#ca8a04", "#0369a1", "#15803d", "#9f1239", "#4338ca"];
  s.art(`<rect width="860" height="540" fill="#fffaf0"/><rect width="860" height="104" fill="${D}"/>${books.map((c, i) => `<rect x="${586 + i * 26}" y="${430 - (i % 3) * 16}" width="22" height="${84 + (i % 3) * 16}" fill="${c}"/><rect x="${586 + i * 26}" y="${446 - (i % 3) * 16}" width="22" height="5" fill="#fff" opacity=".6"/>`).join("")}<rect y="514" width="860" height="26" fill="${A}"/>`);
  s.logo(2.2, 1.2, 8, { color: "#ffffff" });
  s.field("schoolName", 11.6, 1, 72, 5, 6.6, { bold: true, color: "#ffffff" });
  s.text("Library Card", 11.6, 5.6, 40, 4.4, 8, { bold: true, font: "serif", color: "#fde68a" });
  s.photo(4, 13.4, 18, 22, { radius: 1 });
  s.field("studentName", 25, 13.4, 40, 6, 8.4, { bold: true, color: "accentDark" });
  lines(s, 25, 20.4, 38, 5.2, 13, 6.6, [["Member ID", "studentId"], ["Class", "className"], ["Section", "section"], ["Valid", "academicYear"]]);
  s.qr(67, 13.4, 15.6);
  s.sign(4, 42, 24, "Librarian");
  return s.els;
}

export const GALLERY: GalleryStyle[] = [
  { id: "exam-entry-crest", name: "Entry Card — Crest", cardType: "EXAM_CARD", group: "ENTRY", accent: "#1d7fc4", orientation: "LANDSCAPE", draw: entryCrest },
  { id: "exam-monthly-ticket", name: "Monthly — Ticket", cardType: "EXAM_CARD", group: "MONTHLY", accent: "#7c3aed", orientation: "LANDSCAPE", draw: monthlyTicket },
  { id: "exam-mid-wave", name: "Mid Term — Wave", cardType: "EXAM_CARD", group: "MIDTERM", accent: "#0284c7", orientation: "LANDSCAPE", draw: midWave },
  { id: "exam-mid-pass", name: "Mid Term — Pass", cardType: "EXAM_CARD", group: "MIDTERM", accent: "#ea580c", orientation: "LANDSCAPE", draw: midPass },
  { id: "exam-final-gold", name: "Final — Navy & Gold", cardType: "EXAM_CARD", group: "FINAL", accent: "#14366b", orientation: "LANDSCAPE", draw: finalGold },
  { id: "exam-final-sign", name: "Final — Paper by Paper", cardType: "EXAM_CARD", group: "FINAL", accent: "#b91c1c", orientation: "LANDSCAPE", draw: finalSignGrid },
  { id: "exam-quran-arch", name: "Qur'an & Oral — Arch", cardType: "EXAM_CARD", group: "QURAN", accent: "#0f6b4f", orientation: "LANDSCAPE", draw: quranArch },
  { id: "exam-national-form", name: "National / Mock — Official", cardType: "EXAM_CARD", group: "NATIONAL", accent: "#1e3a5f", orientation: "LANDSCAPE", draw: nationalForm },
  { id: "exam-practical-photo", name: "Practical — Photo", cardType: "EXAM_CARD", group: "PRACTICAL", accent: "#0f766e", orientation: "LANDSCAPE", draw: practicalPhoto },
  { id: "id-wave", name: "Wave", cardType: "STUDENT_ID", group: "STUDENT", accent: "#2563eb", orientation: "PORTRAIT", draw: idWave },
  { id: "id-gold-band", name: "Gold Band", cardType: "STUDENT_ID", group: "STUDENT", accent: "#14366b", orientation: "PORTRAIT", draw: idGoldBand },
  { id: "id-arch", name: "Arch", cardType: "STUDENT_ID", group: "STUDENT", accent: "#0f6b4f", orientation: "PORTRAIT", draw: idArch },
  { id: "id-side-stripe", name: "Side Stripe", cardType: "STUDENT_ID", group: "STUDENT", accent: "#be123c", orientation: "PORTRAIT", draw: idSideStripe },
  { id: "id-campus", name: "Campus", cardType: "STUDENT_ID", group: "STUDENT", accent: "#1e3a8a", orientation: "LANDSCAPE", draw: idCampus },
  { id: "id-split", name: "Split", cardType: "STUDENT_ID", group: "STUDENT", accent: "#0d9488", orientation: "LANDSCAPE", draw: idSplit },
  { id: "clearance-stamp", name: "Clearance — Stamp", cardType: "CLEARANCE_CARD", group: "CLEARANCE", accent: "#15803d", orientation: "LANDSCAPE", draw: clearanceStamp },
  { id: "library-shelf", name: "Library — Shelf", cardType: "CUSTOM_CARD", group: "LIBRARY", accent: "#92400e", orientation: "LANDSCAPE", draw: libraryShelf },
];
