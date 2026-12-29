"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownUp, ArrowLeft, Eye, History, Loader2, Search } from "lucide-react";
import { DivisionField } from "@/components/academics/division-select";
import {
  PeriodFilter,
  initialPeriod,
  type PeriodValue,
} from "@/components/attendance/period-filter";
import {
  AttendanceTotalsRow,
  StudentHistoryDialog,
  useAttendanceShiftList,
} from "@/components/attendance/student-history-panel";
import { ExportMenu } from "@/components/export/export-menu";
import { Button } from "@/components/ui/button";
import { DocumentPreviewDialog } from "@/components/ui/document-preview-dialog";
import { Label } from "@/components/ui/label";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import {
  activeAcademicYear,
  classNamesForYear,
  groupClassNames,
  sectionNamesForClass,
  useAcademicsState,
} from "@/lib/academics/store";
import { useActiveDivision, useOnDivisionChange } from "@/lib/academics/use-division";
import {
  apiAttendanceStudents,
  apiStudentSheets,
  periodText,
  rateText,
  studentSheetsHtml,
  type AttendanceStudentRow,
  type AttendanceTotals,
} from "@/lib/attendance/student-history";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";
import { useHydrated } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";
import { compareNames } from "@ekulmis/shared";

type Show = "all" | "absent" | "low" | "none";
type SortKey = "name" | "className" | "present" | "late" | "absent" | "excused" | "total" | "rate";

/** One document of whole classes; past this a browser struggles to lay it out. */
const PRINT_LIMIT = 300;

export default function AttendanceHistoryPage() {
  const t = useT();
  const hydrated = useHydrated();
  const academics = useAcademicsState();
  const division = useActiveDivision();
  const shifts = useAttendanceShiftList();
  const year = activeAcademicYear();

  const [period, setPeriod] = useState<PeriodValue>(() => initialPeriod("thisMonth"));
  const [className, setClassName] = useState("");
  const [section, setSection] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null);

  const [rows, setRows] = useState<AttendanceStudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [opened, setOpened] = useState<AttendanceStudentRow | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);

  useOnDivisionChange(() => {
    setClassName("");
    setSection("");
  });

  const classGroups = useMemo(
    () => groupClassNames(classNamesForYear(year), year, t("common.defaultGrades")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [year, academics.classes, academics.structureTrees, division, t],
  );
  const sections = useMemo(
    () => (className ? sectionNamesForClass(className, year) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [className, year, academics.sections],
  );

  const { dateFrom, dateTo } = period;
  useEffect(() => {
    if (!hydrated || !year) return;
    let live = true;
    setLoading(true);
    setFailed(null);
    apiAttendanceStudents({ academicYear: year, className, section, shiftId, dateFrom, dateTo })
      .then((r) => live && setRows(r.students))
      .catch((e) => {
        if (!live) return;
        setRows([]);
        setFailed(e instanceof Error ? e.message : t("attendanceHistory.loadFailed"));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, year, className, section, shiftId, dateFrom, dateTo, division, attempt]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = rows.filter(
      (r) =>
        (show === "all" ||
          (show === "absent" && r.absent > 0) ||
          (show === "low" && r.rate !== null && r.rate < 75) ||
          (show === "none" && r.total === 0)) &&
        (!q ||
          [r.name, r.code, r.parent, r.parentPhone].some((v) => v?.toLowerCase().includes(q))),
    );
    if (!sort) return out;
    const dir = sort.desc ? -1 : 1;
    return [...out].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      // Students nobody marked have no rate to rank; they go last either way.
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return typeof x === "number" && typeof y === "number"
        ? (x - y) * dir
        : compareNames(String(x), String(y)) * dir;
    });
  }, [rows, search, show, sort]);

  useEffect(() => setPage(1), [search, show, sort, rows]);

  const totals = useMemo<AttendanceTotals>(() => {
    const sum = (k: "present" | "late" | "absent" | "excused" | "total") =>
      visible.reduce((n, r) => n + r[k], 0);
    const total = sum("total");
    const present = sum("present");
    const late = sum("late");
    return {
      total,
      present,
      late,
      absent: sum("absent"),
      excused: sum("excused"),
      rate: total ? Math.round(((present + late) / total) * 1000) / 10 : null,
    };
  }, [visible]);

  const text = periodText(period);
  const pageRows = visible.slice((page - 1) * pageSize, page * pageSize);
  const shiftName = shifts.find((s) => s.id === shiftId)?.name;

  /** The sheet of every student listed, one after another. */
  async function everySheet(done: (html: string) => void) {
    if (visible.length > PRINT_LIMIT) {
      toast(t("attendanceHistory.tooMany", { n: PRINT_LIMIT }), "error");
      return;
    }
    setPreparing(true);
    try {
      const sheets = await apiStudentSheets(
        visible.map((r) => r.id),
        { dateFrom, dateTo, shiftId },
      );
      done(studentSheetsHtml(sheets, text));
    } catch (e) {
      toast(e instanceof Error ? e.message : t("attendanceHistory.loadFailed"), "error");
    } finally {
      setPreparing(false);
    }
  }

  const heads: { key: SortKey; label: string; end?: boolean }[] = [
    { key: "name", label: t("attendanceHistory.student") },
    { key: "className", label: t("attendanceHistory.class") },
    { key: "total", label: t("attendanceHistory.daysMarked"), end: true },
    { key: "present", label: t("attendanceHistory.present"), end: true },
    { key: "late", label: t("attendanceHistory.late"), end: true },
    { key: "absent", label: t("attendanceHistory.absent"), end: true },
    { key: "excused", label: t("attendanceHistory.excused"), end: true },
    { key: "rate", label: t("attendanceHistory.rate"), end: true },
  ];
  const label = "mb-1.5 block text-xs font-semibold text-foreground/80";

  if (!hydrated) return null;

  return (
    <div className="space-y-5">
      <Link
        href="/attendance"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t("attendanceHistory.back")}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <History className="h-6 w-6" />
          </span>
          <div>
            <h1 className="text-xl font-bold">{t("attendanceHistory.title")}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{t("attendanceHistory.subtitle")}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={loading || preparing || visible.length === 0}
            onClick={() => void everySheet(setPreview)}
          >
            {preparing ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Eye className="me-2 h-4 w-4" />}
            {preparing ? t("attendanceHistory.preparing") : t("attendanceHistory.viewAll")}
          </Button>
          <ExportMenu
            disabled={loading || visible.length === 0}
            spec={() => ({
              title: "Student Attendance Summary",
              subtitle: [
                `Academic Year: ${year} · Period: ${text}`,
                `Class: ${className || "All classes"}${section ? ` · Section: ${section}` : ""}${shiftName ? ` · Shift: ${shiftName}` : ""}`,
              ],
              columns: [
                { key: "code", label: "ID" },
                { key: "name", label: "Student" },
                { key: "className", label: "Class" },
                { key: "section", label: "Section" },
                { key: "parentPhone", label: "Parent Phone" },
                { key: "total", label: "Marked", align: "right" },
                { key: "present", label: "Present", align: "right" },
                { key: "late", label: "Late", align: "right" },
                { key: "absent", label: "Absent", align: "right" },
                { key: "excused", label: "Excused", align: "right" },
                { key: "rateText", label: "Attendance %", align: "right" },
              ],
              rows: visible.map((r) => ({
                code: r.code,
                name: r.name,
                className: r.className ?? "—",
                section: r.section ?? "—",
                parentPhone: r.parentPhone ?? "—",
                total: r.total,
                present: r.present,
                late: r.late,
                absent: r.absent,
                excused: r.excused,
                rateText: rateText(r.rate),
              })),
            })}
          />
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-4 shadow-sm">
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <PeriodFilter value={period} onChange={setPeriod} />
          <DivisionField labelClassName={label} />
          <div>
            <Label className={label}>{t("attendanceHistory.class")}</Label>
            <Select
              value={className}
              onChange={(e) => {
                setClassName(e.target.value);
                setSection("");
              }}
            >
              <option value="">{t("attendanceHistory.allClasses")}</option>
              {classGroups.map((g) =>
                g.label === null ? (
                  g.names.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))
                ) : (
                  <optgroup key={g.label} label={g.label}>
                    {g.names.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </optgroup>
                ),
              )}
            </Select>
          </div>
          {sections.length > 0 && (
            <div>
              <Label className={label}>{t("attendanceHistory.section")}</Label>
              <Select value={section} onChange={(e) => setSection(e.target.value)}>
                <option value="">{t("attendanceHistory.allSections")}</option>
                {sections.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {shifts.length > 0 && (
            <div>
              <Label className={label}>{t("attendanceHistory.shift")}</Label>
              <Select value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
                <option value="">{t("attendanceHistory.allShifts")}</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <Label className={label}>{t("attendanceHistory.show")}</Label>
            <Select value={show} onChange={(e) => setShow(e.target.value as Show)}>
              <option value="all">{t("attendanceHistory.showAll")}</option>
              <option value="absent">{t("attendanceHistory.showAbsent")}</option>
              <option value="low">{t("attendanceHistory.showLow")}</option>
              <option value="none">{t("attendanceHistory.showNone")}</option>
            </Select>
          </div>
        </div>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("attendanceHistory.search")}
            className="h-10 w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>
      </div>

      <AttendanceTotalsRow totals={totals} />

      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto scrollbar-slim">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="border-b bg-muted/60 text-xs text-foreground/80">
              <tr>
                <th className="w-12 px-4 py-3 text-start font-semibold">#</th>
                {heads.map((h) => (
                  <th key={h.key} className={cn("px-3 py-3 font-semibold", h.end ? "text-end" : "text-start")}>
                    <button
                      type="button"
                      onClick={() =>
                        setSort((s) =>
                          s?.key === h.key ? { key: h.key, desc: !s.desc } : { key: h.key, desc: !!h.end },
                        )
                      }
                      className={cn(
                        "inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground",
                        h.end && "flex-row-reverse",
                      )}
                    >
                      {h.label}
                      <ArrowDownUp
                        className={cn("h-3 w-3", sort?.key === h.key ? "text-primary" : "opacity-40")}
                      />
                    </button>
                  </th>
                ))}
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {loading || failed || visible.length === 0 ? (
                <tr>
                  <td colSpan={heads.length + 2} className="px-4 py-16 text-center text-muted-foreground">
                    {loading ? (
                      <>
                        <Loader2 className="me-2 inline h-4 w-4 animate-spin" />
                        {t("attendanceHistory.loading")}
                      </>
                    ) : failed ? (
                      <>
                        <p>{failed}</p>
                        <Button variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
                          {t("attendanceHistory.retry")}
                        </Button>
                      </>
                    ) : (
                      t("attendanceHistory.noStudents")
                    )}
                  </td>
                </tr>
              ) : (
                pageRows.map((r, i) => (
                  <tr
                    key={r.id}
                    onClick={() => setOpened(r)}
                    className="cursor-pointer border-t transition-colors even:bg-muted/20 hover:bg-primary/5"
                  >
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                      {(page - 1) * pageSize + i + 1}
                    </td>
                    <td className="min-w-[190px] px-3 py-2.5">
                      <p className="font-medium">{r.name}</p>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{r.code}</span>
                        {r.parentPhone ? ` · ${r.parentPhone}` : ""}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {r.className ?? "—"}
                      {r.section && <span className="text-muted-foreground"> · {r.section}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-end tabular-nums">{r.total}</td>
                    <td className="px-3 py-2.5 text-end tabular-nums text-emerald-700 dark:text-emerald-400">{r.present}</td>
                    <td className="px-3 py-2.5 text-end tabular-nums text-amber-700 dark:text-amber-400">{r.late}</td>
                    <td className="px-3 py-2.5 text-end tabular-nums text-rose-700 dark:text-rose-400">{r.absent}</td>
                    <td className="px-3 py-2.5 text-end tabular-nums text-sky-700 dark:text-sky-400">{r.excused}</td>
                    <td className="px-3 py-2.5 text-end">
                      <span className="inline-flex items-center gap-2">
                        {r.rate !== null && (
                          <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-secondary xl:block">
                            <span
                              className={cn(
                                "block h-full rounded-full",
                                r.rate >= 90 ? "bg-emerald-500" : r.rate >= 75 ? "bg-amber-500" : "bg-rose-500",
                              )}
                              style={{ width: `${r.rate}%` }}
                            />
                          </span>
                        )}
                        <span className="w-12 font-semibold tabular-nums">{rateText(r.rate)}</span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-end">
                      <Button
                        variant="outline"
                        className="h-8 whitespace-nowrap px-3 text-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpened(r);
                        }}
                      >
                        <Eye className="me-1.5 h-3.5 w-3.5" /> {t("attendanceHistory.open")}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t px-3">
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(visible.length / pageSize))}
            total={visible.length}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(n) => {
              setPageSize(n);
              setPage(1);
            }}
          />
        </div>
      </div>

      <StudentHistoryDialog
        student={opened}
        period={period}
        shiftId={shiftId}
        onClose={() => setOpened(null)}
      />
      <DocumentPreviewDialog
        open={preview !== null}
        title={t("attendanceHistory.title")}
        description={`${visible.length} · ${text}`}
        html={preview}
        onClose={() => setPreview(null)}
      />
    </div>
  );
}
