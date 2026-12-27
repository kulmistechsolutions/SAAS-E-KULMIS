"use client";

import { api } from "@/lib/api";
import { withDivision } from "@/lib/academics/store";
import type { ExportSpec } from "@/lib/export/table-export";
import {
  LETTERHEAD_CSS,
  accentColour,
  documentFooterHtml,
  letterheadHtml,
  signatureHtml,
  stampHtml,
  watermarkHtml,
} from "@/lib/print/letterhead";
import { designFor } from "@/lib/print/design-store";
import { escapeHtml } from "@/lib/print/header";
import { paperCss } from "@/lib/print/paper";
import { schoolBranding } from "@/lib/settings/store";
import { studentStatusLabel } from "./format";
import type { StudentAttendanceStatus } from "./types";

export interface AttendanceTotals {
  present: number;
  late: number;
  absent: number;
  excused: number;
  total: number;
  /** Null when nothing was marked: "no record" is not 0%. */
  rate: number | null;
}

export interface AttendanceStudent {
  id: string;
  code: string;
  name: string;
  className: string | null;
  section: string | null;
  parent: string | null;
  parentPhone: string | null;
}

export type AttendanceStudentRow = AttendanceStudent & AttendanceTotals;

export interface HistoryDay {
  id: string;
  date: string;
  status: StudentAttendanceStatus;
  /** Why the student was excused. */
  note: string | null;
  shift: string | null;
  className: string | null;
}

export interface StudentSheet {
  student: AttendanceStudent;
  totals: AttendanceTotals;
  rows: HistoryDay[];
}

export interface HistoryQuery {
  dateFrom?: string;
  dateTo?: string;
  shiftId?: string;
  status?: string;
}

/** What a sheet calls itself; a special group's differs from the class register's. */
export interface SheetLabels {
  title: string;
  /** The column naming where a mark was taken. */
  place: string;
  /** The column naming which roll call of the day it was. */
  time: string;
  signature: string;
}

export const CLASS_LABELS: SheetLabels = {
  title: "Student Attendance History",
  place: "Class",
  time: "Shift",
  signature: "Class Teacher",
};

function query(values: object): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v) p.set(k, String(v));
  return p;
}

export function apiAttendanceStudents(
  filters: HistoryQuery & { academicYear?: string; className?: string; section?: string },
): Promise<{ students: AttendanceStudentRow[] }> {
  return api(`/reports/attendance-students?${withDivision(query(filters))}`);
}

export function apiStudentSheet(studentId: string, filters: HistoryQuery): Promise<StudentSheet> {
  return api(`/students/${encodeURIComponent(studentId)}/attendance-sheet?${query(filters)}`);
}

export function apiSaveAttendanceNote(
  recordId: string,
  note: string | null,
): Promise<{ id: string; note: string | null }> {
  return api(`/student-attendance/${encodeURIComponent(recordId)}/note`, { method: "PATCH", body: { note } });
}

const SHEETS_AT_ONCE = 40;

/** Whole classes, fetched a few students at a time and kept in list order. */
export async function apiStudentSheets(
  studentIds: string[],
  filters: HistoryQuery,
): Promise<StudentSheet[]> {
  const found = new Map<string, StudentSheet>();
  for (let i = 0; i < studentIds.length; i += SHEETS_AT_ONCE) {
    const ids = studentIds.slice(i, i + SHEETS_AT_ONCE).join(",");
    const part = await api<StudentSheet[]>(
      `/reports/attendance-students/sheets?${query({ ...filters, studentIds: ids })}`,
    );
    for (const s of part) found.set(s.student.id, s);
  }
  return studentIds.flatMap((id) => found.get(id) ?? []);
}

export function rateText(rate: number | null): string {
  return rate === null ? "—" : `${rate}%`;
}

/** Paper stays in English; on screen, the reader's language with 0-9 digits. */
const localeOf = (lang?: string) => (lang && lang !== "en" ? [`${lang}-u-nu-latn`, "en-GB"] : "en-GB");

/** "Mon, 03 Nov 2026" — read in UTC, because a school day has no hour. */
export function dayLabel(iso: string, lang?: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(localeOf(lang), {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function monthLabelOf(month: string, lang?: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(localeOf(lang), {
    month: lang ? "long" : "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export const STATUS_LETTER: Record<StudentAttendanceStatus, string> = {
  PRESENT: "P",
  ABSENT: "A",
  LATE: "L",
  EXCUSED: "E",
};

export interface MonthLine {
  month: string;
  shift: string | null;
  /** Day of the month → the mark taken that day. */
  days: Map<number, StudentAttendanceStatus>;
}

/** The history as a register: a line per month (and shift), a box per day. */
export function monthLines(rows: HistoryDay[]): MonthLine[] {
  const lines = new Map<string, MonthLine>();
  for (const r of rows) {
    const month = r.date.slice(0, 7);
    const key = `${month}|${r.shift ?? ""}`;
    let line = lines.get(key);
    if (!line) lines.set(key, (line = { month, shift: r.shift, days: new Map() }));
    line.days.set(Number(r.date.slice(8, 10)), r.status);
  }
  return [...lines.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export function historyFileName(s: AttendanceStudent): string {
  return `attendance ${s.code} ${s.name}`;
}

/** One student's days as a table, for Excel, Word, PDF and CSV. */
export function studentSheetSpec(
  sheet: StudentSheet,
  period: string,
  labels: SheetLabels = CLASS_LABELS,
): ExportSpec {
  const { student: s, totals: t } = sheet;
  return {
    title: labels.title,
    fileName: historyFileName(s),
    subtitle: [
      `${s.name} · ID ${s.code}`,
      [`Class: ${s.className ?? "—"}`, s.section ? `Section: ${s.section}` : "", `Period: ${period}`]
        .filter(Boolean)
        .join(" · "),
      `Days marked ${t.total} · Present ${t.present} · Late ${t.late} · Absent ${t.absent} · Excused ${t.excused} · Attendance ${rateText(t.rate)}`,
    ],
    columns: [
      { key: "date", label: "Date" },
      { key: "className", label: labels.place },
      ...(sheet.rows.some((r) => r.shift) ? [{ key: "shift", label: labels.time }] : []),
      { key: "status", label: "Status" },
      ...(sheet.rows.some((r) => r.note) ? [{ key: "note", label: "Note" }] : []),
    ],
    rows: sheet.rows.map((r) => ({
      date: dayLabel(r.date),
      className: r.className ?? "—",
      shift: r.shift ?? "—",
      status: studentStatusLabel(r.status),
      note: r.note ?? "",
    })),
    signatures: [labels.signature, "Principal"],
  };
}

const esc = (v: unknown) => escapeHtml(String(v ?? "—"));

const SHEET_CSS = `
  .sheet{position:relative}
  /* One mark per student: a fixed one would print them all on every page. */
  .sheet .doc-watermark{position:absolute}
  .sheet + .sheet{break-before:page;page-break-before:always}
  table.who{width:100%;border-collapse:collapse;margin-top:12px;border:1px solid #475569}
  table.who td{padding:5px 10px;font-size:11.5px;border:1px solid #94a3b8}
  table.who td.k{color:#475569;width:16%;background:#f8fafc}
  table.who td.v{font-weight:600;width:34%}
  .stats{display:flex;gap:8px;margin-top:10px}
  .stat{flex:1;border:1px solid #475569;border-radius:8px;padding:6px 10px}
  .stat-l{font-size:9px;color:#64748b;text-transform:uppercase;letter-spacing:.05em}
  .stat-v{font-size:16px;font-weight:800;margin-top:1px;font-variant-numeric:tabular-nums}
  h3{font-size:11px;text-transform:uppercase;letter-spacing:.05em;margin:14px 0 5px;color:#334155}
  table.grid{width:100%;border-collapse:collapse;table-layout:fixed}
  table.grid th,table.grid td{border:1px solid #94a3b8;text-align:center;font-size:8.5px;padding:3px 0}
  table.grid th{background:#f1f5f9;color:#475569;font-weight:700}
  table.grid .m{width:86px;text-align:start;padding-inline-start:5px;font-weight:700;overflow:hidden}
  table.grid .m small{display:block;font-weight:500;color:#64748b;font-size:7.5px}
  table.grid td{font-weight:700}
  .P{background:#dcfce7;color:#166534}.A{background:#fecaca;color:#991b1b}
  .L{background:#fef3c7;color:#92400e}.E{background:#dbeafe;color:#1e40af}
  .key{margin-top:5px;font-size:9.5px;color:#475569}
  .key b{display:inline-block;width:15px;text-align:center;margin:0 3px 0 10px;border-radius:3px}
  table.list{width:100%;border-collapse:collapse}
  table.list th{background:#f1f5f9;color:#475569;font-size:9.5px;text-align:start;padding:5px 8px;border:1px solid #94a3b8}
  table.list td{font-size:11px;padding:4px 8px;border:1px solid #94a3b8}
  .none{padding:14px;border:1px solid #94a3b8;font-size:11.5px;color:#475569;text-align:center}
  thead{display:table-header-group}
  tr{break-inside:avoid;page-break-inside:avoid}
  .foot-band{margin-top:24px;display:flex;align-items:flex-end;justify-content:space-between;gap:16px;break-inside:avoid}
`;

function sheetHtml(sheet: StudentSheet, period: string, labels: SheetLabels): string {
  const { student: s, totals: t, rows } = sheet;
  const lines = monthLines(rows);
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  const away = rows.filter((r) => r.status !== "PRESENT");
  const hasShift = rows.some((r) => r.shift);
  const hasNote = away.some((r) => r.note);

  const stats = [
    ["Days marked", t.total],
    ["Present", t.present],
    ["Late", t.late],
    ["Absent", t.absent],
    ["Excused", t.excused],
    ["Attendance", rateText(t.rate)],
  ]
    .map(
      ([l, v]) =>
        `<div class="stat"><div class="stat-l">${l}</div><div class="stat-v">${v}</div></div>`,
    )
    .join("");

  return `<div class="doc sheet" style="--ek-accent:${accentColour()}">
  ${watermarkHtml()}
  ${letterheadHtml({ title: labels.title, subtitle: period })}
  <table class="who">
    <tr><td class="k">Student</td><td class="v">${esc(s.name)}</td><td class="k">Student ID</td><td class="v">${esc(s.code)}</td></tr>
    <tr><td class="k">Class</td><td class="v">${esc([s.className ?? "—", s.section].filter(Boolean).join(" — "))}</td><td class="k">Period</td><td class="v">${esc(period)}</td></tr>
    <tr><td class="k">Parent</td><td class="v">${esc(s.parent)}</td><td class="k">Parent phone</td><td class="v">${esc(s.parentPhone)}</td></tr>
  </table>
  <div class="stats">${stats}</div>
  ${
    rows.length === 0
      ? `<h3>Register</h3><div class="none">${t.total ? "There is no such day in this period." : "No attendance was recorded for this student in this period."}</div>`
      : `<h3>Register</h3>
  <table class="grid"><thead><tr><th class="m">Month</th>${days.map((d) => `<th>${d}</th>`).join("")}</tr></thead><tbody>${lines
    .map(
      (l) =>
        `<tr><td class="m">${esc(monthLabelOf(l.month))}${l.shift ? `<small>${esc(l.shift)}</small>` : ""}</td>${days
          .map((d) => {
            const st = l.days.get(d);
            return st ? `<td class="${STATUS_LETTER[st]}">${STATUS_LETTER[st]}</td>` : "<td></td>";
          })
          .join("")}</tr>`,
    )
    .join("")}</tbody></table>
  <p class="key"><b class="P">P</b>Present<b class="L">L</b>Late<b class="A">A</b>Absent<b class="E">E</b>Excused</p>
  ${
    away.length
      ? `<h3>Absent, late and excused days (${away.length})</h3>
  <table class="list"><thead><tr><th>#</th><th>Date</th><th>${esc(labels.place)}</th>${hasShift ? `<th>${esc(labels.time)}</th>` : ""}<th>Status</th>${hasNote ? "<th>Note</th>" : ""}</tr></thead><tbody>${away
    .map(
      (r, i) =>
        `<tr><td>${i + 1}</td><td>${esc(dayLabel(r.date))}</td><td>${esc(r.className)}</td>${hasShift ? `<td>${esc(r.shift)}</td>` : ""}<td>${esc(studentStatusLabel(r.status))}</td>${hasNote ? `<td>${escapeHtml(r.note ?? "")}</td>` : ""}</tr>`,
    )
    .join("")}</tbody></table>`
      : ""
  }`
  }
  <div class="foot-band">
    ${signatureHtml(labels.signature)}
    ${stampHtml(schoolBranding().name.trim().slice(0, 18), "OFFICIAL")}
    ${signatureHtml("Principal")}
  </div>
  ${documentFooterHtml()}
</div>`;
}

/** One page or more per student, each on the school's letterhead. */
export function studentSheetsHtml(
  sheets: StudentSheet[],
  period: string,
  labels: SheetLabels = CLASS_LABELS,
): string {
  const design = designFor("ATTENDANCE_REPORT");
  const title = sheets.length === 1 ? historyFileName(sheets[0]!.student) : labels.title;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><title>${escapeHtml(title)}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;
    -webkit-print-color-adjust:exact;print-color-adjust:exact}
  ${paperCss(design.paper ?? "A4")}
  ${LETTERHEAD_CSS}
  ${SHEET_CSS}
</style></head><body>${sheets.map((s) => sheetHtml(s, period, labels)).join("")}</body></html>`;
}

/** Open the print dialog on a finished document. */
export function printHtml(html: string): void {
  const w = window.open("", "_blank", "width=1000,height=1200");
  if (!w) return;
  w.document.write(html);
  w.document.close();
  w.focus();
  // Wait for the logo, or the letterhead prints with a hole in it.
  w.onload = () => w.print();
}

export type PeriodPreset =
  | "thisMonth"
  | "lastMonth"
  | "last3Months"
  | "thisYear"
  | "all"
  | "custom";

export const PERIOD_PRESETS: PeriodPreset[] = [
  "thisMonth",
  "lastMonth",
  "last3Months",
  "thisYear",
  "all",
  "custom",
];

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The dates a preset stands for. `yearStart` is the academic year's first day. */
export function presetRange(
  preset: PeriodPreset,
  yearStart?: string | null,
): { dateFrom: string; dateTo: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const today = iso(new Date(Date.UTC(y, m, now.getDate())));
  switch (preset) {
    case "lastMonth":
      return { dateFrom: iso(new Date(Date.UTC(y, m - 1, 1))), dateTo: iso(new Date(Date.UTC(y, m, 0))) };
    case "last3Months":
      return { dateFrom: iso(new Date(Date.UTC(y, m - 2, 1))), dateTo: today };
    case "thisYear":
      return { dateFrom: yearStart?.slice(0, 10) || `${y}-01-01`, dateTo: today };
    case "all":
      return { dateFrom: "", dateTo: "" };
    default:
      return { dateFrom: iso(new Date(Date.UTC(y, m, 1))), dateTo: today };
  }
}

/** The period in words, as it is printed. */
export function periodText(q: { dateFrom?: string; dateTo?: string }): string {
  const short = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  if (q.dateFrom && q.dateTo) return `${short(q.dateFrom)} – ${short(q.dateTo)}`;
  if (q.dateFrom) return `From ${short(q.dateFrom)}`;
  if (q.dateTo) return `Up to ${short(q.dateTo)}`;
  return "All records";
}
