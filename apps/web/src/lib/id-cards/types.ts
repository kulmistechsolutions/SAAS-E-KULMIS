"use client";

/**
 * ID Generator & Card Printing — shared types.
 *
 * The one rule that governs this whole module: the Student ID is READ here and
 * never written. `CardContext.studentId` is always `Student.code`, the
 * permanent identifier already stored on the student record. Templates may
 * relabel it ("STUDENT ID" → "ID NO"), but nothing in this module can change
 * the value itself — see `buildCardContext`, which is the only place it is set.
 */

export type CardType = "STUDENT_ID" | "EXAM_CARD" | "CLEARANCE_CARD" | "CUSTOM_CARD";

export const DEFAULT_TITLES: Record<CardType, string> = {
  STUDENT_ID: "Student ID Card",
  EXAM_CARD: "Examination Card",
  CLEARANCE_CARD: "Clearance Card",
  CUSTOM_CARD: "Access Card",
};

export type CardOrientation = "PORTRAIT" | "LANDSCAPE";

export const CARD_TYPES: { id: CardType; label: string; description: string }[] = [
  { id: "STUDENT_ID", label: "Student ID", description: "General student identification card." },
  { id: "EXAM_CARD", label: "Exam Card", description: "Examination entry card with exam details." },
  { id: "CLEARANCE_CARD", label: "Clearance Card", description: "Clearance status for fees, library and property." },
  { id: "CUSTOM_CARD", label: "Custom Card", description: "Library, transport, hostel, event or access card." },
];

/**
 * Everything a template may print. Values are resolved once per student by
 * `buildCardContext` so a template is a pure function of its context — that is
 * what makes the same card render identically in the preview, the print sheet
 * and the PDF.
 */
export interface CardContext {
  // ── Student (read-only, straight from the student record) ──
  /** Student.code — the PERMANENT student ID. Never generated or edited here. */
  studentId: string;
  studentName: string;
  className: string;
  section: string;
  /** The part of the school ("waax") the class is in; empty when it has none. */
  divisionName: string;
  academicYear: string;
  gender: string;
  dob: string;
  photoDataUrl: string | null;
  guardianName: string;
  guardianPhone: string;
  motherName: string;
  /** The mother, or the parent on record when no mother was entered. */
  motherOrParent: string;

  // ── School branding (from Settings, applied automatically) ──
  schoolName: string;
  schoolMotto: string;
  schoolAddress: string;
  schoolPhone: string;
  schoolEmail: string;
  schoolWebsite: string;
  logoDataUrl: string | null;
  principalName: string;

  // ── Card presentation (admin-editable labels, never values) ──
  accent: string;
  cardTitle: string;
  idLabel: string;
  footerText: string;
  issueDate: string;
  qrDataUrl: string | null;

  // ── Card-type specific ──
  examName: string;
  examDate: string;
  /** The same date written day/month/year. */
  examDateDmy: string;
  examSession: string;
  examOffice: string;
  clearanceStatus: string;
  /** Why the student is not cleared, e.g. "Fees 1200 · 2 books out". */
  clearanceDetail: string;
  customLine1: string;
  customLine2: string;
}

export interface CardTemplate {
  id: string;
  name: string;
  cardType: CardType;
  /** Template has a dedicated photo frame; without a photo it prints a placeholder. */
  usesPhoto: boolean;
  /** Default accent colour; overridden by the school's brand colour when set. */
  accent: string;
  /**
   * Renders the INNER html of one card, in the orientation asked for. Every
   * template supports both, so a school is never forced into one shape by its
   * choice of design. The fixed-size wrapper is added by the layout engine.
   */
  render: (c: CardContext, orientation: CardOrientation) => string;
}

/** Physical card sizes, in millimetres. */
export interface CardSize {
  id: string;
  label: string;
  /** Width/height of the card in its LANDSCAPE form; portrait swaps them. */
  width: number;
  height: number;
}

export const CARD_SIZES: CardSize[] = [
  { id: "STANDARD", label: "Standard ID (86 × 54 mm)", width: 86, height: 54 },
  { id: "CREDIT", label: "Credit Card (85.6 × 53.98 mm)", width: 85.6, height: 53.98 },
  { id: "LARGE", label: "Large (95 × 60 mm)", width: 95, height: 60 },
];

/** How a sheet of cards is laid out on paper. */
export interface PrintLayoutSettings {
  cardsPerPage: number;
  orientation: CardOrientation;
  sizeId: string;
  /** Custom size, used when sizeId === "CUSTOM". */
  customWidth: number;
  customHeight: number;
  /** Millimetres of blank space between cards, so they can be physically cut apart. */
  gap: number;
  /** Page margin in millimetres. */
  margin: number;
  showCutLines: boolean;
}

export const DEFAULT_LAYOUT: PrintLayoutSettings = {
  cardsPerPage: 8,
  orientation: "PORTRAIT",
  sizeId: "STANDARD",
  customWidth: 86,
  customHeight: 54,
  gap: 6,
  margin: 10,
  showCutLines: true,
};

/** Admin-editable label overrides. The ID VALUE is deliberately absent. */
export interface CardLabels {
  cardTitle: string;
  idLabel: string;
  footerText: string;
}

export interface ExamCardMeta {
  examName: string;
  examDate: string;
  examSession: string;
  examOffice: string;
}

export interface ClearanceMeta {
  status: string;
}

export interface CustomMeta {
  line1: string;
  line2: string;
}
