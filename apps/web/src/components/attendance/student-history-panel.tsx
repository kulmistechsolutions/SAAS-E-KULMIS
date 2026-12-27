"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, Loader2, Printer } from "lucide-react";
import { ExportMenu } from "@/components/export/export-menu";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DocumentPreviewDialog } from "@/components/ui/document-preview-dialog";
import { Label } from "@/components/ui/label";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { useCan } from "@/components/auth/can";
import { STUDENT_STATUS_STYLE, studentStatusLabel } from "@/lib/attendance/format";
import { listAttendanceShifts } from "@/lib/attendance/store";
import type { ApiShift } from "@/lib/attendance/api";
import type { StudentAttendanceStatus } from "@/lib/attendance/types";
import {
  CLASS_LABELS,
  apiSaveAttendanceNote,
  apiStudentSheet,
  dayLabel,
  periodText,
  printHtml,
  rateText,
  studentSheetSpec,
  studentSheetsHtml,
  type AttendanceTotals,
  type HistoryQuery,
  type SheetLabels,
  type StudentSheet,
} from "@/lib/attendance/student-history";
import { useI18n, useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";
import { AttendanceCalendars, AttendanceHeadline, STATUS_KEY, StatusChips } from "./attendance-calendar";
import { ExcusedNote } from "./excused-note";
import { PeriodFilter, initialPeriod, type PeriodValue } from "./period-filter";

/** The attendance shifts of the school; empty where it has none. */
export function useAttendanceShiftList(): ApiShift[] {
  const [shifts, setShifts] = useState<ApiShift[]>([]);
  useEffect(() => {
    let live = true;
    void listAttendanceShifts()
      .then((s) => live && setShifts(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return shifts;
}

export function AttendanceTotalsRow({ totals }: { totals: AttendanceTotals }) {
  const t = useT();
  const cells: [string, string | number, string][] = [
    [t("attendanceHistory.daysMarked"), totals.total, "bg-violet-500/10 text-violet-700 dark:text-violet-300"],
    [t("attendanceHistory.present"), totals.present, "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"],
    [t("attendanceHistory.late"), totals.late, "bg-amber-500/10 text-amber-700 dark:text-amber-300"],
    [t("attendanceHistory.absent"), totals.absent, "bg-rose-500/10 text-rose-700 dark:text-rose-300"],
    [t("attendanceHistory.excused"), totals.excused, "bg-sky-500/10 text-sky-700 dark:text-sky-300"],
    [t("attendanceHistory.rate"), rateText(totals.rate), "bg-primary/10 text-primary"],
  ];
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
      {cells.map(([label, value, tone]) => (
        <div key={label} className={cn("rounded-xl px-2 py-3 text-center", tone)}>
          <p className="text-xl font-bold tabular-nums leading-tight">{value}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{label}</p>
        </div>
      ))}
    </div>
  );
}

/** Where a history comes from, when it is not the class register. */
export interface HistorySource {
  load: (studentId: string, q: HistoryQuery) => Promise<StudentSheet>;
  saveNote: (recordId: string, note: string | null) => Promise<{ note: string | null }>;
  times: { id: string; name: string }[];
  labels: SheetLabels;
  /** On screen, in the reader's language. */
  placeLabel: string;
  timeLabel: string;
  allTimesLabel: string;
}

/**
 * One student's attendance: any period, any shift, any status; read on
 * screen, previewed as the sheet that will print, or downloaded.
 */
export function StudentHistoryPanel({
  studentId,
  period: startPeriod,
  shiftId: startShift = "",
  source,
  onPreviewChange,
}: {
  studentId: string;
  period?: PeriodValue;
  shiftId?: string;
  source?: HistorySource;
  onPreviewChange?: (open: boolean) => void;
}) {
  const { t, lang } = useI18n();
  const mayNote = useCan("attendance.create");
  const schoolShifts = useAttendanceShiftList();
  const shifts: { id: string; name: string }[] = source?.times ?? schoolShifts;
  const labels = source?.labels ?? CLASS_LABELS;
  const [period, setPeriod] = useState<PeriodValue>(startPeriod ?? initialPeriod("last3Months"));
  const [shiftId, setShiftId] = useState(startShift);
  const [status, setStatus] = useState<StudentAttendanceStatus | "">("");
  const [sheet, setSheet] = useState<StudentSheet | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const { dateFrom, dateTo } = period;
  useEffect(() => {
    let live = true;
    setLoading(true);
    setFailed(null);
    (source?.load ?? apiStudentSheet)(studentId, { dateFrom, dateTo, shiftId })
      .then((s) => {
        if (!live) return;
        setSheet(s);
        setPage(1);
      })
      .catch((e) => {
        if (!live) return;
        // The figures of the last filter must not stay under the new one.
        setSheet(null);
        setFailed(e instanceof Error ? e.message : t("attendanceHistory.loadFailed"));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId, dateFrom, dateTo, shiftId, attempt]);

  const text = [periodText(period), status && `${studentStatusLabel(status)} only`]
    .filter(Boolean)
    .join(" · ");
  // A chosen status narrows the days, never the totals: asking for the days
  // somebody was present must not turn their attendance into 100%.
  const view = useMemo<StudentSheet | null>(
    () => (sheet && status ? { ...sheet, rows: sheet.rows.filter((r) => r.status === status) } : sheet),
    [sheet, status],
  );
  // Newest first; with nothing chosen, only the days worth asking about.
  const listed = useMemo(
    () => (view ? view.rows.filter((r) => status || r.status !== "PRESENT").reverse() : []),
    [view, status],
  );
  const pageRows = listed.slice((page - 1) * pageSize, page * pageSize);
  const ready = !!sheet && !loading;
  // One month leaves room for its list beside it.
  const oneMonth = new Set(sheet?.rows.map((r) => r.date.slice(0, 7))).size === 1;

  async function saveNote(id: string, note: string | null) {
    const saved = await (source?.saveNote ?? apiSaveAttendanceNote)(id, note);
    setSheet(
      (was) =>
        was && { ...was, rows: was.rows.map((r) => (r.id === id ? { ...r, note: saved.note } : r)) },
    );
  }

  function show(open: boolean) {
    setPreview(open && view ? studentSheetsHtml([view], text, labels) : null);
    onPreviewChange?.(open);
  }

  return (
    <div className="space-y-4">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <PeriodFilter value={period} onChange={setPeriod} />
        {shifts.length > 0 && (
          <div className="min-w-0">
            <Label className="mb-1.5 block text-xs font-semibold text-foreground/80">
              {source?.timeLabel ?? t("attendanceHistory.shift")}
            </Label>
            <Select value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
              <option value="">{source?.allTimesLabel ?? t("attendanceHistory.allShifts")}</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => show(true)} disabled={!ready}>
          <Eye className="me-2 h-4 w-4" /> {t("attendanceHistory.view")}
        </Button>
        <Button
          variant="outline"
          onClick={() => view && printHtml(studentSheetsHtml([view], text, labels))}
          disabled={!ready}
        >
          <Printer className="me-2 h-4 w-4" /> {t("attendanceHistory.print")}
        </Button>
        <ExportMenu
          disabled={!ready || !view?.rows.length}
          spec={() => studentSheetSpec(view!, text, labels)}
        />
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>

      {failed ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-center text-sm text-rose-700 dark:text-rose-400">
          <p>{failed}</p>
          <Button variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
            {t("attendanceHistory.retry")}
          </Button>
        </div>
      ) : !sheet ? (
        <p className="py-12 text-center text-sm text-muted-foreground">{t("attendanceHistory.loading")}</p>
      ) : (
        <div className={cn("space-y-4 transition-opacity", loading && "opacity-50")}>
          {sheet.rows.length === 0 ? (
            <p className="rounded-xl border bg-secondary/20 p-8 text-center text-sm text-muted-foreground">
              {t("attendanceHistory.empty")}
            </p>
          ) : (
            <>
              <AttendanceHeadline totals={sheet.totals} />
              <StatusChips
                totals={sheet.totals}
                value={status}
                onChange={(s) => {
                  setStatus(s);
                  setPage(1);
                }}
              />

              <div className={cn("grid gap-4", oneMonth && "md:grid-cols-[320px_minmax(0,1fr)]")}>
                <section>
                  <h3 className="mb-2 text-sm font-semibold">{t("attendanceHistory.register")}</h3>
                  <AttendanceCalendars rows={sheet.rows} only={status} />
                </section>

                <section>
                  <h3 className="mb-2 text-sm font-semibold">
                    {status
                      ? `${t(STATUS_KEY[status])} (${listed.length})`
                      : t("attendanceHistory.awayDays", { n: listed.length })}
                  </h3>
                  {listed.length === 0 ? (
                    <p className="rounded-xl border bg-secondary/20 p-6 text-center text-sm text-muted-foreground">
                      {t(status ? "attendanceHistory.noSuchDay" : "attendanceHistory.alwaysPresent")}
                    </p>
                  ) : (
                    <div className="overflow-hidden rounded-xl border bg-card">
                      <ul>
                        {pageRows.map((r) => (
                          <li key={r.id} className="space-y-2 border-b px-4 py-2.5 last:border-0">
                            <div className="flex items-center justify-between gap-3">
                              <p className="min-w-0 text-sm">
                                <bdi className="font-medium">{dayLabel(r.date, lang)}</bdi>
                                <bdi className="ms-2 inline-block text-xs text-muted-foreground">
                                  {[r.className, r.shift].filter(Boolean).join(" · ")}
                                </bdi>
                              </p>
                              <span
                                className={cn(
                                  "inline-flex shrink-0 rounded-md border px-2 py-0.5 text-xs font-semibold",
                                  STUDENT_STATUS_STYLE[r.status],
                                )}
                              >
                                {t(STATUS_KEY[r.status])}
                              </span>
                            </div>
                            {r.status === "EXCUSED" && (
                              <ExcusedNote note={r.note} onSave={mayNote ? (n) => saveNote(r.id, n) : undefined} />
                            )}
                          </li>
                        ))}
                      </ul>
                      {listed.length > 10 && (
                        <div className="border-t px-3">
                          <Pagination
                            page={page}
                            pageCount={Math.max(1, Math.ceil(listed.length / pageSize))}
                            total={listed.length}
                            pageSize={pageSize}
                            onPageChange={setPage}
                            onPageSizeChange={(n) => {
                              setPageSize(n);
                              setPage(1);
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}

      {/* Outside this panel, which may itself be inside a dialog that clips it. */}
      {preview !== null &&
        createPortal(
          <DocumentPreviewDialog
            open
            title={source ? labels.title : t("attendanceHistory.title")}
            description={sheet?.student.name}
            html={preview}
            onClose={() => show(false)}
          />,
          document.body,
        )}
    </div>
  );
}

/** The same panel over any list a student's name appears in. */
export function StudentHistoryDialog({
  student,
  period,
  shiftId,
  source,
  onClose,
}: {
  student: { id: string; name: string; code?: string; className?: string | null } | null;
  period?: PeriodValue;
  shiftId?: string;
  source?: HistorySource;
  onClose: () => void;
}) {
  const [previewing, setPreviewing] = useState(false);
  if (!student) return null;
  return (
    <Dialog
      open
      // Escape closes the preview on top first, not both at once.
      onClose={() => {
        if (!previewing) onClose();
      }}
      title={student.name}
      description={[student.code, student.className].filter(Boolean).join(" · ") || undefined}
      className="max-w-5xl"
    >
      <StudentHistoryPanel
        key={student.id}
        studentId={student.id}
        period={period}
        shiftId={shiftId}
        source={source}
        onPreviewChange={setPreviewing}
      />
    </Dialog>
  );
}
