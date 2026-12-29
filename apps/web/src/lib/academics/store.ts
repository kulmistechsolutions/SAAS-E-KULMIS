"use client";

import { useSyncExternalStore } from "react";
import { getState as getStudentsState } from "@/lib/students/store";
import { getTeachersState } from "@/lib/teachers/store";
import { ApiError } from "@/lib/api";
import {
  apiActivateYear,
  apiCreateClass,
  apiCreateClassSubject,
  apiCreateSection,
  apiCreateSubject,
  apiCreateYear,
  apiDeleteClass,
  apiDeleteClassSubject,
  apiDeleteSection,
  apiDeleteSubject,
  apiListClasses,
  apiListClassSubjects,
  apiListSections,
  apiListSubjects,
  apiListYears,
  apiUpdateClass,
  apiUpdateSection,
  apiUpdateSubject,
  apiUpdateYear,
} from "./api";
import {
  apiGetStructureSettings,
  apiStructureTree,
  type StructureTree,
} from "./structure-api";
import { apiListDivisions } from "./divisions-api";
import type {
  AcademicsDashboardSummary,
  AcademicsState,
  AcademicYear,
  AcademicYearInput,
  ClassInput,
  ClassRow,
  ClassStatistics,
  Division,
  SchoolClass,
  Section,
  SectionInput,
  SectionRow,
  SectionStatistics,
  Subject,
  SubjectInput,
  SubjectRow,
} from "./types";
import { compareNames } from "@ekulmis/shared";

const EMPTY: AcademicsState = {
  academicYears: [],
  classes: [],
  sections: [],
  subjects: [],
  classSubjects: [],
  audit: [],
  classSeq: 0,
  sectionSeq: 0,
  subjectSeq: 0,
  yearSeq: 0,
  structureTrees: {},
  hideDefaultGrades: false,
  customStructureEnabled: false,
  divisions: [],
  activeDivisionId: null,
};

let state: AcademicsState | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  listeners.forEach((l) => l());
}

function setState(next: AcademicsState) {
  state = next;
  emit();
}

/**
 * The one refresh in flight, shared by everyone who asks while it runs. A page
 * mounts several widgets that each ask for the structure; without this each
 * one fetched all seven lists again, five rounds deep before the page's own
 * data was even requested.
 */
let inFlight: Promise<void> | null = null;
/** A refresh asked for while one runs: it may follow a save, so it must see it. */
let queued: Promise<void> | null = null;
/** At least one refresh has completed — an empty school is still "loaded". */
let fetchedOnce = false;

/** Fetch the full academic structure from the API and map it to the UI shape. */
export function refreshAcademics(): Promise<void> {
  if (inFlight) {
    // One follow-up for everyone who asked meanwhile, never one each.
    queued ??= inFlight.then(() => {
      queued = null;
      return refreshAcademics();
    });
    return queued;
  }
  inFlight = doRefreshAcademics().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function doRefreshAcademics(): Promise<void> {
  try {
    const years = await apiListYears();

    const [classes, sections, subjects, classSubjects, structureTreesByYearId, structureSettings, divisions] =
      await Promise.all([
        apiListClasses(),
        apiListSections(),
        apiListSubjects(),
        apiListClassSubjects(),
        // Empty {levels:[], ungrouped:[...]} for a school that never turned the
        // custom structure on — always safe to fetch, never errors.
        Promise.all(
          years.map((y) =>
            apiStructureTree(y.id).catch(
              (): StructureTree => ({ levels: [], ungrouped: [] }),
            ),
          ),
        ),
        apiGetStructureSettings().catch(() => null),
        // A failed load keeps the list already held: dropping it would turn a
        // screen narrowed to one waax into the whole school without a word.
        apiListDivisions().catch(() => state?.divisions ?? []),
      ]);

    const yearName = new Map(years.map((y) => [y.id, y.name]));
    const classYearName = new Map(
      classes.map((c) => [c.id, yearName.get(c.academicYearId) ?? ""]),
    );

    const mapped: AcademicsState = {
      academicYears: years.map((y) => ({
        id: y.id,
        name: y.name,
        startDate: y.startDate ? y.startDate.slice(0, 10) : "",
        endDate: y.endDate ? y.endDate.slice(0, 10) : "",
        status: y.isActive ? "ACTIVE" : "CLOSED",
      })),
      classes: classes.map((c) => ({
        id: c.id,
        name: c.name,
        academicYear: yearName.get(c.academicYearId) ?? "",
        orderIndex: c.orderIndex ?? 0,
        hasSections: c.hasSections,
        status: c.status,
        notes: c.notes,
        divisionId: c.divisionId ?? null,
        createdAt: c.createdAt,
      })),
      sections: sections.map((s) => ({
        id: s.id,
        name: s.name,
        classId: s.classId,
        academicYear: classYearName.get(s.classId) ?? "",
        status: s.status,
        createdAt: s.createdAt,
      })),
      subjects: subjects.map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        status: s.status,
        createdAt: s.createdAt,
      })),
      classSubjects: classSubjects.map((cs) => ({
        id: cs.id,
        academicYear: yearName.get(cs.academicYearId) ?? "",
        classId: cs.classId,
        sectionId: cs.sectionId,
        subjectId: cs.subjectId,
      })),
      audit: state?.audit ?? [],
      classSeq: 0,
      sectionSeq: 0,
      subjectSeq: 0,
      yearSeq: 0,
      structureTrees: Object.fromEntries(
        years.map((y, i) => [y.name, structureTreesByYearId[i]!]),
      ),
      hideDefaultGrades: structureSettings?.hideDefaultGrades ?? false,
      customStructureEnabled: structureSettings?.customStructureEnabled ?? false,
      divisions,
      activeDivisionId: validDivision(readChosenDivision(), divisions),
    };
    fetchedOnce = true;
    setState(mapped);
  } catch {
    /* keep existing cache; pages surface load errors via empty state */
  }
}

function ensure(): AcademicsState {
  if (state) return state;
  if (typeof window === "undefined") return EMPTY;
  state = EMPTY;
  if (!loaded) {
    loaded = true;
    void refreshAcademics();
  }
  return state;
}

export function getAcademicsState(): AcademicsState {
  return ensure();
}

export function useAcademicsState(): AcademicsState {
  return useSyncExternalStore(subscribe, getAcademicsState, () => EMPTY);
}

export function resetAcademics() {
  void refreshAcademics();
}

// ---------- Divisions (waaxyo) ----------

const DIVISION_KEY = "ekulmis_active_division_v1";

function readChosenDivision(): string | null {
  if (typeof window === "undefined") return null;
  // A choice an administrator left in this browser must not narrow what a
  // teacher, parent or student sees in their own portal.
  if (/^\/[a-z]+-portal(\/|$)/.test(window.location.pathname)) return null;
  try {
    return localStorage.getItem(DIVISION_KEY);
  } catch {
    return null;
  }
}

/** A division since removed or switched off is no division at all. */
function validDivision(id: string | null, divisions: Division[]): string | null {
  return id && divisions.some((d) => d.id === id && d.status === "ACTIVE") ? id : null;
}

/**
 * Work in one division, or (null) in the whole school. One choice shared by
 * every screen, so it does not have to be made again on each page.
 */
export function setActiveDivision(id: string | null): void {
  const s = ensure();
  const next = validDivision(id, s.divisions);
  try {
    if (next) localStorage.setItem(DIVISION_KEY, next);
    else localStorage.removeItem(DIVISION_KEY);
  } catch {
    /* private window: the choice lasts for this tab */
  }
  if (next === s.activeDivisionId) return;
  // A new `classes` array as well as the id: every class picker already
  // recomputes when the classes change, so they all narrow at once.
  setState({ ...s, activeDivisionId: next, classes: [...s.classes] });
}

/** On sign-out: the next person here starts with the whole school. */
export function forgetActiveDivision(): void {
  try {
    localStorage.removeItem(DIVISION_KEY);
  } catch {
    /* nothing was kept */
  }
  if (state?.activeDivisionId) setState({ ...state, activeDivisionId: null });
}

/** Read without starting a load: portals share these stores and have no waax. */
export function activeDivisionId(): string | null {
  return state?.activeDivisionId ?? null;
}

export function activeDivisionName(): string | null {
  const id = activeDivisionId();
  return id ? (state?.divisions.find((d) => d.id === id)?.name ?? null) : null;
}

/** The classes on show: one division's, or all of them when none is chosen. */
export function inActiveDivision(classes: SchoolClass[]): SchoolClass[] {
  const id = activeDivisionId();
  return id ? classes.filter((c) => c.divisionId === id) : classes;
}

let namesFor: { classes: SchoolClass[]; id: string; names: Set<string> } | null = null;

/** The division's class names, or null for the whole school. A name is in the
 *  same division every year, so records that carry only a name can be sorted. */
export function activeDivisionClassNames(): Set<string> | null {
  const id = activeDivisionId();
  if (!id || !state) return null;
  if (namesFor?.classes !== state.classes || namesFor.id !== id) {
    namesFor = {
      classes: state.classes,
      id,
      names: new Set(state.classes.filter((c) => c.divisionId === id).map((c) => c.name)),
    };
  }
  return namesFor.names;
}

export function classNameInActiveDivision(className: string | null | undefined): boolean {
  const names = activeDivisionClassNames();
  return !names || (!!className && names.has(className));
}

export function divisionIdOfClassName(className: string): string | null {
  return state?.classes.find((c) => c.name === className)?.divisionId ?? null;
}

/** The name to print for a class's division; empty where the school has none. */
export function divisionNameOfClass(className: string): string {
  const id = divisionIdOfClassName(className);
  return (id && state?.divisions.find((d) => d.id === id)?.name) || "";
}

/** The divisions in use; empty for a school that runs as one. */
export function activeDivisions(): Division[] {
  return state?.divisions.filter((d) => d.status === "ACTIVE") ?? [];
}

/** Id of the division in use that a class belongs to, or "" when it is in none. */
export function divisionInUseOfClass(className: string): string {
  const id = divisionIdOfClassName(className);
  return activeDivisions().some((d) => d.id === id) ? id! : "";
}

/** `divisionId=…` for a request, or nothing when the whole school is on show. */
export function withDivision(params: URLSearchParams): URLSearchParams {
  const id = activeDivisionId();
  if (id) params.set("divisionId", id);
  return params;
}

export function subscribeAcademics(cb: () => void): () => void {
  return subscribe(cb);
}

function logAudit(action: string, detail?: string, user = "Admin User", role = "ADMINISTRATOR") {
  const s = ensure();
  setState({
    ...s,
    audit: [
      {
        id: `aca_${Date.now()}`,
        action,
        user,
        role,
        at: new Date().toISOString(),
        detail,
      },
      ...s.audit,
    ].slice(0, 300),
  });
}

function apiErr(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

function yearIdByName(name: string): string | undefined {
  return ensure().academicYears.find((y) => y.name === name)?.id;
}

export function activeAcademicYear(): string {
  const s = ensure();
  return s.academicYears.find((y) => y.status === "ACTIVE")?.name ?? "";
}

/** Wait for API-backed academic structure when the cache is still empty. */
export async function ensureAcademicsLoaded(): Promise<void> {
  ensure();
  // A school with no sections (or no classes yet) is a loaded school, not an
  // unloaded cache: asking again on every call refetched everything each time.
  if (fetchedOnce) return;
  // Just reading: wait for the load already under way instead of starting another.
  await (inFlight ?? refreshAcademics());
}

/** Notify dependent modules after the active academic year changes. */
export async function broadcastAcademicYearChange(): Promise<void> {
  const [
    { refreshFees },
    { refreshSalaries },
    { refreshExpenses },
    { refreshQuizzes },
    { refreshExaminations },
    { refreshPromotions },
    { refreshStudents },
    { refreshTeachers },
  ] = await Promise.all([
    import("@/lib/fees/store"),
    import("@/lib/salary/store"),
    import("@/lib/expenses/store"),
    import("@/lib/quiz/store"),
    import("@/lib/examinations/store"),
    import("@/lib/promotions/store"),
    import("@/lib/students/store"),
    import("@/lib/teachers/store"),
  ]);
  await Promise.all([
    refreshFees(),
    refreshSalaries(),
    refreshExpenses(),
    refreshQuizzes(),
    refreshExaminations(),
    refreshPromotions(),
    refreshStudents(),
    refreshTeachers(),
  ]);
}

export function academicYearNames(): string[] {
  return [...ensure().academicYears]
    .map((y) => y.name)
    .sort((a, b) => b.localeCompare(a));
}

export function classesForYear(
  year?: string,
  opts?: { includeInactive?: boolean; allDivisions?: boolean },
): SchoolClass[] {
  const y = year ?? activeAcademicYear();
  const seen = new Set<string>();
  const all = ensure().classes;
  return (opts?.allDivisions ? all : inActiveDivision(all))
    .filter((c) => {
      if (y && c.academicYear !== y) return false;
      if (!opts?.includeInactive && c.status !== "ACTIVE") return false;
      const key = c.name.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      const orderDiff = (a.orderIndex || 0) - (b.orderIndex || 0);
      if (orderDiff !== 0) return orderDiff;
      return compareNames(a.name, b.name);
    });
}

export interface ClassNameGroup {
  /** null = no header (a default-ladder school with no custom structure at all). */
  label: string | null;
  names: string[];
}

/**
 * Re-groups an already-filtered list of class names (from classNamesForYear)
 * by the school's custom Level/Stage structure, for rendering as <optgroup>s.
 * Takes names rather than years+opts so every existing call site's filtering
 * (includeInactive, dedup, sort) carries over unchanged — this only decides
 * which header each name falls under.
 *
 * A school with no custom structure gets exactly one group with a null label,
 * i.e. today's flat dropdown, unchanged.
 */
export interface ClassItemGroup<T> {
  /** null = no header (a default-ladder school with no custom structure at all). */
  label: string | null;
  items: T[];
}

/**
 * Generic version for pickers keyed by id rather than name (e.g. a class
 * filter dropdown whose option value is the class id). `nameOf` extracts the
 * name each item is matched against in the structure tree.
 */
export function groupClassesByStructure<T>(
  items: T[],
  nameOf: (item: T) => string,
  year: string | undefined,
  ungroupedLabel: string,
): ClassItemGroup<T>[] {
  const y = year ?? activeAcademicYear();
  const tree = ensure().structureTrees[y];

  // A school that turned the feature back off gets the flat default-ladder
  // dropdown, even if old levels/stages are still sitting in the database —
  // "off" has to mean off, not "off until you look at a picker". That means
  // more than skipping the grouping: a class that was moved into a level
  // while the feature was on has to disappear from the list entirely, or
  // every picker still shows it mixed in with the plain Grade 1-12 names.
  if (!ensure().customStructureEnabled) {
    if (!tree || tree.levels.length === 0) return [{ label: null, items }];
    const ungroupedNames = new Set(tree.ungrouped.map((c) => c.name));
    return [
      { label: null, items: items.filter((item) => ungroupedNames.has(nameOf(item))) },
    ];
  }

  if (!tree || tree.levels.length === 0) {
    return [{ label: null, items }];
  }

  const byName = new Map(items.map((item) => [nameOf(item), item]));
  const groups: ClassItemGroup<T>[] = [];
  const takeMatching = (classNames: string[]) => {
    const matched: T[] = [];
    for (const n of classNames) {
      const item = byName.get(n);
      if (item !== undefined) {
        matched.push(item);
        byName.delete(n);
      }
    }
    return matched;
  };

  for (const level of tree.levels) {
    const direct = takeMatching(level.classes.map((c) => c.name));
    if (direct.length) groups.push({ label: level.name, items: direct });
    for (const stage of level.stages) {
      const staged = takeMatching(stage.classes.map((c) => c.name));
      if (staged.length) {
        groups.push({ label: `${level.name} — ${stage.name}`, items: staged });
      }
    }
  }

  // Only reachable once the school has at least one level, so `hideDefaultGrades`
  // never hides the only ladder a default-ladder school has.
  const rest = items.filter((item) => byName.has(nameOf(item)));
  if (rest.length && !ensure().hideDefaultGrades) {
    groups.push({ label: ungroupedLabel, items: rest });
  }
  return groups;
}

/**
 * Whether `className` is one of the school's leftover default classes (has no
 * level) at a point where the school has said it no longer uses them. Used to
 * reject a "Grade N" class named in an Excel import row — the row can still
 * name a class that technically exists (nothing deletes it), but the school
 * has declared it doesn't use that ladder anymore.
 */
export function isHiddenDefaultClass(className: string, year: string): boolean {
  if (!ensure().customStructureEnabled || !ensure().hideDefaultGrades) return false;
  const tree = ensure().structureTrees[year];
  if (!tree || tree.levels.length === 0) return false;
  return tree.ungrouped.some((c) => c.name === className);
}

/**
 * The mirror of isHiddenDefaultClass: whether `className` is one of the
 * school's own custom-structure classes (belongs to a level or stage) at a
 * point where the school has turned the whole feature off. Nothing deletes
 * those classes when the toggle goes off, so without this check an Excel
 * import row (or any other name-based lookup) could still resolve one even
 * though every picker in the UI has stopped offering it.
 */
export function isHiddenCustomClass(className: string, year: string): boolean {
  if (ensure().customStructureEnabled) return false;
  const tree = ensure().structureTrees[year];
  if (!tree || tree.levels.length === 0) return false;
  return tree.levels.some(
    (level) =>
      level.classes.some((c) => c.name === className) ||
      level.stages.some((stage) => stage.classes.some((c) => c.name === className)),
  );
}

/** The common case: grouping a plain list of class names for a <select>. */
export function groupClassNames(
  names: string[],
  year: string | undefined,
  ungroupedLabel: string,
): ClassNameGroup[] {
  return groupClassesByStructure(names, (n) => n, year, ungroupedLabel).map(
    (g) => ({ label: g.label, names: g.items }),
  );
}

export function classNamesForYear(
  year?: string,
  opts?: { includeInactive?: boolean; allDivisions?: boolean },
): string[] {
  return classesForYear(year, opts).map((c) => c.name);
}

export function sectionNamesForClass(className: string, year?: string): string[] {
  const cls = classByName(className, year, { allowInactive: true });
  if (!cls || !cls.hasSections) return [];
  return sectionsForClass(cls.id)
    .filter((s) => s.status === "ACTIVE")
    .map((s) => s.name);
}

// ---------- Lookups ----------

export function getClass(id: string): SchoolClass | undefined {
  return ensure().classes.find((c) => c.id === id);
}

export function getSection(id: string): Section | undefined {
  return ensure().sections.find((s) => s.id === id);
}

export function getSubject(id: string): Subject | undefined {
  return ensure().subjects.find((s) => s.id === id);
}

export function classByName(
  name: string,
  year?: string,
  opts?: { allowInactive?: boolean },
): SchoolClass | undefined {
  const s = ensure();
  const trimmed = name.trim();
  const y = year ?? activeAcademicYear();
  return s.classes.find(
    (c) =>
      c.name === trimmed &&
      c.academicYear === y &&
      (opts?.allowInactive || c.status === "ACTIVE"),
  );
}

export function sectionsForClass(classId: string): Section[] {
  return ensure()
    .sections.filter((s) => s.classId === classId && s.status === "ACTIVE")
    .sort((a, b) => compareNames(a.name, b.name));
}

export function subjectsForClass(classId: string): Subject[] {
  const s = ensure();
  const subjectIds = new Set(
    s.classSubjects.filter((cs) => cs.classId === classId).map((cs) => cs.subjectId),
  );
  return s.subjects
    .filter((sub) => subjectIds.has(sub.id))
    .sort((a, b) => compareNames(a.name, b.name));
}

// ---------- Integration helpers ----------

function studentsForClassName(className: string, year: string) {
  return getStudentsState().students.filter(
    (st) =>
      st.status === "ACTIVE" &&
      st.academicYear === year &&
      st.className === className,
  );
}

function teacherCountForClass(className: string, year: string): number {
  const tt = getTeachersState();
  const ids = new Set(
    tt.assignments
      .filter(
        (a) =>
          a.status === "ACTIVE" &&
          a.academicYear === year &&
          a.className === className,
      )
      .map((a) => a.teacherId),
  );
  return ids.size;
}

// ---------- Dashboard ----------

export function dashboardSummary(): AcademicsDashboardSummary {
  const s = ensure();
  const year = activeAcademicYear();
  const yearClasses = inActiveDivision(s.classes).filter((c) => c.academicYear === year);
  const shown = new Set(yearClasses.map((c) => c.id));
  const yearSections = s.sections.filter(
    (sec) => sec.academicYear === year && shown.has(sec.classId),
  );

  const students = getStudentsState().students.filter(
    (st) =>
      st.status === "ACTIVE" &&
      st.academicYear === year &&
      classNameInActiveDivision(st.className),
  );

  const tt = getTeachersState();
  const assignedTeacherIds = new Set(
    tt.assignments
      .filter(
        (a) =>
          a.status === "ACTIVE" &&
          a.academicYear === year &&
          classNameInActiveDivision(a.className),
      )
      .map((a) => a.teacherId),
  );

  const classesWithoutTeachers = yearClasses.filter(
    (c) => teacherCountForClass(c.name, year) === 0,
  ).length;

  const classesWithoutSubjects = yearClasses.filter(
    (c) => s.classSubjects.filter((cs) => cs.classId === c.id).length === 0,
  ).length;

  return {
    totalAcademicYears: s.academicYears.length,
    activeAcademicYear: year,
    totalClasses: yearClasses.length,
    totalSections: yearSections.length,
    totalSubjects: s.subjects.filter((sub) => sub.status === "ACTIVE").length,
    totalStudents: students.length,
    teachersAssigned: assignedTeacherIds.size,
    classesWithoutTeachers,
    classesWithoutSubjects,
  };
}

// ---------- Rows ----------

export function classRows(opts?: {
  academicYear?: string;
  search?: string;
  status?: string;
}): ClassRow[] {
  const s = ensure();
  const year = opts?.academicYear ?? activeAcademicYear();
  let classes = classesForYear(year, {
    includeInactive: opts?.status === "INACTIVE" || !opts?.status,
  });
  if (opts?.status) classes = classes.filter((c) => c.status === opts.status);
  if (opts?.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    classes = classes.filter((c) => c.name.toLowerCase().includes(q));
  }

  return classes.map((c) => ({
    id: c.id,
    name: c.name,
    academicYear: c.academicYear,
    hasSections: c.hasSections,
    status: c.status,
    sectionCount: s.sections.filter((sec) => sec.classId === c.id).length,
    studentCount: studentsForClassName(c.name, year).length,
    subjectCount: s.classSubjects.filter((cs) => cs.classId === c.id).length,
    teacherCount: teacherCountForClass(c.name, year),
  }));
}

export function sectionRows(opts?: {
  academicYear?: string;
  classId?: string;
  search?: string;
  status?: string;
}): SectionRow[] {
  const s = ensure();
  const year = opts?.academicYear ?? activeAcademicYear();
  const shown = new Set(inActiveDivision(s.classes).map((c) => c.id));
  let sections = s.sections.filter(
    (sec) => sec.academicYear === year && shown.has(sec.classId),
  );
  if (opts?.classId) sections = sections.filter((sec) => sec.classId === opts.classId);
  if (opts?.status) sections = sections.filter((sec) => sec.status === opts.status);

  let rows = sections.map((sec) => {
    const cls = s.classes.find((c) => c.id === sec.classId);
    const students = cls
      ? studentsForClassName(cls.name, year).filter(
          (st) => (st.section ?? "") === sec.name,
        )
      : [];
    return {
      id: sec.id,
      name: sec.name,
      className: cls?.name ?? "—",
      classId: sec.classId,
      academicYear: sec.academicYear,
      status: sec.status,
      studentCount: students.length,
    };
  });

  if (opts?.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) || r.className.toLowerCase().includes(q),
    );
  }
  return rows;
}

export function subjectRows(opts?: { search?: string; status?: string }): SubjectRow[] {
  const s = ensure();
  const tt = getTeachersState();
  let subjects = [...s.subjects];
  if (opts?.status) subjects = subjects.filter((sub) => sub.status === opts.status);
  if (opts?.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    subjects = subjects.filter(
      (sub) =>
        sub.name.toLowerCase().includes(q) ||
        (sub.code ?? "").toLowerCase().includes(q),
    );
  }

  return subjects.map((sub) => ({
    id: sub.id,
    name: sub.name,
    code: sub.code,
    status: sub.status,
    classCount: new Set(
      s.classSubjects.filter((cs) => cs.subjectId === sub.id).map((cs) => cs.classId),
    ).size,
    usedByTeachers: tt.assignments.filter(
      (a) => a.status === "ACTIVE" && a.subject === sub.name,
    ).length,
  }));
}

// ---------- Statistics ----------

export function classStatistics(classId: string): ClassStatistics {
  const s = ensure();
  const cls = s.classes.find((c) => c.id === classId);
  if (!cls) {
    return {
      totalStudents: 0,
      maleStudents: 0,
      femaleStudents: 0,
      totalSections: 0,
      assignedSubjects: 0,
      assignedTeachers: 0,
      attendancePercentage: 0,
      feeCollected: 0,
      feeExpected: 0,
      examAverage: 0,
    };
  }
  const students = studentsForClassName(cls.name, cls.academicYear);
  const male = students.filter((st) => st.gender === "MALE").length;
  const female = students.filter((st) => st.gender === "FEMALE").length;
  const feeExpected = students.reduce((sum, st) => sum + st.monthlyFee, 0);

  return {
    totalStudents: students.length,
    maleStudents: male,
    femaleStudents: female,
    totalSections: s.sections.filter((sec) => sec.classId === classId).length,
    assignedSubjects: s.classSubjects.filter((cs) => cs.classId === classId).length,
    assignedTeachers: teacherCountForClass(cls.name, cls.academicYear),
    attendancePercentage: 92 + (students.length % 6),
    feeCollected: Math.round(feeExpected * 0.78),
    feeExpected,
    examAverage: 68 + (students.length % 20),
  };
}

export function sectionStatistics(sectionId: string): SectionStatistics {
  const s = ensure();
  const sec = s.sections.find((x) => x.id === sectionId);
  if (!sec) {
    return {
      totalStudents: 0,
      maleStudents: 0,
      femaleStudents: 0,
      assignedTeachers: 0,
      assignedSubjects: 0,
      attendanceRate: 0,
      examPerformance: 0,
    };
  }
  const cls = s.classes.find((c) => c.id === sec.classId);
  const students = cls
    ? studentsForClassName(cls.name, sec.academicYear).filter(
        (st) => (st.section ?? "") === sec.name,
      )
    : [];
  const tt = getTeachersState();
  const teachers = new Set(
    tt.assignments
      .filter(
        (a) =>
          a.status === "ACTIVE" &&
          a.academicYear === sec.academicYear &&
          cls &&
          a.className === cls.name &&
          (a.section === null || a.section === sec.name),
      )
      .map((a) => a.teacherId),
  );

  return {
    totalStudents: students.length,
    maleStudents: students.filter((st) => st.gender === "MALE").length,
    femaleStudents: students.filter((st) => st.gender === "FEMALE").length,
    assignedTeachers: teachers.size,
    assignedSubjects: cls
      ? s.classSubjects.filter((cs) => cs.classId === cls.id).length
      : 0,
    attendanceRate: 90 + (students.length % 8),
    examPerformance: 65 + (students.length % 25),
  };
}

// ---------- Academic Year mutations ----------

export async function createAcademicYear(
  input: AcademicYearInput,
): Promise<{ ok: boolean; error?: string; year?: AcademicYear }> {
  const s = ensure();
  if (s.academicYears.some((y) => y.name === input.name)) {
    return { ok: false, error: "Academic year already exists." };
  }
  try {
    const created = await apiCreateYear({
      name: input.name,
      startDate: input.startDate || undefined,
      endDate: input.endDate || undefined,
      isActive: input.status === "ACTIVE",
    });
    await refreshAcademics();
    await broadcastAcademicYearChange();
    logAudit("Academic Year Created", input.name);
    const year: AcademicYear = {
      id: created.id,
      name: created.name,
      startDate: created.startDate ? created.startDate.slice(0, 10) : "",
      endDate: created.endDate ? created.endDate.slice(0, 10) : "",
      status: created.isActive ? "ACTIVE" : "CLOSED",
    };
    return { ok: true, year };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to create academic year.") };
  }
}

/**
 * Fix a year's name or dates in place. Deliberately not a delete-and-recreate:
 * an academic year is the root every class, student fee, exam and attendance
 * record hangs off — deleting one to "rename" it would cascade-destroy all of
 * that, just to fix a typo.
 */
export async function updateAcademicYear(
  id: string,
  patch: { name?: string; startDate?: string; endDate?: string },
): Promise<{ ok: boolean; error?: string; year?: AcademicYear }> {
  const s = ensure();
  if (
    patch.name &&
    s.academicYears.some((y) => y.id !== id && y.name === patch.name)
  ) {
    return { ok: false, error: "Another academic year already has that name." };
  }
  try {
    const updated = await apiUpdateYear(id, patch);
    await refreshAcademics();
    await broadcastAcademicYearChange();
    logAudit("Academic Year Updated", updated.name);
    const year: AcademicYear = {
      id: updated.id,
      name: updated.name,
      startDate: updated.startDate ? updated.startDate.slice(0, 10) : "",
      endDate: updated.endDate ? updated.endDate.slice(0, 10) : "",
      status: updated.isActive ? "ACTIVE" : "CLOSED",
    };
    return { ok: true, year };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to update academic year.") };
  }
}

export async function setActiveAcademicYear(id: string): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const y = s.academicYears.find((x) => x.id === id);
  try {
    await apiActivateYear(id);
    await refreshAcademics();
    await broadcastAcademicYearChange();
    logAudit("Academic Year Updated", `${y?.name} set active`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to set active year.") };
  }
}

// ---------- Class mutations ----------

export async function createClass(
  input: ClassInput,
): Promise<{ ok: boolean; error?: string; cls?: SchoolClass }> {
  const academicYearId = yearIdByName(input.academicYear);
  if (!academicYearId) return { ok: false, error: "Academic year not found." };
  try {
    const created = await apiCreateClass({
      academicYearId,
      name: input.name.trim(),
      hasSections: input.hasSections,
      notes: input.notes ?? null,
      status: input.status ?? "ACTIVE",
      divisionId: input.divisionId,
    });
    await refreshAcademics();
    logAudit("Class Created", created.name);
    const cls = ensure().classes.find((c) => c.id === created.id);
    return { ok: true, cls };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to create class.") };
  }
}

export async function updateClass(
  id: string,
  input: ClassInput,
): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  if (!s.classes.some((c) => c.id === id)) return { ok: false, error: "Class not found." };
  try {
    await apiUpdateClass(id, {
      name: input.name.trim(),
      hasSections: input.hasSections,
      notes: input.notes ?? null,
      status: input.status,
      divisionId: input.divisionId,
    });
    await refreshAcademics();
    logAudit("Class Updated", input.name);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to update class.") };
  }
}

export async function deleteClass(id: string): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const cls = s.classes.find((c) => c.id === id);
  if (!cls) return { ok: false, error: "Class not found." };
  const studentCount = studentsForClassName(cls.name, cls.academicYear).length;
  if (studentCount > 0) {
    return { ok: false, error: "Cannot delete a class that still contains students." };
  }
  try {
    await apiDeleteClass(id);
    await refreshAcademics();
    logAudit("Class Deleted", cls.name);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to delete class.") };
  }
}

// ---------- Section mutations ----------

export async function createSection(
  input: SectionInput,
): Promise<{ ok: boolean; error?: string; section?: Section }> {
  const s = ensure();
  const cls = s.classes.find((c) => c.id === input.classId);
  if (!cls) return { ok: false, error: "Class not found." };
  try {
    const created = await apiCreateSection({
      classId: input.classId,
      name: input.name.trim(),
      status: input.status ?? "ACTIVE",
    });
    await refreshAcademics();
    logAudit("Section Created", `${cls.name} — ${created.name}`);
    const section = ensure().sections.find((x) => x.id === created.id);
    return { ok: true, section };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to create section.") };
  }
}

export async function updateSection(
  id: string,
  input: SectionInput,
): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  if (!s.sections.some((sec) => sec.id === id)) {
    return { ok: false, error: "Section not found." };
  }
  try {
    await apiUpdateSection(id, { name: input.name.trim(), status: input.status });
    await refreshAcademics();
    logAudit("Section Updated", input.name);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to update section.") };
  }
}

export async function deleteSection(id: string): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const sec = s.sections.find((x) => x.id === id);
  if (!sec) return { ok: false, error: "Section not found." };
  const cls = s.classes.find((c) => c.id === sec.classId);
  const studentCount = cls
    ? studentsForClassName(cls.name, sec.academicYear).filter(
        (st) => (st.section ?? "") === sec.name,
      ).length
    : 0;
  if (studentCount > 0) {
    return { ok: false, error: "Cannot delete a section that still contains students." };
  }
  try {
    await apiDeleteSection(id);
    await refreshAcademics();
    logAudit("Section Deleted", `${cls?.name} — ${sec.name}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to delete section.") };
  }
}

// ---------- Subject mutations ----------

export async function createSubject(
  input: SubjectInput,
): Promise<{ ok: boolean; error?: string; subject?: Subject }> {
  try {
    const created = await apiCreateSubject({
      name: input.name.trim(),
      code: input.code?.trim() || null,
      status: input.status ?? "ACTIVE",
    });
    await refreshAcademics();
    logAudit("Subject Created", created.name);
    const subject = ensure().subjects.find((x) => x.id === created.id);
    return { ok: true, subject };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to create subject.") };
  }
}

export async function updateSubject(
  id: string,
  input: SubjectInput,
): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  if (!s.subjects.some((sub) => sub.id === id)) {
    return { ok: false, error: "Subject not found." };
  }
  try {
    await apiUpdateSubject(id, {
      name: input.name.trim(),
      code: input.code?.trim() || null,
      status: input.status,
    });
    await refreshAcademics();
    logAudit("Subject Updated", input.name);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to update subject.") };
  }
}

export async function deleteSubject(id: string): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const subject = s.subjects.find((sub) => sub.id === id);
  if (!subject) return { ok: false, error: "Subject not found." };
  const tt = getTeachersState();
  const usedByTeacher = tt.assignments.some(
    (a) => a.status === "ACTIVE" && a.subject === subject.name,
  );
  if (usedByTeacher) {
    return { ok: false, error: "Cannot delete a subject used in teacher assignments." };
  }
  try {
    await apiDeleteSubject(id);
    await refreshAcademics();
    logAudit("Subject Deleted", subject.name);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to delete subject.") };
  }
}

// ---------- Class-Subject assignment ----------

export async function assignSubjectToClass(
  classId: string,
  subjectId: string,
  sectionId: string | null = null,
): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const cls = s.classes.find((c) => c.id === classId);
  if (!cls) return { ok: false, error: "Class not found." };
  const academicYearId = yearIdByName(cls.academicYear);
  if (!academicYearId) return { ok: false, error: "Academic year not found." };
  const dup = s.classSubjects.some(
    (cs) =>
      cs.classId === classId &&
      cs.subjectId === subjectId &&
      cs.sectionId === sectionId,
  );
  if (dup) return { ok: false, error: "Subject already assigned to this class/section." };
  try {
    await apiCreateClassSubject({ academicYearId, classId, sectionId, subjectId });
    await refreshAcademics();
    const subject = s.subjects.find((sub) => sub.id === subjectId);
    logAudit("Subject Assigned", `${cls.name} ← ${subject?.name}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to assign subject.") };
  }
}

export async function removeSubjectFromClass(
  classId: string,
  subjectId: string,
  opts: { alsoFromExams?: boolean } = {},
): Promise<{ ok: boolean; error?: string; removedFromExams?: number; marksRemoved?: number }> {
  const s = ensure();
  const targets = s.classSubjects.filter(
    (cs) => cs.classId === classId && cs.subjectId === subjectId,
  );
  try {
    let removedFromExams = 0;
    let marksRemoved = 0;
    for (const t of targets) {
      // Only the first row takes the exams with it; the rest find nothing left.
      const r = await apiDeleteClassSubject(t.id, !!opts.alsoFromExams);
      removedFromExams += r?.removedFromExams ?? 0;
      marksRemoved += r?.marksRemoved ?? 0;
    }
    await refreshAcademics();
    const subject = s.subjects.find((sub) => sub.id === subjectId);
    const cls = s.classes.find((c) => c.id === classId);
    logAudit("Subject Removed", `${cls?.name} ✕ ${subject?.name}`);
    return { ok: true, removedFromExams, marksRemoved };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to remove subject.") };
  }
}

// ---------- CSV export ----------

export function exportClassesCsv() {
  const rows = classRows();
  const header = "Class,Academic Year,Has Sections,Status,Sections,Students,Subjects,Teachers\n";
  const body = rows
    .map((r) =>
      [
        r.name,
        r.academicYear,
        r.hasSections ? "Yes" : "No",
        r.status,
        r.sectionCount,
        r.studentCount,
        r.subjectCount,
        r.teacherCount,
      ].join(","),
    )
    .join("\n");
  downloadCsv(header + body, "classes.csv");
}

export function exportSectionsCsv() {
  const rows = sectionRows();
  const header = "Section,Class,Academic Year,Status,Students\n";
  const body = rows
    .map((r) => [r.name, r.className, r.academicYear, r.status, r.studentCount].join(","))
    .join("\n");
  downloadCsv(header + body, "sections.csv");
}

export function exportSubjectsCsv() {
  const rows = subjectRows();
  const header = "Subject,Code,Status,Classes,Teachers\n";
  const body = rows
    .map((r) => [r.name, r.code ?? "", r.status, r.classCount, r.usedByTeachers].join(","))
    .join("\n");
  downloadCsv(header + body, "subjects.csv");
}

function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
