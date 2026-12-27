"use client";

import { withDivision } from "@/lib/academics/store";
import { api } from "@/lib/api";
import type { StudentAttendanceStatus, TeacherAttendanceStatus } from "./types";

type ApiAttendanceStatus = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";

export interface ApiStudentRosterItem {
  id: string;
  code: string;
  fullName: string;
  gender: string;
  status: ApiAttendanceStatus | null;
  note?: string | null;
  /** The student's S/N in the class register, as on the students page. */
  serialNo?: number | null;
}

export interface ApiStudentRosterResponse {
  date: string;
  /** How many of these children already have a mark on this day. */
  markedCount?: number;
  roster: ApiStudentRosterItem[];
}

export interface ApiShift {
  id: string;
  name: string;
  startTime: string | null;
  endTime: string | null;
  /** When this shift's register locks for officers; null keeps the class's or school's. */
  lockTime?: string | null;
  /** The classes that take this register. Empty = every class. */
  classIds?: string[];
  orderIndex: number;
  status: "ACTIVE" | "INACTIVE";
}

export interface ApiStudentDashboardResponse {
  date: string;
  PRESENT: number;
  ABSENT: number;
  LATE: number;
  EXCUSED: number;
  total: number;
  presentPercentage: number;
}

export interface ApiTeacherRosterItem {
  id: string;
  code: string;
  fullName: string;
  shifts: string[];
  status: ApiAttendanceStatus | null;
}

export interface ApiTeacherRosterResponse {
  date: string;
  shift: string;
  roster: ApiTeacherRosterItem[];
}

export interface ApiTeacherDashboardResponse {
  date: string;
  shift: string;
  PRESENT: number;
  ABSENT: number;
  LATE: number;
  EXCUSED: number;
  total: number;
  attendanceRate: number;
}

export function mapTeacherStatusToApi(
  status: TeacherAttendanceStatus,
): ApiAttendanceStatus {
  return status === "LEAVE" ? "EXCUSED" : status;
}

export function mapTeacherStatusFromApi(
  status: ApiAttendanceStatus,
): TeacherAttendanceStatus {
  return status === "EXCUSED" ? "LEAVE" : status;
}

export async function apiStudentRoster(
  classId: string,
  date: string,
  sectionId?: string | null,
  shiftId?: string | null,
): Promise<ApiStudentRosterResponse> {
  const params = new URLSearchParams({ classId, date });
  if (sectionId) params.set("sectionId", sectionId);
  if (shiftId) params.set("shiftId", shiftId);
  return api<ApiStudentRosterResponse>(`/student-attendance?${params}`);
}

export async function apiMarkStudentAttendance(body: {
  classId: string;
  sectionId?: string | null;
  shiftId?: string | null;
  date: string;
  records: { studentId: string; status: StudentAttendanceStatus; note?: string | null }[];
}): Promise<{
  date: string;
  marked: number;
  skipped: number;
  /** Rows that already carried someone else's mark and were replaced. */
  overwritten: number;
  overwrittenFrom: string[];
}> {
  return api("/student-attendance/mark", { method: "POST", body });
}

/**
 * Everything the attendance dashboard draws, in one request.
 *
 * One call rather than five, because a dashboard that fires a request per card
 * shows a school five different moments as though they were one.
 */
export interface AttendanceOverview {
  date: string;
  days: number;
  today: {
    PRESENT: number;
    ABSENT: number;
    LATE: number;
    EXCUSED: number;
    total: number;
    /** Active children in scope — what a complete day would have marked. */
    expected: number;
    rate: number;
  };
  completion: {
    expected: number;
    taken: number;
    pending: number;
    percent: number;
  };
  /** Yesterday's rate, or null when yesterday was not marked. */
  previousRate: number | null;
  gender: {
    male: { present: number; marked: number; rate: number };
    female: { present: number; marked: number; rate: number };
  };
  /** One row per class/section/shift — the unit somebody sits down and takes. */
  registers: {
    classId: string;
    className: string;
    section: string;
    shift: string;
    total: number;
    marked: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    state: string;
  }[];
  trend: { date: string; rate: number; marked: number }[];
  byClass: { classId: string; className: string; rate: number; marked: number }[];
  mostAbsent: {
    studentId: string;
    code: string;
    fullName: string;
    className: string;
    absences: number;
  }[];
}

export async function apiAttendanceOverview(
  date: string,
  days = 14,
): Promise<AttendanceOverview> {
  return api<AttendanceOverview>(
    `/student-attendance/overview?${withDivision(
      new URLSearchParams({ date, days: String(days) }),
    )}`,
  );
}

export async function apiStudentDashboard(
  date: string,
  classId?: string,
  sectionId?: string,
  shiftId?: string,
): Promise<ApiStudentDashboardResponse> {
  const params = new URLSearchParams({ date });
  if (classId) params.set("classId", classId);
  if (sectionId) params.set("sectionId", sectionId);
  if (shiftId) params.set("shiftId", shiftId);
  return api<ApiStudentDashboardResponse>(
    `/student-attendance/dashboard?${params}`,
  );
}

/**
 * Attendance Shift Management — a school's own standalone list of named
 * sessions ("Morning", "Afternoon") used to tag attendance, independent of
 * the timetable module.
 */
export async function apiListAttendanceShifts(
  includeInactive = false,
): Promise<ApiShift[]> {
  return api<ApiShift[]>(
    `/attendance-shifts${includeInactive ? "?includeInactive=true" : ""}`,
  );
}

export interface SaveAttendanceShiftBody {
  name: string;
  startTime?: string | null;
  endTime?: string | null;
  lockTime?: string | null;
  classIds?: string[];
}

export async function apiCreateAttendanceShift(
  body: SaveAttendanceShiftBody,
): Promise<ApiShift> {
  return api<ApiShift>("/attendance-shifts", { method: "POST", body });
}

export async function apiUpdateAttendanceShift(
  id: string,
  body: SaveAttendanceShiftBody,
): Promise<ApiShift> {
  return api<ApiShift>(`/attendance-shifts/${id}`, { method: "PATCH", body });
}

/** What is riding on a shift, asked before anyone deletes one for good. */
export interface ApiShiftUsage {
  id: string;
  name: string;
  status: "ACTIVE" | "INACTIVE";
  studentAttendance: number;
  teacherAttendance: number;
  teacherAssignments: number;
  teachers: number;
  officerGrants: number;
  firstDate: string | null;
  lastDate: string | null;
}

export async function apiAttendanceShiftUsage(
  id: string,
): Promise<ApiShiftUsage> {
  return api<ApiShiftUsage>(`/attendance-shifts/${id}/usage`);
}

export async function apiDeleteAttendanceShift(
  id: string,
  hard = false,
): Promise<{ success: boolean; deleted: boolean; attendanceKept?: number }> {
  return api(`/attendance-shifts/${id}${hard ? "?hard=true" : ""}`, {
    method: "DELETE",
  });
}

export interface ApiAttendanceReportRow {
  studentId: string;
  student: string;
  code: string;
  className: string;
  section: string;
  shift: string;
  date: string;
  status: string;
  note?: string;
}

export interface ApiAttendanceReportData {
  columns: { key: string; label: string; mono?: boolean }[];
  rows: ApiAttendanceReportRow[];
  summary: { label: string; value: string }[];
}

/**
 * The Student Attendance page's own Reports tab — computed server-side from
 * StudentAttendance directly (see AttendanceReportsService.daily), not by
 * replaying the roster fetch used for marking attendance.
 */
export async function apiStudentDailyAttendanceReport(filters: {
  academicYear: string;
  date?: string;
  className?: string;
  section?: string;
  status?: string;
  shiftId?: string;
  search?: string;
}): Promise<ApiAttendanceReportData> {
  const params = new URLSearchParams({ academicYear: filters.academicYear });
  for (const key of ["date", "className", "section", "status", "shiftId", "search"] as const) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  return api<ApiAttendanceReportData>(
    `/reports/attendance-reports/student-daily?${params.toString()}`,
  );
}

/**
 * Catch-up marking — the window a school opens to enter months it kept on
 * paper. Closed (or never opened) is the normal state; `window` is null then.
 */
export interface ApiBackfillWindow {
  open: boolean;
  from: string;
  to: string;
  openedByUserId?: string | null;
  openedByName?: string | null;
  openedAt?: string | null;
  closedAt?: string | null;
}

export interface ApiBackfillState {
  /** Today where the school is, not where the server is. */
  today: string;
  window: ApiBackfillWindow | null;
  academicYear: {
    name: string;
    start: string;
    end: string;
    /** False when the year's own dates cannot bound anything (end <= start). */
    usable: boolean;
  } | null;
}

export async function apiBackfillState(): Promise<ApiBackfillState> {
  return api<ApiBackfillState>("/student-attendance/backfill");
}

export async function apiOpenBackfill(
  from: string,
  to: string,
): Promise<ApiBackfillWindow> {
  return api<ApiBackfillWindow>("/student-attendance/backfill/open", {
    method: "POST",
    body: { from, to },
  });
}

export async function apiCloseBackfill(): Promise<ApiBackfillWindow> {
  return api<ApiBackfillWindow>("/student-attendance/backfill/close", {
    method: "POST",
  });
}

export interface ApiMonthStatusDay {
  date: string;
  /** How many children on this day already have a mark. */
  marked: number;
  /** Of those, how many were not simply present. */
  notPresent: number;
  future: boolean;
}

export interface ApiMonthStatus {
  year: number;
  month: number;
  onRoll: number;
  days: ApiMonthStatusDay[];
}

export async function apiMonthStatus(opts: {
  classId: string;
  year: number;
  month: number;
  sectionId?: string | null;
  shiftId?: string | null;
}): Promise<ApiMonthStatus> {
  const params = new URLSearchParams({
    classId: opts.classId,
    year: String(opts.year),
    month: String(opts.month),
  });
  if (opts.sectionId) params.set("sectionId", opts.sectionId);
  if (opts.shiftId) params.set("shiftId", opts.shiftId);
  return api<ApiMonthStatus>(`/student-attendance/month-status?${params}`);
}

export async function apiTeacherRoster(
  shift: string,
  date: string,
): Promise<ApiTeacherRosterResponse> {
  const params = new URLSearchParams({ shift, date });
  return api<ApiTeacherRosterResponse>(`/teacher-attendance?${params}`);
}

export async function apiMarkTeacherAttendance(body: {
  shift: string;
  date: string;
  records: { teacherId: string; status: ApiAttendanceStatus }[];
}): Promise<{ date: string; shift: string; marked: number; skipped: number }> {
  return api("/teacher-attendance/mark", { method: "POST", body });
}

export async function apiTeacherDashboard(
  date: string,
  shift?: string,
): Promise<ApiTeacherDashboardResponse> {
  const params = new URLSearchParams({ date });
  if (shift) params.set("shift", shift);
  return api<ApiTeacherDashboardResponse>(
    `/teacher-attendance/dashboard?${params}`,
  );
}

// ── Attendance officers ────────────────────────────────────────────────────
// Where each officer may take attendance. A null section means the whole
// class; a null shift means every shift — both widen rather than restrict.

export interface AttendanceGrant {
  id: string;
  classId: string;
  sectionId: string | null;
  shiftId: string | null;
  class: { id: string; name: string };
  section: { id: string; name: string } | null;
  shift: { id: string; name: string } | null;
}

export interface AttendanceOfficer {
  id: string;
  username: string;
  fullName: string | null;
  status: string;
  createdAt: string;
  assignments: AttendanceGrant[];
}

export interface GrantInput {
  classId: string;
  sectionId?: string | null;
  shiftId?: string | null;
}

export const apiListAttendanceOfficers = () =>
  api<AttendanceOfficer[]>("/attendance-officers");

export const apiSetAttendanceAssignments = (
  userId: string,
  assignments: GrantInput[],
) =>
  api<{
    count: number;
    conflicts: {
      officer: string;
      className: string;
      section: string | null;
      shift: string | null;
    }[];
  }>("/attendance-officers/assignments", {
    method: "POST",
    body: { userId, assignments },
  });

/** The classes the signed-in account may take attendance for. */
export const apiMyAttendanceAssignments = () =>
  api<AttendanceGrant[]>("/student-attendance/my-assignments");

/** One register on one day, as it stands for the officer who holds it. */
export interface MyDayRegister {
  id: string;
  classId: string;
  className: string;
  sectionId: string | null;
  sectionName: string | null;
  shiftId: string | null;
  shiftName: string | null;
  total: number;
  marked: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  state: "EMPTY" | "NOT_STARTED" | "PARTIAL" | "DONE";
  markedByOthers: string[];
  lastMarkedAt: string | null;
}

/** Every register this account holds for one day, with how far each has got. */
export const apiMyAttendanceDay = (date: string) =>
  api<{ date: string; registers: MyDayRegister[] }>(
    `/student-attendance/my-day?date=${encodeURIComponent(date)}`,
  );

// ── Admin monitoring ───────────────────────────────────────────────────────

export interface MonitoringRegister {
  classId: string;
  className: string;
  shiftId: string | null;
  shiftName: string | null;
  total: number;
  marked: number;
  present: number;
  absent: number;
  state: "TAKEN" | "PARTIAL" | "NOT_TAKEN" | "EMPTY";
  takenBy: { userId: string; name: string; role: string | null }[];
  firstMarkedAt: string | null;
  /** Taken after the school lock time — administrators are exempt from it. */
  afterLock: boolean;
}

export interface OfficerPerformance {
  userId: string;
  name: string;
  username: string;
  status: string;
  assignments: number;
  expected: number;
  taken: number;
  missed: number;
  studentsMarked: number;
  rate: number | null;
}

/** Every register for one day and who took it, including the untaken ones. */
export const apiAttendanceMonitoring = (date: string) =>
  api<{ date: string; lockTime: string | null; registers: MonitoringRegister[] }>(
    `/attendance-officers/monitoring?date=${encodeURIComponent(date)}`,
  );

/** How each officer kept up over a range, measured against their own grants. */
export const apiOfficerPerformance = (from: string, to: string) =>
  api<{
    from: string;
    to: string;
    schoolDays: number;
    officers: OfficerPerformance[];
  }>(
    `/attendance-officers/performance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );

/**
 * Attendance time rules — a class's own register times, for a class that
 * starts earlier or later than the rest of the school.
 */
export interface ApiAttendanceTimes {
  startTime: string;
  lateTime: string;
  endTime: string;
  lockTime: string;
}

export interface ApiAttendanceTimeRule {
  id: string;
  name: string;
  mode: "SHIFTED" | "FIXED";
  offsetMinutes: number;
  startTime: string | null;
  lateTime: string | null;
  endTime: string | null;
  lockTime: string | null;
  times: ApiAttendanceTimes;
  classes: { id: string; name: string }[];
}

export interface ApiAttendanceTimeRules {
  school: ApiAttendanceTimes;
  rules: ApiAttendanceTimeRule[];
  classes: { id: string; name: string; ruleId: string | null }[];
}

export interface SaveAttendanceTimeRuleBody {
  name: string;
  mode: "SHIFTED" | "FIXED";
  offsetMinutes: number;
  startTime?: string | null;
  lateTime?: string | null;
  endTime?: string | null;
  lockTime?: string | null;
}

export function apiListAttendanceTimeRules(): Promise<ApiAttendanceTimeRules> {
  return api<ApiAttendanceTimeRules>("/attendance-time-rules");
}

export function apiSaveAttendanceTimeRule(
  id: string | null,
  body: SaveAttendanceTimeRuleBody,
): Promise<{ id: string }> {
  return id
    ? api(`/attendance-time-rules/${id}`, { method: "PATCH", body })
    : api("/attendance-time-rules", { method: "POST", body });
}

export function apiAssignAttendanceTimeRule(
  id: string,
  classIds: string[],
): Promise<{ assigned: number; released: number }> {
  return api(`/attendance-time-rules/${id}/classes`, {
    method: "PUT",
    body: { classIds },
  });
}

export function apiDeleteAttendanceTimeRule(
  id: string,
): Promise<{ success: boolean; classesBackOnSchoolTimes: number }> {
  return api(`/attendance-time-rules/${id}`, { method: "DELETE" });
}

export function apiClassAttendanceTimes(classId: string): Promise<{
  classId: string;
  rule: { id: string; name: string } | null;
  times: ApiAttendanceTimes;
  school: ApiAttendanceTimes;
}> {
  return api(`/attendance-time-rules/class/${classId}`);
}

/** One day of a class with every roll call (shift) side by side. */
export interface ApiAttendanceSessions {
  date: string;
  className: string;
  columns: { id: string | null; name: string; startTime: string | null }[];
  taken: number[];
  rows: {
    id: string;
    code: string;
    fullName: string;
    gender: string;
    serialNo: number | null;
    statuses: (ApiAttendanceStatus | null)[];
    missedSome: boolean;
    absentAll: boolean;
  }[];
  summary: { students: number; missedSome: number; absentAll: number };
}

export function apiAttendanceSessions(
  classId: string,
  date: string,
  sectionId?: string | null,
): Promise<ApiAttendanceSessions> {
  const params = new URLSearchParams({ classId, date });
  if (sectionId) params.set("sectionId", sectionId);
  return api<ApiAttendanceSessions>(`/student-attendance/sessions?${params}`);
}
