"use client";

import { plainClassName } from "@ekulmis/shared";
import type { CardContext } from "./types";
import { darken } from "./templates";

/**
 * A card is a list of absolutely positioned elements on a millimetre grid.
 *
 * Everything — the header band, the photo, each label and each value — is an
 * element with its own x/y/w/h in millimetres. That is what makes the designer
 * possible (any item can be dragged, resized or deleted), and it is also why
 * alignment is now exact: nothing is positioned by flex-flow side effects, so
 * two fields line up because they genuinely share a coordinate.
 *
 * The SAME renderer draws the editor canvas, the preview and the print sheet,
 * so a card can never look different in the printer than on screen.
 */

export type ElementType =
  | "text"
  | "field"
  | "photo"
  | "logo"
  | "qr"
  | "signature"
  | "box"
  | "line"
  | "watermark"
  /** Any picture the school uploads — a letterhead banner, a crest, a seal. */
  | "image";

/** Dynamic values a `field` element can bind to (PRD §6). */
export const FIELD_KEYS = [
  "studentName", "studentId", "className", "section", "divisionName", "academicYear",
  "gender", "dob", "guardianName", "guardianPhone", "motherName", "motherOrParent",
  "schoolName", "schoolMotto", "schoolAddress", "schoolPhone", "schoolEmail",
  "schoolWebsite", "principalName", "cardTitle", "idLabel", "footerText",
  "issueDate", "examName", "examDate", "examDateDmy", "examSession", "examOffice",
  "clearanceStatus", "clearanceDetail", "customLine1", "customLine2",
] as const;

export type FieldKey = (typeof FIELD_KEYS)[number];

export const FIELD_LABELS: Record<FieldKey, string> = {
  studentName: "Student Name", studentId: "Student ID (permanent)",
  className: "Class", section: "Section", divisionName: "Division",
  academicYear: "Academic Year",
  gender: "Gender", dob: "Date of Birth",
  guardianName: "Guardian Name", guardianPhone: "Guardian Phone", motherName: "Mother Name",
  motherOrParent: "Mother (or registered parent)",
  schoolName: "School Name", schoolMotto: "School Motto",
  schoolAddress: "School Address", schoolPhone: "School Phone",
  schoolEmail: "School Email", schoolWebsite: "School Website",
  principalName: "Principal / Officer Name", cardTitle: "Card Title",
  idLabel: "ID Label", footerText: "Footer Text", issueDate: "Issue Date",
  examName: "Exam Name", examDate: "Exam Date", examDateDmy: "Exam Date (day/month/year)", examSession: "Exam Session",
  examOffice: "Exam Office", clearanceStatus: "Clearance Status",
  clearanceDetail: "Clearance Detail",
  customLine1: "Custom Line 1", customLine2: "Custom Line 2",
};

/** `accent`/`accentDark` follow the card's colour; anything else is literal. */
export type ColorToken = string;

export interface CardElement {
  id: string;
  type: ElementType;
  /** Millimetres from the card's top-left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Literal text for `text`; ignored for `field`. */
  text?: string;
  field?: FieldKey;
  /** `className` only: "8" instead of "Grade 8". */
  short?: boolean;
  /**
   * Written against a field's value on either side, so "Grade: (8)" is one
   * item that moves together. Kept when the value is empty: "Grade: ( )" is
   * then filled in by hand.
   */
  before?: string;
  after?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  align?: "left" | "center" | "right";
  valign?: "top" | "middle" | "bottom";
  color?: ColorToken;
  bg?: ColorToken;
  borderColor?: ColorToken;
  borderWidth?: number;
  radius?: number;
  uppercase?: boolean;
  letterSpacing?: number;
  mono?: boolean;
  opacity?: number;
  /**
   * Watermark image as a data URL. When empty the school's own logo is used,
   * so a school that has uploaded a logo gets a watermark with no extra work.
   */
  src?: string;
  /**
   * How an uploaded picture fills its box: "contain" shows all of it,
   * "cover" fills the box and trims the edges, "fill" stretches to the box.
   */
  fit?: "contain" | "cover" | "fill";
  /**
   * Student photo only: which part of the picture stays in view when it is
   * trimmed or zoomed, as a percentage across (posX) and down (posY). 50/50
   * is the middle; a lower posY keeps the top of the head in the box.
   */
  posX?: number;
  posY?: number;
  /** Student photo only: 1 shows the picture as fitted, up to 4× closer. */
  zoom?: number;
  /**
   * Width ÷ height of the uploaded picture. While set, resizing keeps that
   * shape, so a banner can be made bigger or smaller without squashing it.
   */
  ratio?: number;
  /**
   * Typeface: "serif", "script" (handwriting, for names on a certificate),
   * "display" (engraved capitals) or "sans". Absent = the card's default.
   */
  font?: "sans" | "serif" | "script" | "display";
  /** Locked elements are skipped by the designer's hit-testing. */
  locked?: boolean;
}

export interface CardDesign {
  /** Card footprint the coordinates are expressed in. */
  width: number;
  height: number;
  accent: string;
  elements: CardElement[];
  /** The line around the card. Absent on designs saved before it could be set. */
  border?: CardBorder;
}

/** The line around the card's edge, chosen by the school. */
export interface CardBorder {
  show: boolean;
  color: ColorToken;
  /** Thickness in millimetres. */
  width: number;
  /** Corner radius in millimetres; 0 is a square corner. */
  radius: number;
}

export const MAX_BORDER_WIDTH = 4;

/**
 * Solid and thick enough to come out of an office printer. The border used to
 * be a 0.3mm line at 18% opacity, which showed on screen and vanished on paper.
 */
export const DEFAULT_BORDER: CardBorder = {
  show: true,
  color: "accentDark",
  width: 0.7,
  radius: 1.6,
};

// ── Value resolution ──────────────────────────────────────────────────────

function fieldValue(c: CardContext, key: FieldKey): string {
  const v = (c as unknown as Record<string, unknown>)[key];
  return v === undefined || v === null ? "" : String(v);
}

/** "Grade 8" → "8", "Grade KG" → "KG": the class without the word before it. */
export function shortClassName(name: string, division = ""): string {
  const plain = plainClassName(name.trim(), division);
  return plain.replace(/^\S+\s+(?=\S)/, "");
}

/** What a field element prints: its value, in the look the school chose. */
export function fieldText(el: CardElement, c: CardContext): string {
  const key = el.field ?? "studentName";
  let value = fieldValue(c, key);
  if (el.short && key === "className") value = shortClassName(value, c.divisionName);
  if (!value && (el.before || el.after)) value = "\u00a0\u00a0\u00a0";
  return `${el.before ?? ""}${value}${el.after ?? ""}`;
}

function color(token: ColorToken | undefined, accent: string, fallback: string): string {
  if (!token) return fallback;
  if (token === "accent") return accent;
  if (token === "accentDark") return darken(accent);
  if (token === "accentGradient") return `linear-gradient(135deg, ${accent}, ${darken(accent)})`;
  return token;
}

function clampPct(v: number | undefined): number {
  return v === undefined || !Number.isFinite(v) ? 50 : Math.min(100, Math.max(0, v));
}

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Rendering ─────────────────────────────────────────────────────────────

function boxStyle(el: CardElement, accent: string): string {
  const parts = [
    "position:absolute",
    `left:${el.x}mm`,
    `top:${el.y}mm`,
    `width:${el.w}mm`,
    `height:${el.h}mm`,
  ];
  if (el.bg) {
    const bg = color(el.bg, accent, "transparent");
    parts.push(bg.startsWith("linear-gradient") ? `background:${bg}` : `background-color:${bg}`);
  }
  if (el.borderWidth) {
    parts.push(`border:${el.borderWidth}mm solid ${color(el.borderColor, accent, "#e2e8f0")}`);
  }
  if (el.radius) parts.push(`border-radius:${el.radius}mm`);
  if (el.opacity !== undefined) parts.push(`opacity:${el.opacity}`);
  return parts.join(";");
}

/** The typefaces an element can use; loaded by FONT_LINK where it prints. */
export const FONT_STACK: Record<NonNullable<CardElement["font"]>, string> = {
  sans: "'Inter',Arial,sans-serif",
  serif: "'Playfair Display',Georgia,serif",
  script: "'Great Vibes','Brush Script MT',cursive",
  display: "'Cinzel',Georgia,serif",
};

/** The stylesheet link that makes FONT_STACK's faces available. */
export const FONT_LINK =
  "https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Great+Vibes&family=Playfair+Display:ital,wght@0,600;1,500&family=Inter:wght@400;600;700&display=swap";

function textStyle(el: CardElement, accent: string): string {
  const parts = [
    `font-size:${el.fontSize ?? 5}pt`,
    `color:${color(el.color, accent, "#0f172a")}`,
    `text-align:${el.align ?? "left"}`,
    "line-height:1.15",
    "overflow:hidden",
    "display:flex",
    `justify-content:${el.align === "center" ? "center" : el.align === "right" ? "flex-end" : "flex-start"}`,
    `align-items:${el.valign === "top" ? "flex-start" : el.valign === "bottom" ? "flex-end" : "center"}`,
  ];
  if (el.bold) parts.push("font-weight:700");
  if (el.italic) parts.push("font-style:italic");
  if (el.uppercase) parts.push("text-transform:uppercase");
  if (el.letterSpacing) parts.push(`letter-spacing:${el.letterSpacing}em`);
  if (el.mono) parts.push('font-family:"Courier New",monospace');
  else if (el.font) parts.push(`font-family:${FONT_STACK[el.font]}`);
  return parts.join(";");
}

/** A gallery drawing names the card's colour instead of fixing it, so changing
 *  the accent recolours the picture too. Anything uploaded passes untouched. */
function tint(src: string, accent: string): string {
  if (!src.startsWith("data:image/svg+xml,")) return src;
  return src
    .replaceAll("ACCENTHEX", encodeURIComponent(accent))
    .replaceAll("DARKHEX", encodeURIComponent(darken(accent)));
}

function renderOne(el: CardElement, c: CardContext, accent: string): string {
  const base = boxStyle(el, accent);

  switch (el.type) {
    case "box":
      return `<div style="${base}"></div>`;

    case "line":
      return `<div style="${base};background-color:${color(el.borderColor, accent, "#94a3b8")}"></div>`;

    case "photo": {
      if (c.photoDataUrl) {
        // The box clips; the picture inside can be shown whole, trimmed or
        // zoomed, and slid so the face stays in view — a school's photos are
        // rarely cropped to the card's shape.
        const fit = el.fit ?? "cover";
        const px = clampPct(el.posX);
        const py = clampPct(el.posY);
        const z = Math.min(4, Math.max(1, el.zoom ?? 1));
        const zoom = z !== 1 ? `;transform:scale(${z});transform-origin:${px}% ${py}%` : "";
        return `<div style="${base};overflow:hidden;background-color:#ffffff"><img src="${c.photoDataUrl}" alt="" style="display:block;width:100%;height:100%;object-fit:${fit};object-position:${px}% ${py}%${zoom}"/></div>`;
      }
      return `<div style="${base};border:0.4mm dashed #cbd5e1;background-color:#f8fafc;color:#94a3b8;display:flex;align-items:center;justify-content:center;font-size:4.2pt;text-align:center;line-height:1.15">NO<br/>PHOTO</div>`;
    }

    case "image":
      return el.src
        ? `<img src="${tint(el.src, accent)}" alt="" style="${base};object-fit:${el.fit ?? "contain"}"/>`
        : `<div style="${base};border:0.3mm dashed #cbd5e1;background-color:#f8fafc;color:#94a3b8;display:flex;align-items:center;justify-content:center;font-size:4pt;text-align:center">Upload an image</div>`;

    case "logo":
      // The school's logo unless this card was given a picture of its own.
      return el.src || c.logoDataUrl
        ? `<img src="${el.src || c.logoDataUrl}" alt="" style="${base};object-fit:${el.fit ?? "contain"}"/>`
        : `<div style="${base};display:flex;align-items:center;justify-content:center;font-size:5pt;font-weight:700;color:${color(el.color, accent, "#fff")}">${esc(
            c.schoolName.slice(0, 2).toUpperCase(),
          )}</div>`;

    case "watermark": {
      // Sits behind the content and must never intercept a click in the
      // designer or darken the text it sits under.
      const src = el.src || c.logoDataUrl;
      if (!src) return "";
      return `<img src="${src}" alt="" style="${base};object-fit:contain;pointer-events:none"/>`;
    }

    case "qr":
      return c.qrDataUrl
        ? `<img src="${c.qrDataUrl}" alt="" style="${base}"/>`
        : `<div style="${base};border:0.3mm dashed #cbd5e1"></div>`;

    case "signature": {
      // A rule with the officer's name beneath it — the name is editable text,
      // falling back to whoever is configured as principal.
      const name = el.text?.trim() || c.principalName || "Authorised Signature";
      return `<div style="${base};display:flex;flex-direction:column;justify-content:flex-end">
        <div style="border-top:0.3mm solid ${color(el.borderColor, accent, "#94a3b8")};width:100%"></div>
        <div style="${textStyle({ ...el, align: el.align ?? "center" }, accent)};height:auto;margin-top:.4mm;position:static">${esc(name)}</div>
      </div>`;
    }

    case "field":
      return `<div style="${base};${textStyle(el, accent)}${
        el.before || el.after ? ";white-space:pre-wrap" : ""
      }">${esc(fieldText(el, c))}</div>`;

    case "text":
    default:
      return `<div style="${base};${textStyle(el, accent)}">${esc(el.text ?? "")}</div>`;
  }
}

/** The inner HTML of one card, drawn from its design. */
export function renderDesign(design: CardDesign, c: CardContext): string {
  const accent = c.accent || design.accent;
  return design.elements.map((el) => renderOne(el, c, accent)).join("");
}

/**
 * The card's border, laid over the finished card. Drawn last and inside the
 * edge so a coloured header cannot cover it and the card keeps its exact size.
 */
export function borderHtml(design: CardDesign, cardAccent: string): string {
  const b = design.border ?? DEFAULT_BORDER;
  if (!b.show || b.width <= 0) return "";
  const line = color(b.color, cardAccent || design.accent, "#0f172a");
  return `<div class="idc-border" style="position:absolute;left:0;top:0;right:0;bottom:0;box-sizing:border-box;border:${b.width}mm solid ${line};border-radius:${b.radius}mm;pointer-events:none"></div>`;
}

// ── Helpers used by the designer ──────────────────────────────────────────

let seq = 0;
export function newElementId(prefix = "el"): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function elementLabel(el: CardElement): string {
  if (el.type === "field") return FIELD_LABELS[el.field ?? "studentName"];
  if (el.type === "text") return el.text?.slice(0, 24) || "Text";
  if (el.type === "signature") return "Signature";
  if (el.type === "watermark") return el.src ? "Watermark (image)" : "Watermark (logo)";
  if (el.type === "image") return "Image / Banner";
  if (el.type === "logo") return el.src ? "Logo (uploaded)" : "Logo (school)";
  return el.type.charAt(0).toUpperCase() + el.type.slice(1);
}

/** Keep an element inside the card after a drag or resize. */
export function clampElement(el: CardElement, design: CardDesign): CardElement {
  const w = Math.max(2, Math.min(el.w, design.width));
  const h = Math.max(2, Math.min(el.h, design.height));
  return {
    ...el,
    w,
    h,
    x: Math.max(0, Math.min(el.x, design.width - w)),
    y: Math.max(0, Math.min(el.y, design.height - h)),
  };
}
