"use client";


import { DivisionSelect } from "@/components/academics/division-select";
import { useOnDivisionChange } from "@/lib/academics/use-division";
import { useActiveDivision } from "@/lib/academics/use-division";
import { useT, type TranslationKey } from "@/lib/i18n/provider";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  GraduationCap,
  Layers,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { AcademicYearSelect } from "@/components/academics/academic-year-select";
import {
  apiListClasses,
  apiListSections,
  type ApiClass,
  type ApiSection,
} from "@/lib/academics/api";
import {
  ensureAcademicsLoaded,
  getAcademicsState,
  groupClassesByStructure,
  useAcademicsState,
  classNameInActiveDivision,
} from "@/lib/academics/store";
import { useAcademicYearSelect } from "@/lib/academics/year-select";
import {
  apiCreateExamsBulk,
  apiListExamGroups,
  apiPreviewExamCreation,
  type ExamCreationBulkBody,
  type ExamCreationPreview,
  type ExamCreationTarget,
} from "@/lib/examinations/api";
import { ApiError } from "@/lib/api";
import {
  EXAM_CATEGORIES,
  examTypeLabel,
  TERMS,
} from "@/lib/examinations/format";
import type { ExamType } from "@/lib/examinations/types";
import { refreshExaminations } from "@/lib/examinations/store";
import { loadTeacherMe } from "@/lib/teachers/session";
import type { TeacherMe } from "@/lib/teachers/api";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { compareNames } from "@ekulmis/shared";

const STEPS = [
  { id: "info", label: "examinationsExamCreationWizard.examInfo", icon: BookOpen },
  { id: "classes", label: "examinationsExamCreationWizard.classes", icon: GraduationCap },
  { id: "sections", label: "examinationsExamCreationWizard.sections", icon: Layers },
  { id: "preview", label: "examinationsExamCreationWizard.preview", icon: ClipboardList },
] as const;

type StepId = (typeof STEPS)[number]["id"];

interface ExamCreationWizardProps {
  /** Admin creates for whole school; teacher only for assigned classes. */
  mode?: "admin" | "teacher";
  /** Redirect after successful creation. */
  successHref?: string;
}

export function ExamCreationWizard({
  mode = "admin",
  successHref,
}: ExamCreationWizardProps) {
  const tr = useT();
  const router = useRouter();
  const isTeacher = mode === "teacher";
  const academics = useAcademicsState();
  const { year: academicYear, setYear: setAcademicYear } =
    useAcademicYearSelect("exam-wizard-year");

  const yearId = useMemo(
    () =>
      academics.academicYears.find((y) => y.name === academicYear)?.id ?? "",
    [academics.academicYears, academicYear],
  );
  const [teacherMe, setTeacherMe] = useState<TeacherMe | null>(null);
  const [classes, setClasses] = useState<ApiClass[]>([]);
  const [sections, setSections] = useState<ApiSection[]>([]);
  const [examGroups, setExamGroups] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [loadingData, setLoadingData] = useState(true);
  const [classesLoadedForYear, setClassesLoadedForYear] = useState("");

  const [category, setCategory] = useState("");
  const [name, setName] = useState("");
  const [examType, setExamType] = useState<ExamType>("TEACHER_ASSESSMENT");
  const [term, setTerm] = useState<string>(TERMS[0]);
  const [examGroupId, setExamGroupId] = useState("");
  const [maxMarks, setMaxMarks] = useState("100");
  const [weightPercent, setWeightPercent] = useState("100");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const [allClasses, setAllClasses] = useState(false);
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  /** Per-class section picks: classId -> section ids (empty = all sections) */
  const [sectionPicks, setSectionPicks] = useState<Record<string, string[]>>(
    {},
  );
  const [sectionModeAll, setSectionModeAll] = useState<Record<string, boolean>>(
    {},
  );

  /** Subjects left out of the exam for every class. */
  const [excludedEverywhere, setExcludedEverywhere] = useState<string[]>([]);
  /** Subjects left out per class/section: "classId|sectionId" -> subject ids. */
  const [excludedByTarget, setExcludedByTarget] = useState<Record<string, string[]>>({});

  const [preview, setPreview] = useState<ExamCreationPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [step, setStep] = useState<StepId>("info");

  const division = useActiveDivision();
  const classOptions = useMemo(() => {
    if (!isTeacher || !teacherMe) {
      return classes.filter((c) => classNameInActiveDivision(c.name));
    }
    const assigned = new Set(
      teacherMe.assignments
        .filter((a) => a.academicYearId === yearId || !yearId)
        .map((a) => a.classId),
    );
    return classes.filter((c) => assigned.has(c.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read through the store
  }, [classes, isTeacher, teacherMe, yearId, division]);
  useOnDivisionChange(() => setSelectedClassIds([]));
  const classGroups = useMemo(
    () =>
      groupClassesByStructure(
        classOptions,
        (c) => c.name,
        academicYear,
        tr("common.defaultGrades"),
      ),
    [classOptions, academicYear, tr],
  );

  const sectionsByClass = useMemo(() => {
    const m = new Map<string, ApiSection[]>();
    for (const s of sections) {
      const list = m.get(s.classId) ?? [];
      list.push(s);
      m.set(s.classId, list);
    }
    return m;
  }, [sections]);

  useEffect(() => {
    void ensureAcademicsLoaded();
  }, []);

  useEffect(() => {
    void (async () => {
      setLoadingData(true);
      try {
        await ensureAcademicsLoaded();
        const resolvedYearId =
          getAcademicsState().academicYears.find((y) => y.name === academicYear)
            ?.id ?? "";
        if (!resolvedYearId) return;

        if (isTeacher) {
          const me = await loadTeacherMe();
          setTeacherMe(me);
        }
        const [cls, sec] = await Promise.all([
          apiListClasses(resolvedYearId),
          apiListSections(),
        ]);
        setClasses(cls.filter((c) => c.status === "ACTIVE"));
        setSections(sec.filter((s) => s.status === "ACTIVE"));
        const groups = await apiListExamGroups(resolvedYearId);
        setExamGroups(groups.map((g) => ({ id: g.id, name: g.name })));
        setClassesLoadedForYear(resolvedYearId);
      } catch {
        toast("Could not load academic data", "error");
      } finally {
        setLoadingData(false);
      }
    })();
  }, [academicYear, isTeacher]);

  useEffect(() => {
    if (category && !name) setName(category);
  }, [category, name]);

  const selectedClasses = useMemo(
    () =>
      allClasses
        ? classOptions
        : classOptions.filter((c) => selectedClassIds.includes(c.id)),
    [allClasses, classOptions, selectedClassIds],
  );

  const buildTargets = useCallback((): ExamCreationTarget[] => {
    const targets: ExamCreationTarget[] = [];
    for (const cls of selectedClasses) {
      const classSections = sectionsByClass.get(cls.id) ?? [];
      if (!cls.hasSections || classSections.length === 0) {
        targets.push({ classId: cls.id, sectionId: null });
        continue;
      }
      const useAll = sectionModeAll[cls.id] ?? true;
      const picked = sectionPicks[cls.id] ?? [];
      const sectionIds = useAll
        ? classSections.map((s) => s.id)
        : picked.length > 0
          ? picked
          : classSections.map((s) => s.id);
      for (const sid of sectionIds) {
        targets.push({ classId: cls.id, sectionId: sid });
      }
    }
    return targets.map((t) => {
      const left = excludedByTarget[`${t.classId}|${t.sectionId ?? ""}`] ?? [];
      return left.length ? { ...t, excludedSubjectIds: left } : t;
    });
  }, [selectedClasses, sectionsByClass, sectionModeAll, sectionPicks, excludedByTarget]);

  const bulkBody = useMemo((): ExamCreationBulkBody | null => {
    if (!yearId || !name.trim()) return null;
    const targets = buildTargets();
    if (targets.length === 0) return null;
    return {
      name: name.trim(),
      academicYearId: yearId,
      examGroupId: examGroupId || null,
      examType,
      term,
      maxMarks: Number(maxMarks) || 100,
      weightPercent: Number(weightPercent) || 100,
      startDate,
      endDate,
      targets,
      ...(excludedEverywhere.length ? { excludedSubjectIds: excludedEverywhere } : {}),
    };
  }, [
    excludedEverywhere,
    yearId,
    name,
    examGroupId,
    examType,
    term,
    maxMarks,
    weightPercent,
    startDate,
    endDate,
    buildTargets,
  ]);

  function toggleClass(id: string) {
    setSelectedClassIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleSection(classId: string, sectionId: string) {
    setSectionPicks((prev) => {
      const cur = prev[classId] ?? [];
      const next = cur.includes(sectionId)
        ? cur.filter((x) => x !== sectionId)
        : [...cur, sectionId];
      return { ...prev, [classId]: next };
    });
  }

  function validateInfo(): string | null {
    if (!academicYear) return "Select an academic year.";
    if (!yearId) return "Academic year is still loading. Please wait a moment.";
    if (!name.trim()) return "Enter an exam name.";
    if (!startDate || !endDate) return "Start and end dates are required.";
    if (endDate < startDate) return "End date must be on or after start date.";
    const mm = Number(maxMarks);
    const wp = Number(weightPercent);
    if (!mm || mm <= 0) return "Maximum marks must be greater than zero.";
    if (!wp || wp < 1 || wp > 100) return "Weight must be between 1 and 100.";
    return null;
  }

  function validateClasses(): string | null {
    if (selectedClasses.length === 0) {
      return allClasses
        ? "No active classes found for this academic year."
        : "Select at least one class or choose All Classes.";
    }
    return null;
  }

  function previewErrorMessage(err: unknown): string {
    if (err instanceof ApiError) return err.message;
    if (err instanceof Error) return err.message;
    return "Preview failed";
  }

  async function loadPreview(quiet = false): Promise<boolean> {
    if (!bulkBody) {
      toast(
        "Could not build preview. Check academic year, dates, and class selections.",
        "error",
      );
      return false;
    }
    if (!quiet) setPreviewLoading(true);
    try {
      const res = await apiPreviewExamCreation(bulkBody);
      setPreview(res);
      return true;
    } catch (e) {
      setPreview(null);
      toast(previewErrorMessage(e), "error");
      return false;
    } finally {
      setPreviewLoading(false);
    }
  }

  async function goNext() {
    if (step === "info") {
      const err = validateInfo();
      if (err) return toast(err, "error");
      setStep("classes");
      return;
    }
    if (step === "classes") {
      const err = validateClasses();
      if (err) return toast(err, "error");
      setStep("sections");
      return;
    }
    if (step === "sections") {
      const ok = await loadPreview();
      if (ok) setStep("preview");
      return;
    }
  }

  // Leaving a subject out (or putting it back) redraws the preview from the
  // server, so what is shown is exactly what Create will make.
  useEffect(() => {
    if (step === "preview") void loadPreview(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excludedEverywhere, excludedByTarget]);

  function toggleEverywhere(subjectId: string) {
    setExcludedEverywhere((prev) =>
      prev.includes(subjectId) ? prev.filter((x) => x !== subjectId) : [...prev, subjectId],
    );
  }

  function toggleForTarget(key: string, subjectId: string) {
    setExcludedByTarget((prev) => {
      const cur = prev[key] ?? [];
      const next = cur.includes(subjectId)
        ? cur.filter((x) => x !== subjectId)
        : [...cur, subjectId];
      return { ...prev, [key]: next };
    });
  }

  /** Every subject that appears in any class of the preview, once. */
  const allPreviewSubjects = useMemo(() => {
    const m = new Map<string, string>();
    for (const inst of preview?.instances ?? []) {
      for (const x of [...inst.subjects, ...(inst.excludedSubjects ?? [])]) {
        if (!m.has(x.subjectId)) m.set(x.subjectId, x.subjectName);
      }
    }
    return [...m.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => compareNames(a.name, b.name));
  }, [preview]);

  function goBack() {
    const idx = STEPS.findIndex((s) => s.id === step);
    if (idx > 0) setStep(STEPS[idx - 1]!.id);
  }

  async function handleCreate() {
    if (!bulkBody || !preview?.canCreate) return;
    setSubmitting(true);
    try {
      const res = await apiCreateExamsBulk(bulkBody);
      await refreshExaminations();
      toast(`Created ${res.count} examination(s) in Draft status. Each class's exam sheet (PDF) is in Manage Exams → Sheet PDF.`, "success");
      const href =
        successHref ?? (isTeacher ? "/teacher-portal/exams" : "/examinations");
      router.push(href);
    } catch (e) {
      toast(previewErrorMessage(e), "error");
    } finally {
      setSubmitting(false);
    }
  }

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const waitingForYear = !!academicYear && !yearId;
  const waitingForClasses = !!yearId && classesLoadedForYear !== yearId;

  // Only the class/section/preview steps need the academic data. The info step
  // is pure form, so the wizard renders immediately (like every other page) and
  // the class data hydrates in the background — no full-screen "Loading…" gate.
  const dataReady = !loadingData && !waitingForYear && !waitingForClasses;
  const DataLoading = (
    <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {tr("examinationsExamCreationWizard.loadingClasses")}
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Step indicator */}
      <nav className="flex flex-wrap gap-2">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const active = s.id === step;
          const done = i < stepIndex;
          return (
            <div
              key={s.id}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors",
                active &&
                  "border-primary bg-primary/10 text-primary font-medium",
                done &&
                  !active &&
                  "border-emerald-500/40 bg-emerald-500/5 text-emerald-700",
                !active && !done && "text-muted-foreground",
              )}
            >
              {done ? (
                <Check className="h-4 w-4 text-emerald-600" />
              ) : (
                <Icon className="h-4 w-4" />
              )}
              {tr(s.label)}
            </div>
          );
        })}
      </nav>

      <div className="animate-fade-up rounded-2xl border bg-card p-6 shadow-sm">
        {step === "info" && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-semibold">{tr("examinationsExamCreationWizard.examInformation")}</h2>
              <p className="text-sm text-muted-foreground">
                {tr("examinationsExamCreationWizard.subjectsLoadAutomaticallyFromTeacherAssignments")}
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label required>{tr("examinationsExamCreationWizard.academicYear")}</Label>
                <AcademicYearSelect
                  className="mt-1.5"
                  value={academicYear}
                  onChange={setAcademicYear}
                />
              </div>
              <div>
                <Label>{tr("examinationsExamCreationWizard.categoryOptional")}</Label>
                <Select
                  className="mt-1.5"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">{tr("examinationsExamCreationWizard.customName")}</option>
                  {EXAM_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label required>{tr("examinationsExamCreationWizard.examName")}</Label>
                <Input
                  className="mt-1.5"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={tr("examinationsExamCreationWizard.eGMidTermExamination")}
                />
              </div>
              <div>
                <Label required>{tr("examinationsExamCreationWizard.examType")}</Label>
                <Select
                  className="mt-1.5"
                  value={examType}
                  onChange={(e) => setExamType(e.target.value as ExamType)}
                >
                  <option value="TEACHER_ASSESSMENT">
                    {examTypeLabel("TEACHER_ASSESSMENT")}
                  </option>
                  <option value="SCHOOL_IMPORT">
                    {examTypeLabel("SCHOOL_IMPORT")}
                  </option>
                </Select>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {examType === "SCHOOL_IMPORT"
                    ? "School uploads marks via Excel template."
                    : "Teachers enter marks manually or via Excel."}
                </p>
              </div>
              <div>
                <Label required>{tr("examinationsExamCreationWizard.term")}</Label>
                <Select
                  className="mt-1.5"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                >
                  {TERMS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>{tr("examinationsExamCreationWizard.examGroupOptional")}</Label>
                <Select
                  className="mt-1.5"
                  value={examGroupId}
                  onChange={(e) => setExamGroupId(e.target.value)}
                >
                  <option value="">{tr("examinationsExamCreationWizard.none")}</option>
                  {examGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label required>{tr("examinationsExamCreationWizard.maximumMarks")}</Label>
                <Input
                  className="mt-1.5"
                  type="number"
                  min={1}
                  value={maxMarks}
                  onChange={(e) => setMaxMarks(e.target.value)}
                />
              </div>
              <div>
                <Label required>{tr("examinationsExamCreationWizard.weight")}</Label>
                <Input
                  className="mt-1.5"
                  type="number"
                  min={1}
                  max={100}
                  value={weightPercent}
                  onChange={(e) => setWeightPercent(e.target.value)}
                />
              </div>
              <div>
                <Label required>{tr("examinationsExamCreationWizard.startDate")}</Label>
                <Input
                  className="mt-1.5"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <div>
                <Label required>{tr("examinationsExamCreationWizard.endDate")}</Label>
                <Input
                  className="mt-1.5"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}

        {step === "classes" && !dataReady && DataLoading}
        {step === "classes" && dataReady && (
          <div className="space-y-5">
            {!isTeacher && <DivisionSelect className="max-w-xs" />}
            <div>
              <h2 className="text-lg font-semibold">{tr("examinationsExamCreationWizard.classSelection")}</h2>
              <p className="text-sm text-muted-foreground">
                {tr("examinationsExamCreationWizard.chooseAllClassesOrSelectSpecific")}
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border bg-muted/30 p-4">
              <input
                type="checkbox"
                checked={allClasses}
                onChange={(e) => {
                  setAllClasses(e.target.checked);
                  if (e.target.checked) setSelectedClassIds([]);
                }}
                className="h-4 w-4 rounded"
              />
              <div>
                <p className="font-medium">{tr("examinationsExamCreationWizard.allClasses")}</p>
                <p className="text-xs text-muted-foreground">
                  {tr("examinationsExamCreationWizard.everyActiveClassIn")} {academicYear} {tr("examinationsExamCreationWizard.participates")}
                </p>
              </div>
            </label>
            {!allClasses && (
              <div className="space-y-4">
                {classGroups.map((g) => (
                  <div key={g.label ?? "__flat"}>
                    {g.label !== null && (
                      <p className="mb-2 text-xs font-medium text-muted-foreground">{g.label}</p>
                    )}
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {g.items.map((c) => {
                        const on = selectedClassIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => toggleClass(c.id)}
                            className={cn(
                              "rounded-xl border p-4 text-start transition-all",
                              on
                                ? "border-primary bg-primary/10 ring-2 ring-primary/20"
                                : "hover:bg-muted/50",
                            )}
                          >
                            <p className="font-semibold">{c.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {c.hasSections ? "Has sections" : "No sections"}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {classOptions.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {tr("examinationsExamCreationWizard.noClassesAvailableForThisYear")}
              </p>
            )}
          </div>
        )}

        {step === "sections" && !dataReady && DataLoading}
        {step === "sections" && dataReady && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-semibold">{tr("examinationsExamCreationWizard.sectionSelection")}</h2>
              <p className="text-sm text-muted-foreground">
                {tr("examinationsExamCreationWizard.forEachClassWithSectionsChoose")}
              </p>
            </div>
            {selectedClasses.map((cls) => {
              const classSections = sectionsByClass.get(cls.id) ?? [];
              if (!cls.hasSections || classSections.length === 0) {
                return (
                  <div
                    key={cls.id}
                    className="rounded-xl border bg-muted/20 px-4 py-3 text-sm"
                  >
                    <span className="font-medium">{cls.name}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      {tr("examinationsExamCreationWizard.noSectionsOneExamForWhole")}
                    </span>
                  </div>
                );
              }
              const allSec = sectionModeAll[cls.id] ?? true;
              return (
                <div key={cls.id} className="rounded-xl border p-4">
                  <p className="mb-3 font-semibold">{cls.name}</p>
                  <label className="mb-3 flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      checked={allSec}
                      onChange={() =>
                        setSectionModeAll((p) => ({ ...p, [cls.id]: true }))
                      }
                    />
                    {tr("examinationsExamCreationWizard.allSections")}
                  </label>
                  <label className="mb-3 flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      checked={!allSec}
                      onChange={() =>
                        setSectionModeAll((p) => ({ ...p, [cls.id]: false }))
                      }
                    />
                    {tr("examinationsExamCreationWizard.specificSections")}
                  </label>
                  {!allSec && (
                    <div className="flex flex-wrap gap-2">
                      {classSections.map((s) => {
                        const on = (sectionPicks[cls.id] ?? []).includes(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => toggleSection(cls.id, s.id)}
                            className={cn(
                              "rounded-lg border px-3 py-1.5 text-sm",
                              on
                                ? "border-primary bg-primary/10 text-primary"
                                : "hover:bg-muted/50",
                            )}
                          >
                            {tr("examinationsExamCreationWizard.section")} {s.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {step === "preview" && (
          <div className="space-y-5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              <h2 className="text-lg font-semibold">{tr("examinationsExamCreationWizard.previewConfirm")}</h2>
            </div>
            {previewLoading ? (
              <p className="text-muted-foreground">{tr("examinationsExamCreationWizard.buildingPreview")}</p>
            ) : preview ? (
              <>
                <div className="grid gap-3 rounded-xl bg-muted/30 p-4 text-sm sm:grid-cols-2">
                  <PreviewRow
                    label={tr("examinationsExamCreationWizard.academicYear")}
                    value={preview.academicYear}
                  />
                  <PreviewRow label={tr("examinationsExamCreationWizard.examName")} value={preview.name} />
                  <PreviewRow
                    label={tr("examinationsExamCreationWizard.examType")}
                    value={examTypeLabel(preview.examType)}
                  />
                  <PreviewRow label={tr("examinationsExamCreationWizard.term")} value={preview.term} />
                  <PreviewRow
                    label={tr("examinationsExamCreationWizard.maximumMarks")}
                    value={String(preview.maxMarks)}
                  />
                  <PreviewRow
                    label={tr("examinationsExamCreationWizard.weight")}
                    value={`${preview.weightPercent}%`}
                  />
                  <PreviewRow label={tr("examinationsExamCreationWizard.start")} value={preview.startDate} />
                  <PreviewRow label={tr("examinationsExamCreationWizard.end")} value={preview.endDate} />
                  <PreviewRow
                    label={tr("examinationsExamCreationWizard.examsToCreate")}
                    value={String(preview.creatableCount)}
                  />
                  <PreviewRow
                    label={tr("examinationsExamCreationWizard.estStudents")}
                    value={String(preview.totalStudents)}
                  />
                  <PreviewRow
                    label={tr("examinationsExamCreationWizard.assignedSubjects")}
                    value={String(preview.subjectCount)}
                  />
                </div>
                {allPreviewSubjects.length > 0 && (
                  <div className="space-y-2 rounded-xl border p-4">
                    <p className="font-medium">
                      {tr("examinationsExamCreationWizard.excludeSubjectsTitle")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tr("examinationsExamCreationWizard.excludeSubjectsHelp")}
                    </p>
                    <p className="pt-1 text-xs font-medium text-muted-foreground">
                      {tr("examinationsExamCreationWizard.excludeAllClasses")}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {allPreviewSubjects.map((x) => (
                        <SubjectChip
                          key={x.id}
                          name={x.name}
                          leftOut={excludedEverywhere.includes(x.id)}
                          onClick={() => toggleEverywhere(x.id)}
                          leftOutLabel={tr("examinationsExamCreationWizard.subjectLeftOut")}
                        />
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-3">
                  {preview.instances.map((inst, i) => (
                    <div
                      key={`${inst.classId}-${inst.sectionId}-${i}`}
                      className={cn(
                        "rounded-xl border p-4",
                        inst.skipped || inst.duplicate
                          ? "border-amber-500/40 bg-amber-500/5"
                          : "bg-card",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium">
                          {inst.className}
                          {inst.sectionName ? ` · ${inst.sectionName}` : ""}
                        </p>
                        <span className="text-xs text-muted-foreground">
                          {inst.studentCount} {tr("examinationsExamCreationWizard.students")}
                        </span>
                      </div>
                      {inst.skipReason && (
                        <p className="mt-1 text-xs text-amber-700">
                          {inst.skipReason}
                        </p>
                      )}
                      {(inst.subjects.length > 0 ||
                        (inst.excludedSubjects?.length ?? 0) > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {[...inst.subjects, ...(inst.excludedSubjects ?? [])].map((sub) => {
                            const key = `${inst.classId}|${inst.sectionId ?? ""}`;
                            const everywhere = excludedEverywhere.includes(sub.subjectId);
                            const leftOut =
                              everywhere ||
                              (excludedByTarget[key] ?? []).includes(sub.subjectId);
                            return (
                              <SubjectChip
                                key={sub.subjectId}
                                name={`${sub.subjectName}${sub.teacherName ? ` (${sub.teacherName})` : ""}`}
                                leftOut={leftOut}
                                disabled={everywhere}
                                onClick={() => toggleForTarget(key, sub.subjectId)}
                                leftOutLabel={tr("examinationsExamCreationWizard.subjectLeftOut")}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {!preview.canCreate && (
                  <p className="text-sm text-destructive">
                    {tr("examinationsExamCreationWizard.noValidExamsToCreateResolve")}
                  </p>
                )}
              </>
            ) : (
              <div className="space-y-3 text-muted-foreground">
                <p>
                  {tr("examinationsExamCreationWizard.couldNotLoadPreviewGoBack")}
                </p>
                <Button
                  variant="outline"
                  className="h-8 px-3 text-xs"
                  onClick={() => void loadPreview()}
                >
                  {tr("examinationsExamCreationWizard.retryPreview")}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky actions */}
      <div className="sticky bottom-4 flex items-center justify-between gap-3 rounded-xl border bg-card/95 p-4 shadow-lg backdrop-blur">
        <Button
          variant="outline"
          onClick={goBack}
          disabled={stepIndex === 0 || submitting}
        >
          <ChevronLeft className="me-1 h-4 w-4" />
          {tr("examinationsExamCreationWizard.back")}
        </Button>
        {step !== "preview" ? (
          <Button onClick={() => void goNext()}>
            {tr("examinationsExamCreationWizard.next")}
            <ChevronRight className="ms-1 h-4 w-4" />
          </Button>
        ) : (
          <Button
            onClick={() => void handleCreate()}
            disabled={!preview?.canCreate || submitting}
          >
            {submitting ? "Creating…" : "Create Exam"}
          </Button>
        )}
      </div>
    </div>
  );
}

function SubjectChip({
  name,
  leftOut,
  disabled,
  onClick,
  leftOutLabel,
}: {
  name: string;
  leftOut: boolean;
  disabled?: boolean;
  onClick: () => void;
  leftOutLabel: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={!leftOut}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
        leftOut
          ? "border-dashed border-rose-400/60 bg-rose-500/5 text-rose-600 line-through dark:text-rose-400"
          : "border-primary/30 bg-primary/10 text-primary hover:bg-primary/20",
        disabled && "cursor-not-allowed opacity-70",
      )}
    >
      {leftOut ? null : <Check className="h-3 w-3" />}
      {name}
      {leftOut && <span className="no-underline">· {leftOutLabel}</span>}
    </button>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium">{value}</p>
    </div>
  );
}
