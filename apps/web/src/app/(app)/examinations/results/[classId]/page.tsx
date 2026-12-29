"use client";


import { useT } from "@/lib/i18n/provider";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Download,
  Eye,
  FileText,
  Lock,
  Pencil,
  Printer,
  Send,
  Unlock,
} from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import {
  ExamResultCard,
  subjectGrade,
} from "@/components/examinations/exam-result-card";
import {
  apiClassResultsMatrix,
  apiClassResultsMatrixCombined,
  apiDownloadClassResultsCombinedExcel,
  apiDownloadClassResultsCombinedPdf,
  apiDownloadClassResultsExcel,
  apiDownloadClassResultsPdf,
  apiMonitoringClassDetail,
  apiResultsClasses,
  apiSetStudentPortal,
  apiSetTeacherLock,
  apiUpsertMarks,
  type ApiClassResultsMatrix,
} from "@/lib/examinations/api";
import {
  ensureAcademicsLoaded,
  getAcademicsState,
} from "@/lib/academics/store";
import { toast } from "@/lib/toast";
import { ExportMenu } from "@/components/export/export-menu";
import { useSchoolBranding } from "@/lib/settings/use-school-branding";
import { DocumentPreviewDialog } from "@/components/ui/document-preview-dialog";
import { exportTable, type ExportFormat } from "@/lib/export/table-export";

type SortKey = "name" | "rank" | "total" | "average" | "grade";

export default function ClassResultsPage() {
  const t = useT();
  return (
    <Suspense
      fallback={
        <div className="flex h-64 items-center justify-center text-muted-foreground">
          {t("examinationsResults.loadingResults")}
        </div>
      }
    >
      <ClassResultsContent />
    </Suspense>
  );
}

function ClassResultsContent() {
  const t = useT();
  const params = useParams();
  const searchParams = useSearchParams();
  const classId = params.classId as string;
  const yearName = searchParams.get("year") ?? "";
  const examIdParam = searchParams.get("exam") ?? "";

  const [examId, setExamId] = useState(examIdParam);
  const [sectionId, setSectionId] = useState("");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [topN, setTopN] = useState<"all" | "3" | "5" | "10">("all");
  /** Print the class position column (on screen, PDF and Word). */
  const [showPosition, setShowPosition] = useState(true);
  /** Page for the PDF, print and Word; "auto" = portrait whenever it fits. */
  const [orientation, setOrientation] = useState<"auto" | "portrait" | "landscape">("auto");
  const sheetOpts = {
    top: topN === "all" ? undefined : Number(topN),
    showPosition,
    orientation: orientation === "auto" ? undefined : orientation,
  };
  const [data, setData] = useState<ApiClassResultsMatrix | null>(null);
  const [classMeta, setClassMeta] = useState<{
    className: string;
    exams: {
      id: string;
      name: string;
      status: string;
      section: string | null;
      examGroupId: string | null;
      examGroupName: string | null;
      startDate: string;
      marksEntered: number;
    }[];
  } | null>(null);
  const [sections, setSections] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [draft, setDraft] = useState<Record<string, Record<string, string>>>(
    {},
  );
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [cardStudentId, setCardStudentId] = useState<string | null>(null);

  const yearId = useMemo(() => {
    return getAcademicsState().academicYears.find((y) => y.name === yearName)
      ?.id;
  }, [yearName]);

  // "All Terms (Combined)" — mandatory in every report's term selector. One
  // option per Exam Group the class's exams belong to, weighted by each
  // exam's configured weight; plus a plain ungrouped one whenever the class
  // has exams that were never assigned to a group, so the option is never
  // simply missing.
  const COMBINED_PREFIX = "combined:";
  const isCombined = examId.startsWith(COMBINED_PREFIX);
  const combinedGroupId = isCombined
    ? examId.slice(COMBINED_PREFIX.length) || undefined
    : undefined;

  const combinedOptions = useMemo(() => {
    const exams = classMeta?.exams ?? [];
    const groups = new Map<string, string>();
    let hasUngrouped = false;
    for (const e of exams) {
      if (e.examGroupId) groups.set(e.examGroupId, e.examGroupName ?? e.examGroupId);
      else hasUngrouped = true;
    }
    const opts = [...groups.entries()].map(([id, name]) => ({
      value: `${COMBINED_PREFIX}${id}`,
      label: `${t("examinationsResults.allTermsCombined")} — ${name}`,
    }));
    if (hasUngrouped || opts.length === 0) {
      opts.push({
        value: COMBINED_PREFIX,
        label: t("examinationsResults.allTermsCombined"),
      });
    }
    return opts;
  }, [classMeta, t]);

  useEffect(() => {
    void ensureAcademicsLoaded().then(() => {
      void apiResultsClasses(yearId).then((rows) => {
        const row = rows.find((r) => r.classId === classId);
        if (row) {
          setClassMeta({ className: row.className, exams: row.exams });
          if (!examId && row.exams[0]) setExamId(row.exams[0].id);
        }
      });
      void apiMonitoringClassDetail(classId, { academicYearId: yearId }).then(
        (detail) => setSections(detail.sections),
      );
    });
  }, [classId, yearId, examId]);

  const loadMatrix = useCallback(() => {
    if (!examId) return;
    setLoading(true);
    const request = isCombined
      ? apiClassResultsMatrixCombined({
          classId,
          examGroupId: combinedGroupId,
          sectionId: sectionId || undefined,
          search: search.trim() || undefined,
          sortBy,
          sortDir,
        })
      : apiClassResultsMatrix({
          classId,
          examId,
          sectionId: sectionId || undefined,
          search: search.trim() || undefined,
          sortBy,
          sortDir,
        });
    void request
      .then((res) => {
        setData(res);
        // The section chosen has an exam of its own, and that is the one open.
        if (!isCombined) setExamId((now) => (now === examId ? res.exam.id : now));
        setEditMode(false);
        setDraft({});
      })
      .catch((err) => {
        setData(null);
        toast(err instanceof Error ? err.message : "Could not load results", "error");
      })
      .finally(() => setLoading(false));
  }, [classId, examId, isCombined, combinedGroupId, sectionId, search, sortBy, sortDir]);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  const incompleteRows = useMemo(
    () => data?.rows.filter((r) => !r.complete) ?? [],
    [data],
  );

  // Rank is the class position by total marks, highest first, and it stays put
  // no matter how the table is sorted — a student is 1st in the class whether
  // you're viewing A→Z or by grade. Equal totals share a rank (1,2,2,4).
  const rankByStudent = useMemo(() => {
    const map = new Map<string, number>();
    if (!data) return map;
    const ordered = [...data.rows].sort(
      (a, b) => b.totalObtained - a.totalObtained,
    );
    let rank = 0;
    let prevTotal: number | null = null;
    ordered.forEach((r, i) => {
      if (prevTotal === null || r.totalObtained !== prevTotal) rank = i + 1;
      map.set(r.studentId, rank);
      prevTotal = r.totalObtained;
    });
    return map;
  }, [data]);

  // The rows actually shown: the server already sorted/searched them; "Top N"
  // narrows to the best performers by rank without disturbing that order.
  const visibleRows = useMemo(() => {
    const rows = data?.rows ?? [];
    if (topN === "all") return rows;
    const limit = Number(topN);
    return rows.filter((r) => (rankByStudent.get(r.studentId) ?? 999) <= limit);
  }, [data, topN, rankByStudent]);

  /** The selected row, normalized into the shared result-card shape. */
  const cardData = useMemo(() => {
    if (!data || !cardStudentId) return null;
    const row = data.rows.find((r) => r.studentId === cardStudentId);
    if (!row) return null;
    return {
      studentName: row.studentName,
      studentCode: row.studentCode,
      className: data.exam.className,
      section: data.exam.sectionName,
      academicYear: data.exam.academicYear,
      examName: data.exam.name,
      subjects: data.subjects.map((s) => {
        const marks = row.subjectMarks[s.subjectId] ?? null;
        return {
          subject: s.name,
          maxMarks: data.exam.maxMarks,
          marksObtained: marks,
          grade: subjectGrade(marks, data.exam.maxMarks),
        };
      }),
      totalObtained: row.totalObtained,
      totalMax: row.totalMax,
      average: row.average,
      grade: row.grade,
      passed: row.passed,
    };
  }, [data, cardStudentId]);

  /** An exam of one section brings its section with it. */
  function chooseExam(id: string) {
    setExamId(id);
    const name = classMeta?.exams.find((e) => e.id === id)?.section;
    const own = name ? sections.find((s) => s.name === name)?.id : undefined;
    if (own) setSectionId(own);
  }

  function handleMarkDraft(studentId: string, subjectId: string, raw: string) {
    if (raw !== "" && !/^\d*\.?\d*$/.test(raw)) return;
    if (raw !== "" && data && Number(raw) > data.exam.maxMarks) return;
    setDraft((d) => ({
      ...d,
      [studentId]: { ...(d[studentId] ?? {}), [subjectId]: raw },
    }));
  }

  function markValue(
    studentId: string,
    subjectId: string,
    current: number | null,
  ) {
    const d = draft[studentId]?.[subjectId];
    if (d !== undefined) return d;
    return current != null ? String(current) : "";
  }

  async function handleSaveEdits() {
    if (!data || !examId) return;
    const records: {
      studentId: string;
      subjectId: string;
      marks: number | null;
    }[] = [];
    for (const row of data.rows) {
      for (const sub of data.subjects) {
        const raw = markValue(
          row.studentId,
          sub.subjectId,
          row.subjectMarks[sub.subjectId] ?? null,
        );
        if (draft[row.studentId]?.[sub.subjectId] === undefined) continue;
        records.push({
          studentId: row.studentId,
          subjectId: sub.subjectId,
          marks: raw === "" ? null : Number(raw),
        });
      }
    }
    if (records.length === 0) {
      toast("No changes to save", "info");
      return;
    }
    setSaving(true);
    try {
      await apiUpsertMarks({ examId: data.exam.id, records });
      toast("Marks saved and totals recalculated", "success");
      loadMatrix();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Save failed", "error");
    } finally {
      setSaving(false);
    }
  }

  async function toggleTeacherLock() {
    if (!data) return;
    setActionBusy(true);
    try {
      await apiSetTeacherLock(data.exam.id, !data.exam.teacherLocked);
      toast(
        data.exam.teacherLocked ? "Teachers unlocked" : "Teacher lock enabled",
        "success",
      );
      loadMatrix();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    } finally {
      setActionBusy(false);
    }
  }

  async function toggleStudentPortal() {
    if (!data) return;
    setActionBusy(true);
    try {
      await apiSetStudentPortal(data.exam.id, !data.exam.studentPortalOpen);
      toast(
        data.exam.studentPortalOpen
          ? "Results hidden from student portal"
          : "Results published to student portal",
        "success",
      );
      loadMatrix();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    } finally {
      setActionBusy(false);
    }
  }

  function exportCsv() {
    if (!data) return;
    const headers = [
      "Student ID",
      "Student Name",
      ...data.subjects.map((s) => s.name),
      "Total",
      "Average",
      "Grade",
      "Remark",
    ];
    const lines = data.rows.map((r) =>
      [
        r.studentCode,
        r.studentName,
        ...data.subjects.map((s) => r.subjectMarks[s.subjectId] ?? ""),
        r.totalObtained,
        r.average,
        r.grade,
        r.remark,
      ].join(","),
    );
    const blob = new Blob([[headers.join(","), ...lines].join("\n")], {
      type: "text/csv",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${data.exam.name}-${data.exam.className}-results.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /**
   * Excel and PDF keep the dedicated results files (signatures, the school's
   * result footer); Word and CSV carry the same sheet as a table.
   */
  async function exportResults(format: ExportFormat) {
    if (format === "pdf" || format === "xlsx") return downloadExport(format);
    if (!data) return;
    const columns = [
      { key: "sn", label: "No", align: "center" as const },
      { key: "code", label: "Student ID", align: "center" as const },
      { key: "name", label: "Student Name" },
      ...data.subjects.map((s) => ({ key: `s_${s.subjectId}`, label: s.name, align: "center" as const })),
      { key: "total", label: "Total", align: "center" as const },
      { key: "average", label: "Avg", align: "center" as const },
      { key: "grade", label: "Grade", align: "center" as const },
      ...(showPosition ? [{ key: "pos", label: "Pos", align: "center" as const }] : []),
    ];
    const rows = visibleRows.map((r, i) => ({
      sn: i + 1,
      pos: ordinal(rankByStudent.get(r.studentId) ?? 0),
      code: r.studentCode,
      name: r.studentName,
      ...Object.fromEntries(
        data.subjects.map((s) => [`s_${s.subjectId}`, r.subjectMarks[s.subjectId] ?? ""]),
      ),
      total: r.totalObtained,
      average: r.average.toFixed(1),
      grade: r.grade,
    }));
    try {
      await exportTable(format, {
        orientation: sheetOpts.orientation,
        // The same heading as the PDF sheet, so the two read alike.
        title: "Class Examination Results",
        fileName: `${data.exam.name}-${data.exam.className}-results`,
        subtitle: [
          `${data.exam.academicYear} · ${data.exam.name}`,
          `${data.exam.className}${data.exam.sectionName ? ` · Section ${data.exam.sectionName}` : ""}`,
        ],
        signatures: ["Class Teacher", "Principal", "School Stamp"],
        columns,
        rows,
      });
      toast("Results exported.", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "The export could not be created.", "error");
    }
  }

  /**
   * Print the results sheet itself, not the screen: the PDF has the
   * letterhead, signatures and columns sized to the marks, and turns
   * landscape only when the subjects need it.
   */
  async function handlePrint() {
    if (!examId) return window.print();
    setExportBusy(true);
    try {
      const { blob } = await fetchExport("pdf");
      const url = URL.createObjectURL(blob);
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
      frame.src = url;
      frame.onload = () => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
        } catch {
          window.open(url, "_blank");
        }
        setTimeout(() => {
          frame.remove();
          URL.revokeObjectURL(url);
        }, 60_000);
      };
      document.body.appendChild(frame);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Print failed", "error");
    } finally {
      setExportBusy(false);
    }
  }

  /** The results sheet PDF as it will download, shown first. */
  const [sheetPreview, setSheetPreview] = useState<{ url: string; blob: Blob; filename: string } | null>(null);
  useEffect(() => {
    return () => {
      if (sheetPreview) URL.revokeObjectURL(sheetPreview.url);
    };
  }, [sheetPreview]);

  async function previewSheet() {
    if (!examId) return;
    setExportBusy(true);
    try {
      const { blob, filename } = await fetchExport("pdf");
      setSheetPreview({ url: URL.createObjectURL(blob), blob, filename });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Preview failed", "error");
    } finally {
      setExportBusy(false);
    }
  }

  function saveBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function fetchExport(kind: "pdf" | "xlsx") {
    return isCombined
        ? (kind === "pdf"
            ? apiDownloadClassResultsCombinedPdf({
                classId,
                examGroupId: combinedGroupId,
                sectionId: sectionId || undefined,
                sortBy,
                sortDir,
                ...sheetOpts,
              })
            : apiDownloadClassResultsCombinedExcel({
                classId,
                examGroupId: combinedGroupId,
                sectionId: sectionId || undefined,
              }))
        : (kind === "pdf"
            ? apiDownloadClassResultsPdf({
                classId,
                examId,
                sectionId: sectionId || undefined,
                search: search.trim() || undefined,
                sortBy,
                sortDir,
                ...sheetOpts,
              })
            : apiDownloadClassResultsExcel({
                classId,
                examId,
                sectionId: sectionId || undefined,
                search: search.trim() || undefined,
                sortBy,
                sortDir,
              }));
  }

  async function downloadExport(kind: "pdf" | "xlsx") {
    if (!examId) return;
    setExportBusy(true);
    try {
      const { blob, filename } = await fetchExport(kind);
      saveBlob(blob, filename);
      toast(`${kind === "pdf" ? "PDF" : "Excel"} downloaded`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setExportBusy(false);
    }
  }

  const className = classMeta?.className ?? data?.exam.className ?? "Class";

  return (
    <div className="space-y-6 print:space-y-4">
      <div className="flex flex-wrap items-start gap-4 print:hidden">
        <Button asChild variant="ghost" className="h-9 px-2">
          <Link href="/examinations/results">
            <ArrowLeft className="me-2 h-4 w-4" />
            {t("examinationsResults.back")}
          </Link>
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold">{className} {t("examinationsResults.results")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("examinationsResults.viewEditPublishAndExportClass")}
          </p>
        </div>
        {data && !isCombined && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="h-9"
              disabled={actionBusy}
              onClick={() => void toggleTeacherLock()}
            >
              {data.exam.teacherLocked ? (
                <>
                  <Unlock className="me-2 h-4 w-4" />
                  {t("examinationsResults.unlockTeachers")}
                </>
              ) : (
                <>
                  <Lock className="me-2 h-4 w-4" />
                  {t("examinationsResults.teacherLock")}
                </>
              )}
            </Button>
            <Button
              className="h-9"
              disabled={actionBusy}
              onClick={() => void toggleStudentPortal()}
            >
              <Send className="me-2 h-4 w-4" />
              {data.exam.studentPortalOpen
                ? "Unpublish Portal"
                : "Publish Portal"}
            </Button>
          </div>
        )}
        {data && isCombined && (
          <Badge tone="info" className="h-fit">
            {t("examinationsResults.combinedReadOnlyView")}
          </Badge>
        )}
      </div>

      <div className="grid gap-3 rounded-xl border bg-card p-4 print:hidden sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("examinationsResults.academicYear")}
          </label>
          <Input
            value={yearName || (data?.exam.academicYear ?? "")}
            readOnly
            className="h-9"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("examinationsResults.exam")}
          </label>
          <Select value={examId} onChange={(e) => chooseExam(e.target.value)}>
            <option value="">{t("examinationsResults.selectExam")}</option>
            {(classMeta?.exams ?? []).map((e) => (
              // The date and the mark count are what tell two same-named
              // exams apart. Without them a school reads "Monthly Tes" twice
              // and has no way to know which one holds its results.
              <option key={e.id} value={e.id}>
                {e.name} {e.section ? `(${e.section})` : ""} ·{" "}
                {e.startDate ? String(e.startDate).slice(0, 10) : ""} —{" "}
                {e.status} ·{" "}
                {e.marksEntered > 0
                  ? t("examinationsResults.marksEntered", {
                      count: e.marksEntered,
                    })
                  : t("examinationsResults.noMarksYet")}
              </option>
            ))}
            {combinedOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("examinationsResults.section")}
          </label>
          <Select
            value={sectionId}
            onChange={(e) => setSectionId(e.target.value)}
          >
            <option value="">{t("examinationsResults.allExamDefault")}</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {t("examinationsResults.section")} {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("examinationsResults.searchStudent")}
          </label>
          <Input
            className="h-9"
            placeholder={t("examinationsResults.idOrName")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("examinationsResults.sort")}
          </label>
          <div className="flex gap-2">
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="h-9"
            >
              <option value="name">{t("examinationsResults.sortAz")}</option>
              <option value="rank">{t("examinationsResults.sortPosition")}</option>
              <option value="total">{t("examinationsResults.total")}</option>
              <option value="average">{t("examinationsResults.average")}</option>
              <option value="grade">{t("examinationsResults.grade")}</option>
            </Select>
            <Select
              value={sortDir}
              onChange={(e) => setSortDir(e.target.value as "asc" | "desc")}
              className="h-9 w-24"
            >
              <option value="asc">{t("examinationsResults.asc")}</option>
              <option value="desc">{t("examinationsResults.desc")}</option>
            </Select>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("examinationsResults.show")}
          </label>
          <Select
            value={topN}
            onChange={(e) => setTopN(e.target.value as typeof topN)}
            className="h-9"
          >
            <option value="all">{t("examinationsResults.allStudents")}</option>
            <option value="3">{t("examinationsResults.top3")}</option>
            <option value="5">{t("examinationsResults.top5")}</option>
            <option value="10">{t("examinationsResults.top10")}</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {t("examinationsResults.paper")}
          </label>
          <Select
            value={orientation}
            onChange={(e) => setOrientation(e.target.value as typeof orientation)}
            className="h-9"
          >
            <option value="auto">{t("examinationsResults.paperAuto")}</option>
            <option value="portrait">{t("examinationsResults.paperPortrait")}</option>
            <option value="landscape">{t("examinationsResults.paperLandscape")}</option>
          </Select>
          <label className="mt-2 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={showPosition}
              onChange={(e) => setShowPosition(e.target.checked)}
              className="h-4 w-4 rounded border-input"
            />
            {t("examinationsResults.showPosition")}
          </label>
        </div>
      </div>

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t("examinationsResults.totalStudents")} value={data.summary.totalStudents} />
            <Stat
              label={t("examinationsResults.completed")}
              value={data.summary.completed}
              tone="success"
            />
            <Stat
              label={t("examinationsResults.incomplete")}
              value={data.summary.incomplete}
              tone="warning"
            />
            <Stat
              label={t("examinationsResults.completion")}
              value={`${data.summary.completionPercent}%`}
            />
          </div>

          {incompleteRows.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 print:hidden">
              <p className="font-semibold">{t("examinationsResults.missingMarksDetected")}</p>
              <ul className="mt-2 space-y-1">
                {incompleteRows.slice(0, 5).map((r) => (
                  <li key={r.studentId}>
                    {r.studentName} ({r.studentCode}{t("examinationsResults.missing")}{" "}
                    {r.missingSubjects.join(", ")}
                  </li>
                ))}
                {incompleteRows.length > 5 && (
                  <li>{t("examinationsResults.and")} {incompleteRows.length - 5} {t("examinationsResults.moreStudents")}</li>
                )}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2 print:hidden">
            {!isCombined && (
              <Button
                variant={editMode ? "default" : "outline"}
                className="h-9"
                onClick={() => {
                  // Turning edit mode off used to leave unsaved keystrokes
                  // sitting in `draft` — they'd silently reappear (and could
                  // still be submitted) the next time edit mode was enabled.
                  if (editMode && Object.keys(draft).length > 0) {
                    if (!confirm("Discard unsaved mark changes?")) return;
                    setDraft({});
                  }
                  setEditMode((v) => !v);
                }}
              >
                <Pencil className="me-2 h-4 w-4" />
                {editMode ? "Edit Mode On" : "Enable Edit Mode"}
              </Button>
            )}
            {editMode && (
              <Button
                className="h-9"
                disabled={saving}
                onClick={() => void handleSaveEdits()}
              >
                {saving ? "Saving…" : "Save Changes"}
              </Button>
            )}
            <ExportMenu
              className="[&>button]:h-9"
              disabled={exportBusy || !examId || !data}
              onPick={(f) => void exportResults(f)}
            />
            <Button
              variant="outline"
              className="h-9"
              disabled={exportBusy || !examId || !data}
              onClick={() => void previewSheet()}
            >
              <Eye className="me-2 h-4 w-4" />
              Preview
            </Button>
            <Button variant="outline" className="h-9" disabled={exportBusy || !data} onClick={() => void handlePrint()}>
              <Printer className="me-2 h-4 w-4" />
              {t("examinationsResults.print")}
            </Button>
          </div>

          <div className="hidden print:block">
            <PrintLetterhead />
            <h2 className="text-lg font-bold">
              {data.exam.name} — {data.exam.className}
              {data.exam.sectionName
                ? ` · Section ${data.exam.sectionName}`
                : ""}
            </h2>
            <p className="text-sm text-muted-foreground">
              {data.exam.academicYear} · {new Date().toLocaleDateString()}
            </p>
          </div>
        </>
      )}

      {loading ? (
        <div className="flex justify-center rounded-2xl border bg-card py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : data ? (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-sm">
              <thead className="sticky top-0 bg-secondary/90 text-start text-xs text-muted-foreground backdrop-blur">
                <tr>
                  {showPosition && (
                    <th className="px-3 py-2.5 font-medium">{t("examinationsResults.rank")}</th>
                  )}
                  <th className="px-3 py-2.5 font-medium">{t("examinationsResults.studentId")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("examinationsResults.studentName")}</th>
                  {data.subjects.map((s) => (
                    <th key={s.subjectId} className="px-3 py-2.5 font-medium">
                      {s.name}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 font-medium">{t("examinationsResults.total")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("examinationsResults.average")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("examinationsResults.grade")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("examinationsResults.remark")}</th>
                  <th className="px-3 py-2.5 text-end font-medium print:hidden">
                    {t("examinationsResults.card")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr
                    key={r.studentId}
                    className={`border-t ${!r.complete ? "bg-amber-50/50" : ""}`}
                  >
                    {showPosition && (
                      <td className="px-3 py-2">
                        <RankBadge rank={rankByStudent.get(r.studentId)} />
                      </td>
                    )}
                    <td className="px-3 py-2 font-mono text-xs">
                      {r.studentCode}
                    </td>
                    <td className="px-3 py-2 font-medium">{r.studentName}</td>
                    {data.subjects.map((s) => (
                      <td key={s.subjectId} className="px-3 py-2 tabular-nums">
                        {editMode ? (
                          <Input
                            className="h-7 w-16 px-1 text-center text-xs"
                            value={markValue(
                              r.studentId,
                              s.subjectId,
                              r.subjectMarks[s.subjectId] ?? null,
                            )}
                            onChange={(e) =>
                              handleMarkDraft(
                                r.studentId,
                                s.subjectId,
                                e.target.value,
                              )
                            }
                          />
                        ) : (
                          (r.subjectMarks[s.subjectId] ?? "—")
                        )}
                      </td>
                    ))}
                    <td className="px-3 py-2 tabular-nums font-medium">
                      {r.totalObtained}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {r.average.toFixed(1)}
                    </td>
                    <td className="px-3 py-2 font-semibold">{r.grade}</td>
                    <td className="px-3 py-2">
                      <Badge
                        tone={
                          r.passed
                            ? "success"
                            : r.remark === "—"
                              ? "muted"
                              : "danger"
                        }
                      >
                        {r.remark}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-end print:hidden">
                      <button
                        type="button"
                        onClick={() => setCardStudentId(r.studentId)}
                        className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-secondary"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        {t("examinationsResults.view")}
                      </button>
                    </td>
                  </tr>
                ))}
                {visibleRows.length === 0 && (
                  <tr>
                    <td
                      colSpan={data.subjects.length + 7}
                      className="px-3 py-8 text-center text-muted-foreground"
                    >
                      {t("examinationsResults.noStudentsMatchTheCurrentFilter")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <p className="text-center text-muted-foreground">
          {t("examinationsResults.selectAnExamToViewResults")}
        </p>
      )}

      <Dialog
        open={!!cardData}
        onClose={() => setCardStudentId(null)}
        title={t("examinationsResults.examResultCard")}
        className="sm:max-w-3xl"
      >
        {cardData ? <ExamResultCard data={cardData} /> : null}
      </Dialog>

      <DocumentPreviewDialog
        open={!!sheetPreview}
        title="Results sheet preview"
        description={sheetPreview?.filename}
        blob={sheetPreview?.blob}
        onClose={() => setSheetPreview(null)}
        onDownload={() => {
          if (!sheetPreview) return;
          saveBlob(sheetPreview.blob, sheetPreview.filename);
          toast("PDF downloaded", "success");
        }}
      />
    </div>
  );
}

/** Class position. Top three get a medal tint; everyone else a plain number. */
function RankBadge({ rank }: { rank: number | undefined }) {
  if (!rank) return <span className="text-muted-foreground">—</span>;
  const medal =
    rank === 1
      ? "bg-amber-100 text-amber-800 ring-amber-300"
      : rank === 2
        ? "bg-slate-100 text-slate-700 ring-slate-300"
        : rank === 3
          ? "bg-orange-100 text-orange-800 ring-orange-300"
          : "";
  if (!medal) {
    return <span className="tabular-nums text-muted-foreground">{rank}</span>;
  }
  return (
    <span
      className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ring-1 ${medal}`}
    >
      {rank}
    </span>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone?: "success" | "warning";
}) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={`mt-1 text-2xl font-bold tabular-nums ${
          tone === "success"
            ? "text-emerald-600"
            : tone === "warning"
              ? "text-amber-600"
              : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}

/** The school's letterhead on the printed results page: its banner, or its logo and name. */
function PrintLetterhead() {
  const b = useSchoolBranding();
  if (b.headerImage) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={b.headerImage.url}
        alt=""
        className="mb-3 block w-full object-contain"
        style={b.headerImage.heightMm > 0 ? { height: `${b.headerImage.heightMm}mm` } : undefined}
      />
    );
  }
  return (
    <div className="mb-3 flex items-center gap-3 border-b-2 border-primary pb-2">
      {b.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={b.logoUrl} alt="" className="h-14 w-14 object-contain" />
      ) : null}
      <div>
        <p className="text-xl font-bold">{b.name}</p>
        {b.tagline ? <p className="text-xs text-muted-foreground">{b.tagline}</p> : null}
      </div>
    </div>
  );
}

/** 1 → "1st", 22 → "22nd"; 0 (no marks) → "—". */
function ordinal(n: number): string {
  if (!n) return "—";
  const t = n % 100;
  const suf = t >= 11 && t <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suf}`;
}
