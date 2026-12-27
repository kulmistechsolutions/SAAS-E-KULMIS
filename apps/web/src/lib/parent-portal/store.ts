"use client";

import { useSyncExternalStore } from "react";
import { ApiError } from "@/lib/api";
import { attendanceHistory } from "@/lib/students/history";
import {
  changeParentPassword,
  getParent,
  getParentWithChildren,
  type ParentDashboardSummary,
} from "@/lib/students/store";
import type { Parent, Student } from "@/lib/students/types";
import {
  apiPortalAnnouncements,
  apiPortalAttendance,
  apiPortalAuthUser,
  apiPortalChildren,
  apiPortalFees,
  apiPortalLogin,
  apiPortalLogout,
  apiPortalMe,
  apiPortalNotifications,
  apiPortalResults,
  mapPortalAnnouncement,
  mapPortalChild,
  mapPortalNotification,
  type PortalAuthUser,
} from "./api";
import { portalDevice } from "./format";
import type {
  PortalAnnouncement,
  PortalAuditAction,
  PortalAuditEntry,
  PortalNotification,
  PortalSession,
  PortalState,
} from "./types";
import type { FeePayment } from "@/lib/fees/types";
import type { StudentExamResult } from "@/lib/examinations/types";
import type { PromotionRow } from "@/lib/students/history";

const EMPTY: PortalState = {
  session: null,
  selectedChildByParent: {},
  announcements: [],
  notifications: [],
  audit: [],
  parentProfile: null,
};

let state: PortalState | null = null;
let childrenCache: Student[] = [];
let authUser: PortalAuthUser | null = null;
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  listeners.forEach((l) => l());
}

function ensure(): PortalState {
  if (state) return state;
  if (typeof window === "undefined") return EMPTY;
  const raw = localStorage.getItem("ekulmis_parent_portal_session_v1");
  if (raw) {
    try {
      const session = JSON.parse(raw) as PortalSession;
      state = { ...EMPTY, session };
      void refreshPortalData();
      return state;
    } catch {
      /* fall through */
    }
  }
  state = EMPTY;
  return state;
}

function setState(next: PortalState) {
  state = next;
  emit();
}

function apiErr(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

export async function refreshPortalData(): Promise<void> {
  if (!ensure().session) return;
  try {
    const [me, children, announcements, notifications] = await Promise.all([
      apiPortalMe(),
      apiPortalChildren(),
      apiPortalAnnouncements(),
      apiPortalNotifications(),
    ]);
    childrenCache = children.map(mapPortalChild);
    const parentId = ensure().session!.parentId;
    setState({
      ...ensure(),
      parentProfile: me,
      announcements: announcements.map(mapPortalAnnouncement),
      notifications: notifications.map((n) => mapPortalNotification(n, parentId)),
    });
  } catch {
    /* keep cache */
  }
}

export function getPortalState(): PortalState {
  return ensure();
}

export function usePortalState(): PortalState {
  return useSyncExternalStore(subscribe, getPortalState, () => EMPTY);
}

function clientIp(): string {
  return "127.0.0.1";
}

export function logPortalAudit(
  parentId: string,
  action: PortalAuditAction,
  studentId: string | null = null,
  detail?: string,
) {
  const s = ensure();
  const entry: PortalAuditEntry = {
    id: `pa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    parentId,
    studentId,
    action,
    detail,
    at: new Date().toISOString(),
    ip: clientIp(),
    device: portalDevice(),
  };
  setState({ ...s, audit: [entry, ...s.audit].slice(0, 500) });
}

export async function loginParent(
  identifier: string,
  password: string,
): Promise<{ ok: boolean; error?: string; parent?: Parent }> {
  try {
    const { user } = await apiPortalLogin(identifier, password);
    if (user.role !== "PARENT" && user.role !== "ADMINISTRATOR") {
      apiPortalLogout();
      return { ok: false, error: "This account is not a parent portal user." };
    }
    authUser = user;

    const children = await apiPortalChildren();
    childrenCache = children.map(mapPortalChild);
    const parentId = children[0]?.parentId ?? user.userId;

    const session: PortalSession = { parentId, loginAt: new Date().toISOString() };
    if (typeof window !== "undefined") {
      localStorage.setItem("ekulmis_parent_portal_session_v1", JSON.stringify(session));
    }
    setState({ ...ensure(), session });
    await refreshPortalData();
    logPortalAudit(parentId, "LOGIN");
    return { ok: true, parent: currentParent() ?? undefined };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Invalid Parent ID or password.") };
  }
}

/**
 * Adopt an already-authenticated PARENT into the portal without a second
 * sign-in. A parent who used the staff login form holds a perfectly valid
 * token but no portal session, and would otherwise be bounced straight back
 * to /parent-portal/login. Returns false when the current token isn't a
 * parent's, leaving the normal login redirect to happen.
 */
export async function adoptParentSession(): Promise<boolean> {
  if (ensure().session) return true;
  if (typeof window === "undefined") return false;
  try {
    const [user, me, children] = await Promise.all([
      apiPortalAuthUser(),
      apiPortalMe(),
      apiPortalChildren(),
    ]);
    if (user.role !== "PARENT" && user.role !== "ADMINISTRATOR") return false;
    authUser = user;
    childrenCache = children.map(mapPortalChild);
    const parentId = me.id ?? children[0]?.parentId ?? user.userId;
    const session: PortalSession = { parentId, loginAt: new Date().toISOString() };
    localStorage.setItem("ekulmis_parent_portal_session_v1", JSON.stringify(session));
    setState({ ...ensure(), session, parentProfile: me });
    await refreshPortalData();
    return true;
  } catch {
    return false;
  }
}

export function logoutParent() {
  const s = ensure();
  if (s.session) logPortalAudit(s.session.parentId, "LOGOUT");
  apiPortalLogout();
  authUser = null;
  childrenCache = [];
  if (typeof window !== "undefined") {
    localStorage.removeItem("ekulmis_parent_portal_session_v1");
  }
  setState({ ...s, session: null, parentProfile: null });
}

export function currentSession(): PortalSession | null {
  return ensure().session;
}

export function currentParent(): Parent | null {
  const sess = currentSession();
  if (!sess) return null;
  const profile = ensure().parentProfile;
  if (profile) {
    return {
      id: profile.id,
      code: profile.code,
      name: profile.name,
      phone: profile.phone,
      altPhone: profile.altPhone,
      email: profile.email,
      address: profile.address,
      occupation: profile.occupation,
      registrationDate: profile.createdAt,
      status: profile.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
      username: profile.code,
      password: "",
    };
  }
  return getParent(sess.parentId) ?? {
    id: sess.parentId,
    code: authUser?.username ?? sess.parentId,
    name: authUser?.username ?? "Parent",
    phone: "",
    altPhone: null,
    email: null,
    address: null,
    occupation: null,
    registrationDate: sess.loginAt,
    status: "ACTIVE",
    username: authUser?.username ?? "",
    password: "",
  };
}

export function parentChildren(_parentId: string): Student[] {
  return childrenCache;
}

export function assertChildAccess(_parentId: string, studentId: string): Student | null {
  return childrenCache.find((c) => c.id === studentId) ?? null;
}

export function getSelectedChildId(parentId: string): string | null {
  const s = ensure();
  const saved = s.selectedChildByParent[parentId];
  const children = parentChildren(parentId);
  if (saved && children.some((c) => c.id === saved)) return saved;
  return children[0]?.id ?? null;
}

export function setSelectedChild(parentId: string, studentId: string) {
  const child = assertChildAccess(parentId, studentId);
  if (!child) return;
  const s = ensure();
  setState({
    ...s,
    selectedChildByParent: { ...s.selectedChildByParent, [parentId]: studentId },
  });
}

/** What the parent's home page shows for one child. null = could not be read. */
export interface ChildOverview {
  fees: {
    monthlyFee: number;
    outstanding: number;
    paidMonths: number;
    totalPaid: number;
  } | null;
  latestResult: StudentExamResult | null;
}

/**
 * Fees and results for every child, from the parent's own endpoints.
 *
 * The home page used to print constants here: every parent was told they owed
 * nothing and had paid nothing, whatever the ledger said, one click away from
 * a Fees page with the real figures. A figure that cannot be read is null and
 * shows as a dash — never as zero.
 */
export async function loadChildOverviews(
  children: Student[],
): Promise<Record<string, ChildOverview>> {
  const rows = await Promise.all(
    children.map(async (c) => {
      const [ledger, exams] = await Promise.all([
        apiPortalFees(c.id).catch(() => null),
        fetchChildExamResults(c.id),
      ]);
      const months = ledger?.charges.filter((x) => (x.kind ?? "MONTHLY") === "MONTHLY");
      const marked = exams.results.filter((r) => r.totalMax > 0);
      const overview: ChildOverview = {
        fees: ledger && {
          monthlyFee: ledger.student.monthlyFee,
          outstanding: ledger.outstanding,
          paidMonths: months!.filter((x) => x.status === "PAID").length,
          totalPaid: ledger.charges
            .filter((x) => x.status !== "INACTIVE")
            .reduce((s, x) => s + x.paidAmount, 0),
        },
        latestResult: marked[marked.length - 1] ?? null,
      };
      return [c.id, overview] as const;
    }),
  );
  return Object.fromEntries(rows);
}

export function portalDashboardSummary(
  parentId: string,
  overviews: Record<string, ChildOverview> = {},
): ParentDashboardSummary {
  const children = parentChildren(parentId);
  let attSum = 0;
  for (const c of children) {
    attSum += attendanceHistory(c, 30).percentage;
  }
  const attPct = children.length ? Math.round(attSum / children.length) : 0;
  const known = children.map((c) => overviews[c.id]);
  // One child whose fees could not be read makes the family's total unknown.
  const total = (pick: (f: NonNullable<ChildOverview["fees"]>) => number) =>
    known.length > 0 && known.every((o) => o?.fees)
      ? known.reduce((s, o) => s + pick(o!.fees!), 0)
      : null;

  return {
    totalChildren: children.length,
    activeStudents: children.filter((c) => c.status === "ACTIVE").length,
    outstandingFees: total((f) => f.outstanding),
    totalFeesPaid: total((f) => f.totalPaid),
    attendancePercentage: attPct,
    // The portal is not given these yet, so it must not say there are none.
    upcomingExams: null,
    activeQuizzes: null,
    latestGrade: known.map((o) => o?.latestResult?.grade).find(Boolean) ?? null,
  };
}

export function portalChangePassword(
  parentId: string,
  current: string,
  next: string,
): { ok: boolean; error?: string } {
  const result = changeParentPassword(parentId, current, next);
  if (result.ok) logPortalAudit(parentId, "PASSWORD_CHANGED");
  return result;
}

export function listAnnouncements(): PortalAnnouncement[] {
  return [...ensure().announcements].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });
}

export function parentNotifications(parentId: string): PortalNotification[] {
  return ensure()
    .notifications.filter((n) => n.parentId === parentId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function unreadNotificationCount(parentId: string): number {
  return parentNotifications(parentId).filter((n) => !n.read).length;
}

export function markNotificationRead(id: string) {
  const s = ensure();
  setState({
    ...s,
    notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
  });
}

export function markAllNotificationsRead(parentId: string) {
  const s = ensure();
  setState({
    ...s,
    notifications: s.notifications.map((n) =>
      n.parentId === parentId ? { ...n, read: true } : n,
    ),
  });
}

export async function fetchChildAttendance(studentId: string) {
  return apiPortalAttendance(studentId);
}

export async function fetchChildFees(studentId: string) {
  return apiPortalFees(studentId);
}

export async function fetchChildExamResults(studentId: string): Promise<{
  blocked: boolean;
  results: StudentExamResult[];
  studentCode?: string;
  className?: string;
  section?: string | null;
  finalAverage?: number;
  finalGrade?: string;
  passed?: boolean;
}> {
  try {
    const data = await apiPortalResults(studentId);
    const results: StudentExamResult[] = data.termResults.map((tr) => ({
      examId: tr.examId,
      examName: tr.examName,
      term: tr.term,
      weightPercent: tr.weightPercent,
      examGroupId: tr.examGroupId,
      examGroupName: tr.examGroupName,
      subjects: tr.subjects.map((s) => ({
        subject: s.subject,
        maxMarks: s.maxMarks,
        marksObtained: s.marksObtained ?? 0,
        grade: s.grade,
      })),
      totalObtained: tr.totalObtained,
      totalMax: tr.totalMax,
      average: tr.average,
      grade: tr.grade,
      passed: tr.passed,
    }));
    return {
      blocked: false,
      results,
      studentCode: data.studentCode,
      className: data.className,
      section: data.section,
      finalAverage: data.finalAverage,
      finalGrade: data.finalGrade,
      passed: data.passed,
    };
  } catch {
    return { blocked: false, results: [] };
  }
}

export function childFeeSummary(student: Student) {
  return {
    monthlyFee: student.monthlyFee,
    outstanding: 0,
    paidMonths: 0,
    partialMonths: 0,
    advanceMonths: 0,
    carryForward: 0,
    ledger: [] as {
      monthKey: string;
      monthLabel: string;
      monthlyCharge: number;
      amountPaid: number;
      remainingBalance: number;
      status: string;
    }[],
    payments: [] as {
      id: string;
      receiptNumber: string;
      amount: number;
      type: string;
      paidAt: string;
      status: "ACTIVE" | "REVERSED";
      isReversal: boolean;
      reversalReason: string | null;
    }[],
  };
}

export async function loadChildFeeSummary(student: Student) {
  try {
    const data = await apiPortalFees(student.id);
    const ledger = data.charges.map((c) => {
      const monthKey = `${c.year}-${String(c.month).padStart(2, "0")}`;
      const remainingBalance = Math.max(0, c.amount - c.paidAmount);
      return {
        monthKey,
        monthLabel: monthKey,
        monthlyCharge: c.amount,
        amountPaid: c.paidAmount,
        remainingBalance,
        status: c.status,
      };
    });
    const paidMonths = ledger.filter((r) => r.status === "PAID").length;
    const partial = ledger.filter((r) => r.status === "PARTIAL").length;
    const advance = ledger.filter((r) => r.status === "ADVANCE").length;
    return {
      monthlyFee: data.student.monthlyFee,
      outstanding: data.outstanding,
      paidMonths,
      partialMonths: partial,
      advanceMonths: advance,
      carryForward: data.outstanding,
      ledger,
      payments: data.payments,
    };
  } catch {
    return childFeeSummary(student);
  }
}

export function childQuizRows(_studentId: string): {
  assigned: import("@/lib/quiz/types").StudentQuizRow[];
  history: ReturnType<typeof import("@/lib/quiz/store").studentQuizHistory>;
} {
  return { assigned: [], history: [] };
}

export function childAcademicHistory(_student: Student): PromotionRow[] {
  return [];
}

export function portalAuditForParent(parentId: string): PortalAuditEntry[] {
  return ensure().audit.filter((a) => a.parentId === parentId);
}

/**
 * The payments a family has actually made for one child.
 *
 * This returned an empty array — the Payment History screen has been telling
 * every parent "No payments found" since it shipped, including families who
 * had paid and been given a receipt. The ledger endpoint has carried the
 * payments all along; nothing was reading them.
 */
export async function studentPayments(studentId: string): Promise<FeePayment[]> {
  try {
    const data = await apiPortalFees(studentId);
    return data.payments.map((p) => ({
      id: p.id,
      studentId,
      receiptNo: p.receiptNumber,
      amount: p.amount,
      paymentType: p.type as FeePayment["paymentType"],
      collectedAt: p.paidAt,
      // The ledger names the receipt and the money; the month breakdown lives
      // on the charges it settled, which the portal does not need here.
      monthKeys: [],
      collectedBy: "",
      academicYear: "",
      outstandingAfter: 0,
      status: p.status,
      isReversal: p.isReversal,
      reversalReason: p.reversalReason,
    })) as FeePayment[];
  } catch {
    return [];
  }
}

export { getParentWithChildren };
