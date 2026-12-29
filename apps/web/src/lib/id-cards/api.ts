"use client";

import { api } from "@/lib/api";
import { withDivision } from "@/lib/academics/store";
import type { CardBorder, CardDesign, CardElement } from "./elements";
import type { CardLabels, CardType, CustomMeta, ExamCardMeta, PrintLayoutSettings } from "./types";

/**
 * Saved card layouts live on the server so every admin in a school sees the
 * same design. They used to sit in localStorage, which meant a layout drawn on
 * the office PC did not exist on anyone else's machine.
 */

export interface StoredCardDesign {
  designKey: string;
  styleId: string;
  orientation: string;
  accent: string;
  width: number;
  height: number;
  elements: CardElement[];
  border?: CardBorder | null;
  updatedAt: string;
}

export async function apiListCardDesigns(): Promise<StoredCardDesign[]> {
  return api<StoredCardDesign[]>("/card-designs");
}

export async function apiSaveCardDesign(
  designKey: string,
  styleId: string,
  orientation: string,
  design: CardDesign,
): Promise<{ designKey: string }> {
  return api<{ designKey: string }>("/card-designs", {
    method: "POST",
    body: {
      designKey,
      styleId,
      orientation,
      accent: design.accent,
      width: design.width,
      height: design.height,
      elements: design.elements,
      border: design.border,
    },
  });
}

export async function apiDeleteCardDesign(designKey: string): Promise<{ removed: number }> {
  return api<{ removed: number }>(`/card-designs/${encodeURIComponent(designKey)}`, {
    method: "DELETE",
  });
}

/**
 * A division's own version of a design. It sits beside the school's under the
 * same key, so a division that has none prints with the school's.
 */
export function divisionDesignKey(key: string, divisionId: string | null): string {
  return divisionId ? `${key}|d:${divisionId}` : key;
}

/** Server rows → the shape the page keeps in state. */
export function toDesignMap(rows: StoredCardDesign[]): Record<string, CardDesign> {
  const out: Record<string, CardDesign> = {};
  for (const r of rows) {
    if (!r.width || !r.height || !Array.isArray(r.elements)) continue;
    out[r.designKey] = {
      width: r.width,
      height: r.height,
      accent: r.accent,
      elements: r.elements,
      border: r.border ?? undefined,
    };
  }
  return out;
}

// ── Generation history & reprints (PRD §24-27) ────────────────────────────

export interface CardIssueRow {
  id: string;
  studentId: string;
  studentCode: string;
  studentName: string;
  cardType: string;
  styleId: string;
  orientation: string;
  academicYear: string | null;
  className: string | null;
  section: string | null;
  batchId: string;
  status: string;
  isReprint: boolean;
  reprintReason: string | null;
  voidReason: string | null;
  createdAt: string;
  issueCount?: number;
}

/** Everything that decides how a generated set looks, kept with the set. */
export interface CardBatchSettings {
  design: CardDesign;
  layout: PrintLayoutSettings;
  accent: string;
  labels: CardLabels;
  issueDate: string;
  exam: ExamCardMeta;
  custom: CustomMeta;
  clearanceStatus: string;
  clearance?: Record<string, { status: string; detail: string }>;
}

/** One class within one generated set. */
export interface CardBatchRow {
  batchId: string;
  className: string | null;
  cardType: string;
  academicYear: string | null;
  cards: number;
  createdAt: string;
  /** False when the set predates kept settings and opens with today's design. */
  exact: boolean;
}

export interface CardBatchDetail {
  batchId: string;
  cardType: string;
  styleId: string;
  orientation: string;
  createdAt: string;
  settings: CardBatchSettings | null;
  students: {
    studentId: string;
    className: string | null;
    section: string | null;
    academicYear: string | null;
  }[];
}

export async function apiListCardBatches(className?: string): Promise<CardBatchRow[]> {
  const q = withDivision(new URLSearchParams(className ? { className } : {}));
  return api<CardBatchRow[]>(`/card-issues/batches?${q}`);
}

export async function apiCardBatch(batchId: string): Promise<CardBatchDetail> {
  return api<CardBatchDetail>(`/card-issues/batches/${encodeURIComponent(batchId)}`);
}

export interface RecordIssuesInput {
  settings?: CardBatchSettings;
  cardType: string;
  styleId: string;
  orientation: string;
  academicYear?: string;
  isReprint?: boolean;
  reprintOfId?: string;
  reprintReason?: string;
  students: {
    studentId: string;
    studentCode: string;
    studentName: string;
    className?: string;
    section?: string;
  }[];
}

export async function apiRecordCardIssues(
  body: RecordIssuesInput,
): Promise<{ batchId: string; recorded: number }> {
  return api<{ batchId: string; recorded: number }>("/card-issues", {
    method: "POST",
    body,
  });
}

export async function apiMarkBatchPrinted(
  batchId: string,
  settings?: CardBatchSettings,
): Promise<{ updated: number }> {
  return api<{ updated: number }>(`/card-issues/${encodeURIComponent(batchId)}/printed`, {
    method: "POST",
    body: { settings },
  });
}

export async function apiListCardIssues(params?: {
  search?: string;
  cardType?: string;
  status?: string;
  limit?: number;
}): Promise<CardIssueRow[]> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set("search", params.search);
  if (params?.cardType) qs.set("cardType", params.cardType);
  if (params?.status) qs.set("status", params.status);
  if (params?.limit) qs.set("limit", String(params.limit));
  const q = withDivision(qs).toString();
  return api<CardIssueRow[]>(`/card-issues${q ? `?${q}` : ""}`);
}

export async function apiCardIssueSummary(): Promise<Record<string, number>> {
  return api<Record<string, number>>(`/card-issues/summary?${withDivision(new URLSearchParams())}`);
}

export interface ClearanceRow {
  studentId: string;
  feesOwed: number;
  booksOut: number;
  status: string;
  detail: string;
}

/** Real clearance status for a batch of students (PRD §23). */
export async function apiClearanceFor(studentIds: string[]): Promise<ClearanceRow[]> {
  if (studentIds.length === 0) return [];
  return api<ClearanceRow[]>("/card-issues/clearance", {
    method: "POST",
    body: { studentIds },
  });
}

export interface CardReportStudent {
  code: string;
  name: string;
  className: string;
  section: string;
}

export interface CardReport {
  counts: Record<string, number>;
  withoutPhotos: CardReportStudent[];
  withoutCards: CardReportStudent[];
}

/** ID card reports (PRD §29). */
export async function apiCardReport(): Promise<CardReport> {
  return api<CardReport>(`/card-issues/report?${withDivision(new URLSearchParams())}`);
}

/** Void a record (issued in error). The row is kept and marked CANCELLED. */
export async function apiVoidCardIssue(
  id: string,
  reason: string,
): Promise<{ updated: number }> {
  return api<{ updated: number }>(`/card-issues/${encodeURIComponent(id)}/void`, {
    method: "POST",
    body: { reason },
  });
}

// ── Designs kept by name ──────────────────────────────────────────────────

/** The whole card: everything but the date and the exam of one print run. */
export interface SavedDesignSettings {
  design: CardDesign;
  layout: PrintLayoutSettings;
  accent: string;
  labels: CardLabels;
  custom: CustomMeta;
  examOffice: string;
}

export interface SavedDesign {
  id: string;
  name: string;
  cardType: CardType;
  styleId: string;
  settings: SavedDesignSettings;
  /** The divisions it opens in by itself; empty means all of them. */
  divisionIds: string[];
  locked: boolean;
  updatedAt: string;
}

export const apiSavedDesigns = () => api<SavedDesign[]>("/saved-card-designs");

export const apiCreateSavedDesign = (
  body: Pick<SavedDesign, "name" | "cardType" | "styleId" | "settings" | "divisionIds">,
) => api<SavedDesign>("/saved-card-designs", { method: "POST", body });

export const apiUpdateSavedDesign = (
  id: string,
  body: Partial<Pick<SavedDesign, "name" | "settings" | "divisionIds">>,
) => api<SavedDesign>(`/saved-card-designs/${id}`, { method: "PATCH", body });

export const apiLockSavedDesign = (id: string, locked: boolean) =>
  api<SavedDesign>(`/saved-card-designs/${id}/lock`, { method: locked ? "PUT" : "DELETE" });

export const apiDeleteSavedDesign = (id: string) =>
  api<{ removed: number }>(`/saved-card-designs/${id}`, { method: "DELETE" });

/**
 * The design a division opens with: its own before one for all of them, and
 * the one changed last where there are several.
 */
export function designForDivision(
  designs: SavedDesign[],
  cardType: CardType,
  divisionId: string | null,
): SavedDesign | undefined {
  const newest = designs
    .filter((d) => d.cardType === cardType)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    newest.find((d) => !!divisionId && d.divisionIds.includes(divisionId)) ??
    newest.find((d) => d.divisionIds.length === 0)
  );
}
