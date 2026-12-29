"use client";

import { useSyncExternalStore } from "react";
import { classNameInDivision, byName } from "@ekulmis/shared";
import { ApiError, getAccessToken } from "@/lib/api";
import { getCachedAuthUser } from "@/lib/auth";
import {
  activeDivisions,
  divisionInUseOfClass,
  ensureAcademicsLoaded,
  getAcademicsState,
  isHiddenCustomClass,
  isHiddenDefaultClass,
} from "@/lib/academics/store";
import { shownBy, subscribeShown } from "@/lib/academics/shown";
import { ensureVillagesLoaded, villageIdByName } from "@/lib/villages/store";
import { ensureDistrictsLoaded, districtIdByName } from "@/lib/districts/store";
import {
  apiAddStudentClass,
  apiBulkDeleteStudents,
  apiDeleteParent,
  apiDeleteStudent,
  apiDeleteStudentPhoto,
  apiGetStudent,
  apiListParents,
  apiListStudentsWithParents,
  apiRegisterStudent,
  apiReplaceStudent,
  apiRemoveStudentClass,
  apiResetParentPassword,
  apiUpdateParent,
  apiUpdateStudent,
  apiUploadStudentPhoto,
} from "./api";
import { invalidateStudentPhoto } from "./photo";
import { isTeacherPortalRoute } from "@/lib/teacher-portal/routes";
import { studentClassNames } from "./types";
import type {
  Gender,
  Parent,
  ParentStatus,
  Student,
  StudentInput,
  StudentPhotoChange,
  StudentStatus,
  StudentWithParent,
  StudentsState,
} from "./types";

const EMPTY: StudentsState = {
  students: [],
  parents: [],
  studentSeq: 0,
  parentSeq: 0,
};

let state: StudentsState | null = null;
let loaded = false;
let refreshing = false;
let refreshFailed = false;
const listeners = new Set<() => void>();

interface RefreshSnapshot {
  loading: boolean;
  failed: boolean;
}
let refreshSnapshot: RefreshSnapshot = { loading: false, failed: false };

function getRefreshSnapshot(): RefreshSnapshot {
  if (
    refreshSnapshot.loading !== refreshing ||
    refreshSnapshot.failed !== refreshFailed
  ) {
    refreshSnapshot = { loading: refreshing, failed: refreshFailed };
  }
  return refreshSnapshot;
}

/** Every page and picker reads these lists, so they are kept A–Z here. */
function setState(next: StudentsState) {
  state = {
    ...next,
    students:
      next.students === state?.students
        ? next.students
        : byName(next.students, (s) => s.fullName),
    parents:
      next.parents === state?.parents ? next.parents : byName(next.parents, (p) => p.name),
  };
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

const TEACHER_PORTAL_SESSION_KEY = "ekulmis_teacher_portal_session_v1";

function shouldSkipBulkStudentDirectory(): boolean {
  if (typeof window === "undefined") return false;
  if (isTeacherPortalRoute(window.location.pathname)) return true;
  // Families are refused the directory by the server, so it is not asked for.
  if (/^\/(parent|student)-portal(\/|$)/.test(window.location.pathname)) return true;
  const role = getCachedAuthUser()?.role;
  if (role === "TEACHER") return true;
  if (role === "PARENT" || role === "STUDENT") return true;
  if (role) {
    // We know the logged-in role and it isn't TEACHER — any leftover
    // teacher-portal session flag from an earlier login in this browser is
    // stale, so clear it instead of letting it block this account forever.
    localStorage.removeItem(TEACHER_PORTAL_SESSION_KEY);
    return false;
  }
  if (localStorage.getItem(TEACHER_PORTAL_SESSION_KEY)) return true;
  return false;
}

/** Load students + parents from the API into the name-based UI cache. */
export async function refreshStudents(): Promise<boolean> {
  if (shouldSkipBulkStudentDirectory()) return false;
  if (!getAccessToken()) return false;
  if (refreshing) return false;

  refreshing = true;
  refreshFailed = false;
  listeners.forEach((l) => l());

  try {
    const { students, parents: embeddedParents } =
      await apiListStudentsWithParents();
    setState({
      students,
      parents: embeddedParents,
      studentSeq: students.length,
      parentSeq: embeddedParents.length,
    });

    // Full parents directory in the background (includes guardians with no students).
    void apiListParents()
      .then((parents) => {
        if (parents.length === 0) return;
        const st = state;
        if (!st) return;
        setState({
          ...st,
          parents,
          parentSeq: parents.length,
        });
      })
      .catch(() => {
        /* keep embedded parents */
      });

    return true;
  } catch (e) {
    if (
      e instanceof ApiError &&
      (e.status === 403 || e.message.includes("View Students permission"))
    ) {
      return false;
    }
    refreshFailed = true;
    console.error("[students] refresh failed:", e);
    return false;
  } finally {
    refreshing = false;
    listeners.forEach((l) => l());
  }
}

function mergeStudentIntoState(student: Student, parent?: Parent): void {
  const st = ensure();
  const students = [...st.students.filter((s) => s.id !== student.id), student];
  let parents = st.parents;
  if (parent) {
    parents = [...st.parents.filter((p) => p.id !== parent.id), parent];
  }
  setState({
    ...st,
    students,
    parents,
    studentSeq: students.length,
    parentSeq: parents.length,
  });
}

/** Fetch one student from the API and merge into the local cache. */
export async function ensureStudentLoaded(
  id: string,
): Promise<StudentWithParent | null> {
  try {
    const { student, parent } = await apiGetStudent(id);
    mergeStudentIntoState(student, parent);
  } catch (e) {
    console.error(`[students] failed to load student ${id}:`, e);
  }
  return getStudentWithParent(id);
}

/**
 * Put an existing student into one more class. Never registers a second
 * student — same id, same record, they just also show up in this class.
 */
export async function addStudentClass(
  studentId: string,
  className: string,
  academicYear: string,
  section?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  await ensureAcademicsLoaded();
  const r = resolveClassId(className, academicYear);
  if (!r.classId) return { ok: false, error: r.error };
  const sec = resolveSectionId(r.classId, section);
  if (sec.error) return { ok: false, error: sec.error };
  try {
    await apiAddStudentClass(studentId, {
      classId: r.classId,
      sectionId: sec.sectionId,
    });
    await ensureStudentLoaded(studentId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Could not add that class.") };
  }
}

export async function removeStudentClass(
  studentId: string,
  enrollmentId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await apiRemoveStudentClass(studentId, enrollmentId);
    await ensureStudentLoaded(studentId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Could not remove that class.") };
  }
}

function ensure(): StudentsState {
  if (state) return state;
  if (typeof window === "undefined") return EMPTY;
  state = EMPTY;
  // Every page that reads a student roster without going through the
  // Students page first — Fee Management chief among them — silently saw
  // zero students: nothing here ever kicked off the fetch, so
  // activeStudents() and everything built on it (expected income,
  // outstanding, fully-paid counts) computed against an empty array while
  // charge- and payment-derived figures on the same screen, which don't
  // depend on this cache, showed real numbers. HUDEYFA's Fee Management
  // opened straight to $0.00 expected income with $919 outstanding on the
  // card beside it. refreshStudents() already guards auth and dedupes.
  if (!loaded) {
    loaded = true;
    void refreshStudents();
  }
  return state;
}

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

function apiErr(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/** Resolve a class name (+ academic year) to a real class id. */
function resolveClassId(
  className: string,
  academicYear: string,
): { classId?: string; error?: string } {
  const a = getAcademicsState();
  const cls =
    a.classes.find(
      (c) => c.name === className && c.academicYear === academicYear,
    ) ?? null;
  if (!cls) {
    return {
      error: `Class "${className}" was not found. Create it under Academics first.`,
    };
  }
  if (isHiddenDefaultClass(className, academicYear)) {
    return {
      error: `"${className}" is a default grade, but this school no longer uses default grades. Use one of your school's own classes instead.`,
    };
  }
  if (isHiddenCustomClass(className, academicYear)) {
    return {
      error: `"${className}" belongs to a custom structure this school no longer uses. Use one of the default Grade classes instead.`,
    };
  }
  return { classId: cls.id };
}

function resolveSectionId(
  classId: string,
  sectionName: string | null | undefined,
): { sectionId: string | null; error?: string } {
  if (!sectionName) return { sectionId: null };
  const a = getAcademicsState();
  const sec = a.sections.find(
    (s) => s.classId === classId && s.name === sectionName,
  );
  if (!sec) {
    return {
      sectionId: null,
      error: `Section "${sectionName}" was not found.`,
    };
  }
  return { sectionId: sec.id };
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export function getState(): StudentsState {
  return ensure();
}

const narrowed = shownBy<StudentsState>((s, names) => {
  const students = s.students.filter((st) =>
    studentClassNames(st).some((n) => names.has(n)),
  );
  const parentIds = new Set(students.map((st) => st.parentId));
  return { ...s, students, parents: s.parents.filter((p) => parentIds.has(p.id)) };
});

/**
 * The students on show: one division's when a school is working in one, the
 * whole school otherwise. For screens. Anything that acts on students (billing
 * a month, looking one up by id, checking for a duplicate) reads getState(),
 * so a filter left on can never leave half the school out of it.
 *
 * A student with an extra class in the division is in it; so is a parent with
 * a child there.
 */
export function getShownState(): StudentsState {
  return narrowed(ensure());
}

const subscribeToShown = subscribeShown(subscribe);

export function withParents(st: StudentsState): StudentWithParent[] {
  const map = new Map(st.parents.map((p) => [p.id, p]));
  return st.students.map((s) => ({
    ...s,
    parent: map.get(s.parentId) ?? {
      id: s.parentId,
      code: "—",
      name: "Unknown",
      phone: "—",
      altPhone: null,
      email: null,
      address: null,
      occupation: null,
      registrationDate: new Date().toISOString(),
      status: "ACTIVE",
      username: "unknown",
      password: "",
    },
  }));
}

export function getStudentWithParent(id: string): StudentWithParent | null {
  const st = ensure();
  const s = st.students.find((x) => x.id === id || x.code === id);
  if (!s) return null;
  const parent = st.parents.find((p) => p.id === s.parentId);
  return {
    ...s,
    parent: parent ?? {
      id: s.parentId,
      code: "—",
      name: "Unknown",
      phone: "—",
      altPhone: null,
      email: null,
      address: null,
      occupation: null,
      registrationDate: new Date().toISOString(),
      status: "ACTIVE",
      username: "unknown",
      password: "",
    },
  };
}

export function parentChildren(parentId: string): Student[] {
  return ensure().students.filter((s) => s.parentId === parentId);
}

export interface StudentSummary {
  total: number;
  active: number;
  inactive: number;
  graduated: number;
  male: number;
  female: number;
  newThisMonth: number;
}

export function summarize(students: Student[]): StudentSummary {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const out: StudentSummary = {
    // Graduates have left: they are counted on their own and nowhere else.
    total: students.filter((s) => s.status !== "GRADUATED").length,
    active: 0,
    inactive: 0,
    graduated: 0,
    male: 0,
    female: 0,
    newThisMonth: 0,
  };
  for (const s of students) {
    if (s.status === "ACTIVE") out.active++;
    else if (s.status === "INACTIVE") out.inactive++;
    else if (s.status === "GRADUATED") {
      out.graduated++;
      continue;
    }
    if (s.gender === "MALE") out.male++;
    else out.female++;
    if (new Date(s.registrationDate).getTime() >= monthStart)
      out.newThisMonth++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Mutations (API-backed)
// ---------------------------------------------------------------------------

export interface RegisterResult {
  ok: boolean;
  error?: string;
  warning?: string;
  student?: Student;
  parentCreated?: boolean;
  parentCode?: string;
  initialParentPassword?: string;
  /** Set only when an edit moved the child to a different parent. */
  movedToParentName?: string;
}

function isDuplicate(
  st: StudentsState,
  parentPhone: string,
  fullName: string,
  className: string,
  section: string | null | undefined,
): boolean {
  const parent = st.parents.find((p) => p.phone.trim() === parentPhone.trim());
  if (!parent) return false;
  return st.students.some(
    (s) =>
      s.parentId === parent.id &&
      norm(s.fullName) === norm(fullName) &&
      s.className === className &&
      (s.section ?? "") === (section ?? ""),
  );
}

/**
 * Whether the server refused a row because that person is already on file.
 * An import counts these as skipped, not failed — the register is correct,
 * the row was simply redundant. Matching on "already" rather than one exact
 * phrase keeps this working as the server's wording varies ("already
 * registered under this parent", "already uses that phone number").
 */
function isDuplicateError(msg?: string): boolean {
  if (!msg) return false;
  const m = msg.toLowerCase();
  return m.includes("duplicate") || m.includes("already");
}

function isValidPhone(phone: string): boolean {
  return phone.replace(/\D/g, "").length >= 6;
}

async function applyStudentPhoto(
  studentId: string,
  photo?: StudentPhotoChange,
): Promise<{ ok: true; student?: Student } | { ok: false; error: string }> {
  if (!photo?.file && !photo?.remove) return { ok: true };
  try {
    if (photo.remove) {
      invalidateStudentPhoto(studentId);
      const student = await apiDeleteStudentPhoto(studentId);
      return { ok: true, student };
    }
    if (photo.file) {
      invalidateStudentPhoto(studentId);
      const student = await apiUploadStudentPhoto(studentId, photo.file);
      return { ok: true, student };
    }
    return { ok: true };
  } catch (e) {
    console.error(`[students] photo upload failed for ${studentId}:`, e);
    return { ok: false, error: apiErr(e, "Photo upload failed.") };
  }
}

export async function registerStudent(
  input: StudentInput,
  opts?: {
    skipRefresh?: boolean;
    photo?: StudentPhotoChange;
    /**
     * Register in the place of this student, who is deleted in the same step.
     * The new student may keep their ID.
     */
    replace?: { studentId: string; keepCode: boolean };
  },
): Promise<RegisterResult> {
  await ensureAcademicsLoaded();
  const st = ensure();
  const { classId, error } = resolveClassId(
    input.className,
    input.academicYear,
  );
  if (!classId) return { ok: false, error };
  const sec = resolveSectionId(classId, input.section);
  if (sec.error) return { ok: false, error: sec.error };

  await ensureVillagesLoaded();
  let villageId: string | null | undefined;
  if (input.village?.trim()) {
    villageId = villageIdByName(input.village.trim());
    if (!villageId) {
      return {
        ok: false,
        error: `Village "${input.village}" was not found. Add it under Settings first.`,
      };
    }
  }

  await ensureDistrictsLoaded();
  let districtId: string | null | undefined;
  if (input.district?.trim()) {
    districtId = districtIdByName(input.district.trim());
    if (!districtId) {
      return {
        ok: false,
        error: `District "${input.district}" was not found. Add it under Settings first.`,
      };
    }
  }

  if (!isValidPhone(input.parentPhone)) {
    return {
      ok: false,
      error: "Invalid parent phone number (at least 6 digits).",
    };
  }

  // A replacement may legitimately re-use the departing child's parent and
  // even their name; the server checks what actually clashes.
  if (
    !opts?.replace &&
    isDuplicate(
      st,
      input.parentPhone,
      input.fullName,
      input.className,
      input.section,
    )
  ) {
    return {
      ok: false,
      error:
        "Duplicate student: the same name already exists under this parent in the same class/section.",
    };
  }

  try {
    const body = {
      fullName: input.fullName.trim(),
      gender: input.gender,
      dob: input.dob ?? null,
      phone: input.phone?.trim() || null,
      notes: input.notes?.trim() || null,
      placeOfBirth: input.placeOfBirth?.trim() || null,
      motherName: input.motherName?.trim() || null,
      parentName: input.parentName.trim(),
      parentPhone: input.parentPhone.trim(),
      classId,
      sectionId: sec.sectionId,
      villageId,
      districtId,
      monthlyFee: input.monthlyFee,
      feeStartMode: input.feeStartMode,
      agreementAmount: input.agreementAmount,
      feeWaived: input.feeWaived,
      chargeRegistrationFee: input.chargeRegistrationFee,
    };
    const res = opts?.replace
      ? await apiReplaceStudent(opts.replace.studentId, body, {
          keepCode: opts.replace.keepCode,
        })
      : await apiRegisterStudent(body);

    let student = res.student;
    mergeStudentIntoState(res.student, res.parent);

    if (opts?.photo) {
      const photoRes = await applyStudentPhoto(res.student.id, opts.photo);
      if (!photoRes.ok) {
        await refreshStudents();
        return {
          ok: true,
          student: res.student,
          parentCreated: res.parentCreated,
          parentCode: res.parentCode,
          initialParentPassword: res.initialParentPassword,
          warning: photoRes.error,
        };
      }
      if (photoRes.student) {
        student = photoRes.student;
        mergeStudentIntoState(photoRes.student, res.parent);
      }
    }

    // A replacement removed a student too, so the list is always reloaded.
    const refreshed =
      opts?.skipRefresh && !opts?.replace ? true : await refreshStudents();
    if (!refreshed) {
      mergeStudentIntoState(student, res.parent);
    }
    return {
      ok: true,
      student,
      parentCreated: res.parentCreated,
      parentCode: res.parentCode,
      initialParentPassword: res.initialParentPassword,
    };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to register student.") };
  }
}

export type StudentPatch = Partial<
  Pick<
    Student,
    | "fullName"
    | "gender"
    | "dob"
    | "phone"
    | "className"
    | "section"
    | "village"
    | "monthlyFee"
    | "status"
    | "notes"
    | "placeOfBirth"
    | "district"
    | "motherName"
    | "academicYear"
    | "feeWaived"
  >
> & { parentName?: string; parentPhone?: string };

export async function updateStudent(
  id: string,
  patch: StudentPatch,
  photo?: StudentPhotoChange,
): Promise<RegisterResult> {
  if (patch.className !== undefined || patch.section !== undefined) {
    await ensureAcademicsLoaded();
  }
  const st = ensure();
  const existing = st.students.find((s) => s.id === id);
  if (!existing) return { ok: false, error: "Student not found." };

  let classId: string | undefined;
  let sectionId: string | null | undefined;
  if (patch.className !== undefined) {
    const year = patch.academicYear ?? existing.academicYear;
    const r = resolveClassId(patch.className, year);
    if (!r.classId) return { ok: false, error: r.error };
    classId = r.classId;
    const sec = resolveSectionId(classId, patch.section ?? existing.section);
    if (sec.error) return { ok: false, error: sec.error };
    sectionId = sec.sectionId;
  } else if (patch.section !== undefined) {
    const r = resolveClassId(existing.className, existing.academicYear);
    if (r.classId) {
      const sec = resolveSectionId(r.classId, patch.section);
      if (sec.error) return { ok: false, error: sec.error };
      sectionId = sec.sectionId;
    }
  }

  let villageId: string | null | undefined;
  if (patch.village !== undefined) {
    await ensureVillagesLoaded();
    if (patch.village?.trim()) {
      villageId = villageIdByName(patch.village.trim());
      if (!villageId) {
        return {
          ok: false,
          error: `Village "${patch.village}" was not found. Add it under Settings first.`,
        };
      }
    } else {
      villageId = null;
    }
  }

  let districtId: string | null | undefined;
  if (patch.district !== undefined) {
    await ensureDistrictsLoaded();
    if (patch.district?.trim()) {
      districtId = districtIdByName(patch.district.trim());
      if (!districtId) {
        return {
          ok: false,
          error: `District "${patch.district}" was not found. Add it under Settings first.`,
        };
      }
    } else {
      districtId = null;
    }
  }

  try {
    // The parent details go to the student endpoint, which re-links the child
    // to whoever holds that phone. Sending them to the parent endpoint instead
    // renamed the family the child was wrongly filed under — rewriting the
    // parent of every sibling, and failing outright when the corrected phone
    // already belonged to the real family.
    const res = await apiUpdateStudent(id, {
      fullName: patch.fullName?.trim(),
      gender: patch.gender,
      dob: patch.dob !== undefined ? patch.dob : undefined,
      phone:
        patch.phone !== undefined ? patch.phone?.trim() || null : undefined,
      notes:
        patch.notes !== undefined ? patch.notes?.trim() || null : undefined,
      placeOfBirth:
        patch.placeOfBirth !== undefined
          ? patch.placeOfBirth?.trim() || null
          : undefined,
      motherName:
        patch.motherName !== undefined
          ? patch.motherName?.trim() || null
          : undefined,
      classId,
      sectionId,
      villageId,
      districtId,
      monthlyFee: patch.monthlyFee,
      feeWaived: patch.feeWaived,
      status: patch.status,
      parentName: patch.parentName?.trim() || undefined,
      parentPhone: patch.parentPhone?.trim() || undefined,
    });
    const updated = res.student;

    let student = updated;
    if (photo) {
      const photoRes = await applyStudentPhoto(id, photo);
      if (!photoRes.ok) {
        await refreshStudents();
        return { ok: true, student: updated, warning: photoRes.error };
      }
      if (photoRes.student) {
        student = photoRes.student;
        mergeStudentIntoState(photoRes.student);
      }
    }

    // refreshStudents carries the parents list with it, so a re-link that
    // created or retired a family is reflected without a second call.
    const refreshed = await refreshStudents();
    if (!refreshed) mergeStudentIntoState(student);
    return {
      ok: true,
      student,
      parentCreated: res.parentCreated,
      parentCode: res.parentCode,
      initialParentPassword: res.initialParentPassword,
      movedToParentName: res.movedToParentName,
    };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to update student.") };
  }
}

/**
 * Record mothers' names for many students: one small request each, a few at a
 * time, and a single refresh at the end rather than one per student.
 */
export async function saveMotherNames(
  entries: { id: string; motherName: string }[],
): Promise<{ saved: number; failed: number }> {
  let saved = 0;
  const queue = [...entries];
  const worker = async () => {
    for (let e = queue.shift(); e; e = queue.shift()) {
      try {
        await apiUpdateStudent(e.id, { motherName: e.motherName.trim() });
        saved += 1;
      } catch {
        /* counted below; the dialog keeps what was typed for another try */
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  await refreshStudents();
  return { saved, failed: entries.length - saved };
}

export interface DeleteResult {
  ok: boolean;
  parentDeleted: boolean;
  error?: string;
}

export async function deleteStudent(id: string): Promise<DeleteResult> {
  const st = ensure();
  if (!st.students.some((s) => s.id === id)) {
    return { ok: false, parentDeleted: false, error: "Student not found." };
  }
  try {
    const res = await apiDeleteStudent(id);
    await refreshStudents();
    return { ok: true, parentDeleted: res.parentDeleted };
  } catch (e) {
    return {
      ok: false,
      parentDeleted: false,
      error: apiErr(e, "Failed to delete student."),
    };
  }
}

/** Delete several students at once (multi-select). IDs are retired, not reused. */
export async function bulkDeleteStudents(ids: string[]): Promise<{
  ok: boolean;
  deletedCount: number;
  parentsDeleted: number;
  error?: string;
}> {
  if (ids.length === 0) {
    return {
      ok: false,
      deletedCount: 0,
      parentsDeleted: 0,
      error: "Nothing selected.",
    };
  }
  try {
    const res = await apiBulkDeleteStudents(ids);
    await refreshStudents();
    return {
      ok: true,
      deletedCount: res.deletedCount,
      parentsDeleted: res.parentsDeleted,
    };
  } catch (e) {
    return {
      ok: false,
      deletedCount: 0,
      parentsDeleted: 0,
      error: apiErr(e, "Failed to delete students."),
    };
  }
}

// ---------------------------------------------------------------------------
// Bulk import
// ---------------------------------------------------------------------------

export interface ImportRow {
  fullName?: string;
  gender?: string;
  parentName?: string;
  parentPhone?: string;
  className?: string;
  section?: string;
  village?: string;
  monthlyFee?: string;
  /** Traditional-template columns — absent on a standard-template file. */
  serial?: string;
  dob?: string;
  phone?: string;
  placeOfBirth?: string;
  district?: string;
  motherName?: string;
  /** Only in files of a school that has divisions; checked against the class. */
  division?: string;
  [key: string]: string | undefined;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  failed: number;
  errors: { row: number; message: string }[];
}

export interface ImportPreviewRow {
  row: number;
  data: ImportRow;
  status: "valid" | "duplicate" | "invalid";
  message?: string;
}

function importRowKey(row: ImportRow): string {
  return [
    norm(row.parentPhone ?? ""),
    norm(row.fullName ?? ""),
    norm(row.className ?? ""),
    norm(row.section ?? ""),
  ].join("|");
}

/**
 * A file says "Grade 1" and names the division; the school may keep that class
 * as "Grade 1 (TQ)" (see resolveClassName). Without a division such a name
 * could be either one, so the row is asked for it rather than guessed at.
 */
function classInDivision(row: ImportRow, academicYear: string): { row: ImportRow; error?: string } {
  const typed = row.className?.trim();
  const divisions = activeDivisions();
  if (!typed || divisions.length === 0) return { row };
  const names = getAcademicsState()
    .classes.filter((c) => c.academicYear === academicYear)
    .map((c) => c.name);
  const own = (division: string) =>
    names.find((n) => norm(n) === norm(classNameInDivision(typed, division)));

  const wanted = row.division?.trim();
  if (wanted) {
    const name = own(wanted);
    return { row: name ? { ...row, className: name } : row };
  }
  const twins = divisions.map((d) => own(d.name)).filter((n) => n && norm(n) !== norm(typed));
  return names.some((n) => norm(n) === norm(typed)) && twins.length > 0
    ? { row, error: `More than one division has "${typed}" (${[typed, ...twins].join(", ")}). Fill in the Division column.` }
    : { row };
}

/**
 * A student's division is their class's, so the column is a check rather than
 * a second place to keep it: a row naming the wrong one is refused instead of
 * the student quietly landing in the other part of the school. Blank is fine.
 */
function divisionMismatch(className: string, division?: string): string | undefined {
  const wanted = division?.trim();
  const divisions = activeDivisions();
  if (!wanted || divisions.length === 0) return undefined;
  const named = divisions.find((d) => norm(d.name) === norm(wanted));
  if (!named) {
    return `Division "${wanted}" was not found. This school has: ${divisions.map((d) => d.name).join(", ")}.`;
  }
  const actual = divisions.find((d) => d.id === divisionInUseOfClass(className));
  if (actual?.id === named.id) return undefined;
  return actual
    ? `Class "${className}" is in ${actual.name}, not ${named.name}.`
    : `Class "${className}" is not in any division yet. Put it in ${named.name} under Settings → Divisions first.`;
}

function validateImportRow(
  typed: ImportRow,
  line: number,
  academicYear: string,
  seenInFile: Set<string>,
): ImportPreviewRow {
  const { row, error: whichDivision } = classInDivision(typed, academicYear);
  if (whichDivision) {
    return { row: line, data: row, status: "invalid", message: whichDivision };
  }
  const fullName = row.fullName?.trim();
  const genderRaw = row.gender?.trim().toUpperCase();
  const parentName = row.parentName?.trim();
  const parentPhone = row.parentPhone?.trim();
  const className = row.className?.trim();
  const section = row.section?.trim() || null;
  const feeRaw = row.monthlyFee?.trim();

  if (!fullName || !parentName || !parentPhone || !className) {
    return {
      row: line,
      data: row,
      status: "invalid",
      message: "Missing required field(s).",
    };
  }
  if (genderRaw !== "MALE" && genderRaw !== "FEMALE") {
    return {
      row: line,
      data: row,
      status: "invalid",
      message: `Invalid gender "${row.gender}". Use MALE or FEMALE.`,
    };
  }
  if (!isValidPhone(parentPhone)) {
    return {
      row: line,
      data: row,
      status: "invalid",
      message: "Invalid parent phone (at least 6 digits).",
    };
  }
  const monthlyFee = Number(feeRaw);
  if (!feeRaw || Number.isNaN(monthlyFee) || monthlyFee < 0) {
    return {
      row: line,
      data: row,
      status: "invalid",
      message: "Invalid or missing monthly fee.",
    };
  }

  const key = importRowKey(row);
  if (seenInFile.has(key)) {
    return {
      row: line,
      data: row,
      status: "duplicate",
      message: "Duplicate row in file.",
    };
  }
  seenInFile.add(key);

  const { classId, error: classErr } = resolveClassId(className, academicYear);
  if (!classId) {
    return { row: line, data: row, status: "invalid", message: classErr };
  }
  const divisionErr = divisionMismatch(className, row.division);
  if (divisionErr) {
    return { row: line, data: row, status: "invalid", message: divisionErr };
  }
  const sec = resolveSectionId(classId, section);
  if (sec.error) {
    return { row: line, data: row, status: "invalid", message: sec.error };
  }
  // Only present on the traditional template. Blank is fine — the field is
  // optional — but a value that isn't a real date would silently import as
  // "Invalid Date", so it is rejected with the row number instead.
  const dobRaw = row.dob?.trim();
  if (dobRaw && Number.isNaN(new Date(dobRaw).getTime())) {
    return {
      row: line,
      data: row,
      status: "invalid",
      message: `Invalid date of birth "${dobRaw}". Use YYYY-MM-DD.`,
    };
  }

  const villageRaw = row.village?.trim();
  if (villageRaw && !villageIdByName(villageRaw)) {
    return {
      row: line,
      data: row,
      status: "invalid",
      message: `Village "${villageRaw}" was not found. Add it under Settings first, or leave the column blank.`,
    };
  }

  // Only present on the traditional template.
  const districtRaw = row.district?.trim();
  if (districtRaw && !districtIdByName(districtRaw)) {
    return {
      row: line,
      data: row,
      status: "invalid",
      message: `District "${districtRaw}" was not found. Add it under Settings first, or leave the column blank.`,
    };
  }

  const st = ensure();
  if (isDuplicate(st, parentPhone, fullName, className, section)) {
    return {
      row: line,
      data: row,
      status: "duplicate",
      message: "Student already exists in this class/section.",
    };
  }

  return { row: line, data: row, status: "valid" };
}

export async function previewImport(
  rows: ImportRow[],
  academicYear: string,
): Promise<ImportPreviewRow[]> {
  await ensureAcademicsLoaded();
  await ensureVillagesLoaded();
  await ensureDistrictsLoaded();
  const seenInFile = new Set<string>();
  return rows.map((row, i) =>
    validateImportRow(row, i + 2, academicYear, seenInFile),
  );
}

export async function bulkImport(
  rows: ImportRow[],
  academicYear: string,
): Promise<ImportResult> {
  await ensureAcademicsLoaded();
  await ensureVillagesLoaded();
  await ensureDistrictsLoaded();
  const result: ImportResult = {
    imported: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };
  const seenInFile = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const line = i + 2;
    const preview = validateImportRow(rows[i]!, line, academicYear, seenInFile);
    const row = preview.data;

    if (preview.status === "invalid") {
      result.failed++;
      result.errors.push({
        row: line,
        message: preview.message ?? "Invalid row.",
      });
      continue;
    }
    if (preview.status === "duplicate") {
      result.skipped++;
      result.errors.push({ row: line, message: preview.message ?? "Skipped." });
      continue;
    }

    const fullName = row.fullName!.trim();
    const genderRaw = row.gender!.trim().toUpperCase() as Gender;
    const parentName = row.parentName!.trim();
    const parentPhone = row.parentPhone!.trim();
    const className = row.className!.trim();
    const section = row.section?.trim() || null;
    const village = row.village?.trim() || null;
    const monthlyFee = Number(row.monthlyFee!.trim());

    const res = await registerStudent(
      {
        fullName,
        gender: genderRaw,
        parentName,
        parentPhone,
        className,
        section,
        village,
        monthlyFee,
        academicYear,
        status: "ACTIVE",
        // Traditional-template columns. Undefined on a standard-template
        // file, so those imports behave exactly as they always have.
        dob: row.dob?.trim() || null,
        phone: row.phone?.trim() || null,
        placeOfBirth: row.placeOfBirth?.trim() || null,
        district: row.district?.trim() || null,
        motherName: row.motherName?.trim() || null,
      },
      { skipRefresh: true },
    );
    if (res.ok) result.imported++;
    else if (isDuplicateError(res.error)) {
      result.skipped++;
      result.errors.push({ row: line, message: res.error ?? "Duplicate." });
    } else {
      result.failed++;
      result.errors.push({ row: line, message: res.error ?? "Failed." });
    }
  }

  if (result.imported > 0) await refreshStudents();
  return result;
}

// ---------------------------------------------------------------------------
// Parents
// ---------------------------------------------------------------------------

export function getParent(id: string): Parent | null {
  return ensure().parents.find((p) => p.id === id || p.code === id) ?? null;
}

export interface ParentWithChildren extends Parent {
  children: Student[];
}

export function getParentWithChildren(id: string): ParentWithChildren | null {
  const st = ensure();
  const parent = st.parents.find((p) => p.id === id || p.code === id);
  if (!parent) return null;
  return {
    ...parent,
    children: st.students.filter((s) => s.parentId === parent.id),
  };
}

export interface ParentListRow extends Parent {
  childCount: number;
}

export function listParents(st: StudentsState): ParentListRow[] {
  const counts = new Map<string, number>();
  for (const s of st.students) {
    counts.set(s.parentId, (counts.get(s.parentId) ?? 0) + 1);
  }
  return st.parents.map((p) => ({ ...p, childCount: counts.get(p.id) ?? 0 }));
}

export interface ParentAdminSummary {
  totalParents: number;
  activeParents: number;
  inactiveParents: number;
  totalChildren: number;
  multiChildFamilies: number;
  registeredThisMonth: number;
}

export function summarizeParents(st: StudentsState): ParentAdminSummary {
  const rows = listParents(st);
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  let active = 0,
    inactive = 0,
    multi = 0,
    regMonth = 0,
    children = 0;
  for (const p of rows) {
    if (p.status === "ACTIVE") active++;
    else inactive++;
    if (p.childCount > 1) multi++;
    if (new Date(p.registrationDate).getTime() >= monthStart) regMonth++;
    children += p.childCount;
  }
  return {
    totalParents: rows.length,
    activeParents: active,
    inactiveParents: inactive,
    totalChildren: children,
    multiChildFamilies: multi,
    registeredThisMonth: regMonth,
  };
}

export interface ParentDashboardSummary {
  totalChildren: number;
  activeStudents: number;
  /** null where the school has no record to show — rendered as a dash. */
  outstandingFees: number | null;
  totalFeesPaid: number | null;
  upcomingExams: number | null;
  activeQuizzes: number | null;
  attendancePercentage: number | null;
  latestGrade: string | null;
}

/**
 * The headline cards on a parent's profile.
 *
 * Every figure here except the two child counts used to be generated from the
 * student's code: outstanding was `monthlyFee * 2` when a character of the
 * code happened to be high enough, fees paid was `monthlyFee * (6 + seed%3)`,
 * attendance was `88 + code.length % 10`, and the latest grade was picked
 * from a list by how many children the family had. A school read those as its
 * own records.
 *
 * Money now comes from the caller, which has the family's real ledgers, and
 * anything without a source is `null` — shown as a dash. A dash is honest;
 * an invented 95% is not.
 */
export function parentDashboard(
  parentId: string,
  st: StudentsState,
  fees?: { outstanding: number; paid: number },
): ParentDashboardSummary {
  const children = st.students.filter((s) => s.parentId === parentId);
  return {
    totalChildren: children.length,
    activeStudents: children.filter((s) => s.status === "ACTIVE").length,
    outstandingFees: fees?.outstanding ?? null,
    totalFeesPaid: fees?.paid ?? null,
    upcomingExams: null,
    activeQuizzes: null,
    attendancePercentage: null,
    latestGrade: null,
  };
}

export type ParentPatch = Partial<
  Pick<
    Parent,
    | "name"
    | "phone"
    | "altPhone"
    | "email"
    | "address"
    | "occupation"
    | "status"
  >
>;

export async function updateParent(
  id: string,
  patch: ParentPatch,
): Promise<{ ok: boolean; error?: string; parent?: Parent }> {
  const st = ensure();
  if (!st.parents.some((p) => p.id === id)) {
    return { ok: false, error: "Parent not found." };
  }
  try {
    const parent = await apiUpdateParent(id, {
      name: patch.name?.trim(),
      phone: patch.phone?.trim(),
      altPhone:
        patch.altPhone !== undefined
          ? patch.altPhone?.trim() || null
          : undefined,
      email:
        patch.email !== undefined ? patch.email?.trim() || null : undefined,
      address:
        patch.address !== undefined ? patch.address?.trim() || null : undefined,
      occupation:
        patch.occupation !== undefined
          ? patch.occupation?.trim() || null
          : undefined,
      status: patch.status,
    });
    await refreshStudents();
    return { ok: true, parent };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to update parent.") };
  }
}

export async function setParentStatus(id: string, status: ParentStatus) {
  return updateParent(id, { status });
}

/**
 * Reset the parent's portal password on the SERVER (persisted) and return the
 * new one-time password to show the admin. Previously this only mutated local
 * state, so the parent could never actually log in with the shown password.
 */
export async function resetParentPassword(
  id: string,
  customPassword?: string,
): Promise<{ ok: boolean; password?: string; error?: string }> {
  const st = ensure();
  if (!st.parents.some((p) => p.id === id)) {
    return { ok: false, error: "Parent not found." };
  }
  try {
    const { password } = await apiResetParentPassword(id, customPassword);
    setState({
      ...st,
      parents: st.parents.map((p) => (p.id === id ? { ...p, password } : p)),
    });
    return { ok: true, password };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to reset password.") };
  }
}

/** Blocked (with the children's names in the error) if the parent still guards any student. */
export async function deleteParent(
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  const st = ensure();
  if (!st.parents.some((p) => p.id === id)) {
    return { ok: false, error: "Parent not found." };
  }
  try {
    await apiDeleteParent(id);
    await refreshStudents();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to delete parent.") };
  }
}

export function changeParentPassword(
  id: string,
  _current: string,
  next: string,
): { ok: boolean; error?: string } {
  const st = ensure();
  if (!st.parents.some((p) => p.id === id)) {
    return { ok: false, error: "Parent not found." };
  }
  if (next.length < 6) {
    return { ok: false, error: "New password must be at least 6 characters." };
  }
  setState({
    ...st,
    parents: st.parents.map((p) =>
      p.id === id ? { ...p, password: next } : p,
    ),
  });
  return { ok: true };
}

export function resetStudents() {
  void refreshStudents();
}

// ---------------------------------------------------------------------------
// React hook
// ---------------------------------------------------------------------------

export function useStudentsState(): StudentsState {
  return useSyncExternalStore(subscribeToShown, getShownState, () => EMPTY);
}

export function useStudentsRefresh(): { loading: boolean; failed: boolean } {
  return useSyncExternalStore(subscribe, getRefreshSnapshot, () => ({
    loading: false,
    failed: false,
  }));
}

export type { Gender, Parent, Student, StudentStatus, StudentWithParent };
