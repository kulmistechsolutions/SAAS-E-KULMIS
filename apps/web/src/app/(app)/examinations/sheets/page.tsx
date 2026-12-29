"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FileDown, FileSpreadsheet, FileText, Loader2, Printer } from "lucide-react";
import { AcademicYearSelect } from "@/components/academics/academic-year-select";
import { DivisionField } from "@/components/academics/division-select";
import { ExamNavBar } from "@/components/examinations/widgets";
import { Button } from "@/components/ui/button";
import { PdfPages } from "@/components/ui/pdf-pages";
import { Select } from "@/components/ui/select";
import { classesForYear, useAcademicsState } from "@/lib/academics/store";
import { useAcademicYearSelect } from "@/lib/academics/year-select";
import {
  MAX_SHEETS,
  apiSheetSeats,
  apiSubjectSheets,
  firstSheets,
  sheetGroups,
  type Seat,
  type SheetRequest,
} from "@/lib/examinations/sheets";
import { useExaminationsState } from "@/lib/examinations/store";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";
import { useHydrated } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";
import { compareNames } from "@ekulmis/shared";

const PREVIEW = 3;
const fill = (text: string, values: Record<string, number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v.toLocaleString()), text);
/** Today where the user sits, not in UTC. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Blank mark sheets to print: one clean page for each class and subject
 * chosen, all of them in one PDF or Word file.
 */
export default function ExamSheetsPage() {
  const t = useT();
  const mounted = useHydrated();
  const academics = useAcademicsState();
  const { exams } = useExaminationsState();
  const { year, setYear } = useAcademicYearSelect();
  const [examKey, setExamKey] = useState("");
  const [groupsOn, setGroupsOn] = useState<Set<string>>(new Set());
  /** null: every subject, also those of a class ticked later. */
  const [subjectsOn, setSubjectsOn] = useState<Set<string> | null>(null);
  const [remarks, setRemarks] = useState(true);
  const [signatures, setSignatures] = useState(true);
  const [seats, setSeats] = useState<Seat[] | null>(null);
  const [seatsFailed, setSeatsFailed] = useState(false);
  const [busy, setBusy] = useState<"" | "print" | "pdf" | "docx">("");
  const [preview, setPreview] = useState<Blob | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const loadSeats = useCallback(async () => {
    setSeatsFailed(false);
    try {
      setSeats(await apiSheetSeats());
    } catch {
      setSeatsFailed(true);
    }
  }, []);
  useEffect(() => {
    if (mounted) void loadSeats();
  }, [mounted, loadSeats]);

  // The same exam is made once per class; here it is one choice.
  const keyOf = (e: { name: string; term: string }) => `${e.name}|${e.term}`;
  const yearExams = useMemo(() => exams.filter((e) => e.academicYear === year), [exams, year]);
  const examChoices = useMemo(
    () => [...new Map(yearExams.map((e) => [keyOf(e), e])).entries()],
    [yearExams],
  );
  const examOn = examChoices.some(([k]) => k === examKey) ? examKey : "";

  const groups = useMemo(
    () =>
      mounted && year
        ? sheetGroups({
            classes: classesForYear(year),
            sections: academics.sections,
            subjects: academics.subjects,
            classSubjects: academics.classSubjects,
            seats,
            exams: examOn ? yearExams.filter((e) => keyOf(e) === examOn) : null,
          })
        : [],
    [mounted, year, academics, seats, yearExams, examOn],
  );

  // What is ticked but no longer listed (another year, division or exam) does not count.
  const chosen = groups.filter((g) => groupsOn.has(g.key));
  const subjects = [...new Set(chosen.flatMap((g) => g.subjects))].sort(compareNames);
  const isOn = (s: string) => subjectsOn === null || subjectsOn.has(s);
  const items: SheetRequest["items"] = chosen
    .map((g) => ({
      classId: g.classId,
      ...(g.sectionId === undefined ? {} : { sectionId: g.sectionId }),
      ...(g.examId ? { examId: g.examId } : {}),
      subjects: g.subjects.filter(isOn),
    }))
    .filter((i) => i.subjects.length > 0);
  const count = items.reduce((a, i) => a + i.subjects.length, 0);
  const allGroups = groups.length > 0 && chosen.length === groups.length;
  const allSubjects = subjects.length > 0 && subjects.every(isOn);
  const blocked = count === 0 || count > MAX_SHEETS || busy !== "";

  // The preview follows the choices by itself, a moment after the last one.
  const looked = JSON.stringify({ remarks, signatures, items: firstSheets(items, PREVIEW) });
  useEffect(() => {
    const ask = JSON.parse(looked) as Pick<SheetRequest, "remarks" | "signatures" | "items">;
    setPreviewFailed(false);
    if (ask.items.length === 0) {
      setPreview(null);
      setDrawing(false);
      return;
    }
    let current = true;
    setDrawing(true);
    const wait = setTimeout(() => {
      apiSubjectSheets({ format: "pdf", date: today(), ...ask })
        .then(({ blob }) => current && setPreview(blob))
        .catch(() => current && setPreviewFailed(true))
        .finally(() => current && setDrawing(false));
    }, 500);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [looked, attempt]);

  const toggleGroup = (key: string) =>
    setGroupsOn((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const toggleSubject = (s: string) =>
    setSubjectsOn((prev) => {
      const next = new Set(prev ?? subjects);
      if (!next.delete(s)) next.add(s);
      return next;
    });

  async function run(action: "print" | "pdf" | "docx") {
    // Opened during the click itself; a browser blocks it once we have waited.
    const tab = action === "print" ? window.open("", "_blank") : null;
    if (action === "print" && !tab) return toast(t("examinationsSheets.popup"), "error");
    setBusy(action);
    try {
      const { blob, name } = await apiSubjectSheets({
        format: action === "docx" ? "docx" : "pdf",
        date: today(),
        remarks,
        signatures,
        items,
      });
      const url = URL.createObjectURL(blob);
      if (tab) {
        tab.location.href = url;
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast(t("examinationsSheets.downloaded"), "success");
      }
      setTimeout(() => URL.revokeObjectURL(url), tab ? 600_000 : 5_000);
    } catch (e) {
      tab?.close();
      toast((e instanceof Error && e.message) || t("examinationsSheets.failed"), "error");
    } finally {
      setBusy("");
    }
  }

  if (!mounted) return null;

  const icon = (action: typeof busy, Icon: typeof Printer) =>
    busy === action ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Icon className="me-2 h-4 w-4" />;
  const label = "mb-1 block text-xs font-medium text-muted-foreground";
  const tick = (on: boolean) =>
    cn(
      "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors",
      on ? "border-primary/50 bg-primary/5" : "hover:bg-muted/60",
    );
  const box = "h-4 w-4 shrink-0 accent-[hsl(var(--primary))]";

  return (
    <div className="space-y-6 pb-24">
      <div className="flex items-center gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <FileSpreadsheet className="h-7 w-7" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t("examinationsSheets.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("examinationsSheets.subtitle")}</p>
        </div>
      </div>

      <ExamNavBar />

      <div className="grid gap-3 rounded-2xl border bg-card p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <span className={label}>{t("examinationsSheets.academicYear")}</span>
          <AcademicYearSelect value={year} onChange={setYear} />
        </div>
        <DivisionField />
        <label>
          <span className={label}>{t("examinationsSheets.exam")}</span>
          <Select value={examOn} onChange={(e) => setExamKey(e.target.value)}>
            <option value="">{t("examinationsSheets.noExam")}</option>
            {examChoices.map(([k, e]) => (
              <option key={k} value={k}>
                {e.name}
                {e.term ? ` — ${e.term}` : ""}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {seatsFailed && (
        <p className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          {t("examinationsSheets.seatsFailed")}
          <button type="button" className="font-semibold underline" onClick={() => void loadSeats()}>
            {t("examinationsSheets.retry")}
          </button>
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-6">
          <Panel
            title={`${t("examinationsSheets.classes")} (${chosen.length}/${groups.length})`}
            action={allGroups ? t("examinationsSheets.clearAll") : t("examinationsSheets.selectAll")}
            onAction={() => setGroupsOn(allGroups ? new Set() : new Set(groups.map((g) => g.key)))}
            empty={
              groups.length > 0
                ? ""
                : academics.academicYears.length === 0
                  ? t("academicsAcademicYearSelect.loading")
                  : t("examinationsSheets.noClasses")
            }
          >
            {groups.map((g) => (
              <label key={g.key} className={tick(groupsOn.has(g.key))}>
                <input type="checkbox" className={box} checked={groupsOn.has(g.key)} onChange={() => toggleGroup(g.key)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium" title={g.className} dir="auto">
                    {g.className}
                    {g.sectionName ? ` — ${g.sectionName}` : ""}
                    {g.sectionId === null ? ` — ${t("examinationsSheets.noSection")}` : ""}
                  </span>
                  {g.students !== null && (
                    <span className="block text-xs text-muted-foreground">
                      {fill(t("examinationsSheets.students"), { n: g.students })}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </Panel>

          <Panel
            title={`${t("examinationsSheets.subjects")} (${subjects.filter(isOn).length}/${subjects.length})`}
            action={allSubjects ? t("examinationsSheets.clearAll") : t("examinationsSheets.selectAll")}
            onAction={() => setSubjectsOn(allSubjects ? new Set() : null)}
            empty={
              chosen.length === 0
                ? t("examinationsSheets.chooseClass")
                : subjects.length === 0
                  ? t("examinationsSheets.noSubjects")
                  : ""
            }
          >
            {subjects.map((s) => (
              <label key={s} className={tick(isOn(s))}>
                <input type="checkbox" className={box} checked={isOn(s)} onChange={() => toggleSubject(s)} />
                <span className="min-w-0 truncate font-medium" title={s} dir="auto">
                  {s}
                </span>
              </label>
            ))}
          </Panel>

          <div className="rounded-2xl border bg-card p-4 shadow-sm">
            <h2 className="mb-3 font-semibold">{t("examinationsSheets.options")}</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className={tick(remarks)}>
                <input type="checkbox" className={box} checked={remarks} onChange={(e) => setRemarks(e.target.checked)} />
                {t("examinationsSheets.remarks")}
              </label>
              <label className={tick(signatures)}>
                <input
                  type="checkbox"
                  className={box}
                  checked={signatures}
                  onChange={(e) => setSignatures(e.target.checked)}
                />
                {t("examinationsSheets.signatures")}
              </label>
            </div>
          </div>
        </div>

        <section className="rounded-2xl border bg-card p-4 shadow-sm lg:sticky lg:top-4">
          <div className="mb-3 flex min-h-6 items-center justify-between gap-3">
            <h2 className="font-semibold">{t("examinationsSheets.preview")}</h2>
            {drawing ? (
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            ) : (
              preview &&
              count > PREVIEW && (
                <span className="text-end text-xs text-muted-foreground">
                  {fill(t("examinationsSheets.previewFirst"), { n: PREVIEW, total: count })}
                </span>
              )
            )}
          </div>
          {previewFailed ? (
            <div className="rounded-xl border border-dashed px-4 py-16 text-center text-sm text-muted-foreground">
              {t("examinationsSheets.failed")}{" "}
              <button
                type="button"
                className="font-semibold text-primary underline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {t("examinationsSheets.retry")}
              </button>
            </div>
          ) : count === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-20 text-center text-sm text-muted-foreground">
              <FileText className="h-10 w-10 opacity-40" />
              {t("examinationsSheets.previewEmpty")}
            </div>
          ) : (
            <PdfPages blob={preview} className="h-[70vh] lg:h-[calc(100vh-14rem)]" />
          )}
        </section>
      </div>

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3 shadow-lg sm:px-5">
        <p
          className={cn(
            "min-w-[180px] flex-1 text-sm",
            count > MAX_SHEETS ? "text-destructive" : count ? "font-semibold" : "text-muted-foreground",
          )}
        >
          {count === 0
            ? t("examinationsSheets.nothingChosen")
            : count > MAX_SHEETS
              ? fill(t("examinationsSheets.tooMany"), { n: MAX_SHEETS })
              : fill(t("examinationsSheets.sheetCount"), { n: count })}
        </p>
        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
          <Button variant="outline" disabled={blocked} onClick={() => void run("print")}>
            {icon("print", Printer)}
            {t("examinationsSheets.print")}
          </Button>
          <Button variant="outline" disabled={blocked} onClick={() => void run("docx")}>
            {icon("docx", FileText)}
            Word
          </Button>
          <Button disabled={blocked} onClick={() => void run("pdf")}>
            {icon("pdf", FileDown)}
            PDF
          </Button>
        </div>
      </div>
    </div>
  );
}

function Panel({
  title,
  action,
  onAction,
  empty,
  children,
}: {
  title: string;
  action: string;
  onAction: () => void;
  empty: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {!empty && (
          <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={onAction}>
            {action}
          </button>
        )}
      </div>
      {empty ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="grid max-h-[26rem] gap-2 overflow-y-auto p-0.5 scrollbar-slim sm:grid-cols-2">{children}</div>
      )}
    </section>
  );
}
