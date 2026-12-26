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
import { STUDENT_STATUSES, STUDENT_STATUS_STYLE } from "@/lib/attendance/format";
import { listAttendanceShifts } from "@/lib/attendance/store";
import type { ApiShift } from "@/lib/attendance/api";
import type { StudentAttendanceStatus } from "@/lib/attendance/types";
import {
  CLASS_LABELS,
  STATUS_LETTER,
  apiStudentSheet,
  dayLabel,
  monthLabelOf,
  monthLines,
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
import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";
import { PeriodFilter, initialPeriod, type PeriodValue } from "./period-filter";

const STATUS_KEY = {
  PRESENT: "present",
  LATE: "late",
  ABSENT: "absent",
  EXCUSED: "excused",
} as const;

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
  const t = useT();
  const schoolShifts = useAttendanceShiftList();
  const shifts: { id: string; name: string }[] = source?.times ?? schoolShifts;
  const labels = source?.labels ?? CLASS_LABELS;
  const [period, setPeriod] = useState<PeriodValue>(startPeriod ?? initialPeriod("last3Months"));
  const [shiftId, setShiftId] = useState(startShift);
  const [status, setStatus] = useState("");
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
    (source?.load ?? apiStudentSheet)(studentId, { dateFrom, dateTo, shiftId, status })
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
  }, [studentId, dateFrom, dateTo, shiftId, status, attempt]);

  const text = periodText(period);
  // Newest month on top, its shifts still in the order they are taken.
  const lines = useMemo(
    () => (sheet ? monthLines(sheet.rows).sort((x, y) => y.month.localeCompare(x.month)) : []),
    [sheet],
  );
  // Newest first on screen: the last few days are what somebody opens this for.
  const newest = useMemo(() => (sheet ? [...sheet.rows].reverse() : []), [sheet]);
  const pageRows = newest.slice((page - 1) * pageSize, page * pageSize);
  const hasShift = newest.some((r) => r.shift);
  const ready = !!sheet && !loading;

  function show(open: boolean) {
    setPreview(open && sheet ? studentSheetsHtml([sheet], text, labels) : null);
    onPreviewChange?.(open);
  }

  return (
    <div className="space-y-4">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <PeriodFilter value={period} onChange={setPeriod} />
        <div className="min-w-0">
          <Label className="mb-1.5 block text-xs font-semibold text-foreground/80">
            {t("attendanceHistory.status")}
          </Label>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("attendanceHistory.allStatuses")}</option>
            {STUDENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`attendanceHistory.${STATUS_KEY[s]}`)}
              </option>
            ))}
          </Select>
        </div>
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
          onClick={() => sheet && printHtml(studentSheetsHtml([sheet], text, labels))}
          disabled={!ready}
        >
          <Printer className="me-2 h-4 w-4" /> {t("attendanceHistory.print")}
        </Button>
        <ExportMenu
          disabled={!ready || sheet.rows.length === 0}
          spec={() => studentSheetSpec(sheet!, text, labels)}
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
          <AttendanceTotalsRow totals={sheet.totals} />

          {sheet.rows.length === 0 ? (
            <p className="rounded-xl border bg-secondary/20 p-8 text-center text-sm text-muted-foreground">
              {t("attendanceHistory.empty")}
            </p>
          ) : (
            <>
              <section>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{t("attendanceHistory.register")}</h3>
                  <p className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                    {STUDENT_STATUSES.map((s) => (
                      <span key={s} className="inline-flex items-center gap-1">
                        <DayMark status={s} /> {t(`attendanceHistory.${STATUS_KEY[s]}`)}
                      </span>
                    ))}
                  </p>
                </div>
                <div className="overflow-x-auto rounded-xl border scrollbar-slim">
                  <table className="w-full min-w-[760px] text-xs">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>
                        <th className="sticky start-0 z-10 bg-muted px-3 py-2 text-start font-semibold">
                          {t("attendanceHistory.month")}
                        </th>
                        {Array.from({ length: 31 }, (_, i) => (
                          <th key={i} className="px-0 py-2 text-center font-medium tabular-nums">
                            {i + 1}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr key={`${l.month}|${l.shift ?? ""}`} className="border-t">
                          <td className="sticky start-0 z-10 whitespace-nowrap bg-card px-3 py-1.5 font-medium">
                            {monthLabelOf(l.month)}
                            {l.shift && (
                              <span className="block text-[11px] font-normal text-muted-foreground">{l.shift}</span>
                            )}
                          </td>
                          {Array.from({ length: 31 }, (_, i) => {
                            const st = l.days.get(i + 1);
                            return (
                              <td key={i} className="px-0.5 py-1.5 text-center">
                                {st && <DayMark status={st} />}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section>
                <h3 className="mb-2 text-sm font-semibold">{t("attendanceHistory.days")}</h3>
                <div className="overflow-hidden rounded-xl border">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/60 text-xs text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2.5 text-start font-semibold">{t("attendanceHistory.date")}</th>
                          <th className="px-4 py-2.5 text-start font-semibold">{source?.placeLabel ?? t("attendanceHistory.class")}</th>
                          {hasShift && (
                            <th className="px-4 py-2.5 text-start font-semibold">{source?.timeLabel ?? t("attendanceHistory.shift")}</th>
                          )}
                          <th className="px-4 py-2.5 text-start font-semibold">{t("attendanceHistory.status")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map((r, i) => (
                          <tr key={`${r.date}-${r.shift}-${i}`} className="border-t even:bg-muted/20">
                            <td className="whitespace-nowrap px-4 py-2 tabular-nums">{dayLabel(r.date)}</td>
                            <td className="px-4 py-2">{r.className ?? "—"}</td>
                            {hasShift && <td className="px-4 py-2 text-muted-foreground">{r.shift ?? "—"}</td>}
                            <td className="px-4 py-2">
                              <span
                                className={cn(
                                  "inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold",
                                  STUDENT_STATUS_STYLE[r.status],
                                )}
                              >
                                {t(`attendanceHistory.${STATUS_KEY[r.status]}`)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="border-t px-3">
                    <Pagination
                      page={page}
                      pageCount={Math.max(1, Math.ceil(newest.length / pageSize))}
                      total={newest.length}
                      pageSize={pageSize}
                      onPageChange={setPage}
                      onPageSizeChange={(n) => {
                        setPageSize(n);
                        setPage(1);
                      }}
                    />
                  </div>
                </div>
              </section>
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

function DayMark({ status }: { status: StudentAttendanceStatus }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 w-5 items-center justify-center rounded border text-[10px] font-bold",
        STUDENT_STATUS_STYLE[status],
      )}
    >
      {STATUS_LETTER[status]}
    </span>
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
