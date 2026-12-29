"use client";

import { api } from "@/lib/api";
import { withDivision } from "@/lib/academics/store";
import { formatMoney } from "@/lib/settings/currency";

export interface AdminDashboardResponse {
  students: {
    total: number;
    active: number;
    inactive: number;
    graduated: number;
    newThisMonth: number;
  };
  teachers: { total: number; active: number };
  parents: { total: number };
  academics: { classes: number; sections: number; subjects: number };
  attendanceToday: {
    present: number;
    absent: number;
    late: number;
    total: number;
    percentage: number;
  };
  teacherAttendanceToday: { present: number; absent: number };
  fees: {
    /** Owed on every month the school has set up, next month included. */
    totalOutstanding: number;
    /** The last month set up, and its own share of that total. */
    billedMonth?: string | null;
    billedMonthOutstanding?: number;
    /** True when that month has not started yet. */
    billedAhead?: boolean;
    outstandingThisMonth: number;
    collectedToday: number;
    collectedThisMonth: number;
    partialPayments: number;
    advancePayments: number;
    freeStudents: number;
  };
  finance: {
    totalIncome: number;
    feeIncome: number;
    otherIncome: number;
    totalExpenses: number;
    totalSalaries: number;
    debtRepaid: number;
    netIncome: number;
  };
  /**
   * False when the signed-in role has no claim on the school's money — the
   * fee, finance, payment and chart figures come back zeroed and the screen
   * leaves those panels out rather than drawing a school with no income.
   */
  financeVisible?: boolean;
  /**
   * Which sections the signed-in role holds. Anything false comes back zeroed
   * and is left off the screen — a role sees the modules it was granted, and
   * a dashboard drawn from everything else is showing what nobody agreed to.
   */
  visible?: {
    students: boolean;
    teachers: boolean;
    parents: boolean;
    academics: boolean;
    attendance: boolean;
    fees: boolean;
    finance: boolean;
    exams: boolean;
    activity: boolean;
  };
  activeAcademicYear: string | null;
  charts: {
    studentGrowth: { label: string; value: number }[];
    feeCollection: { label: string; value: number }[];
    incomeVsExpense: { label: string; income: number; expense: number }[];
  };
  recentPayments: {
    id: string;
    receiptNumber: string;
    student: string;
    studentCode: string;
    className: string | null;
    amount: number;
    type: string;
    paidAt: string;
  }[];
  recentActivities: {
    id: string;
    module: string;
    action: string;
    username: string;
    createdAt: string;
  }[];
  upcomingExams: {
    id: string;
    title: string;
    date: string;
    className: string;
    section: string | null;
  }[];
}

export async function apiAdminDashboard(): Promise<AdminDashboardResponse> {
  const q = withDivision(new URLSearchParams()).toString();
  return api<AdminDashboardResponse>(`/dashboard/admin${q ? `?${q}` : ""}`);
}

export interface TeacherDashboardResponse {
  today: string;
  school: {
    name: string;
    logoKey: string | null;
  };
  teacher: {
    id: string;
    code: string;
    fullName: string;
    shifts: string[];
    phone: string | null;
    email: string | null;
    gender: string;
    status: string;
  };
  stats: {
    students: number;
    classes: number;
    sections: number;
    subjects: number;
    assignments: number;
    activeExams: number;
    pendingSubmissions: number;
    activeQuizzes: number;
    completedQuizzes: number;
    quizzes: number;
  };
  attendanceToday: {
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
    percentage: number;
  };
  upcomingExams: {
    id: string;
    name: string;
    className: string;
    section: string | null;
    startDate: string;
    endDate: string;
    status: string;
    subjects: string[];
  }[];
  activeQuizzes: {
    id: string;
    title: string;
    code: string;
    status: string;
    className: string;
    section: string | null;
  }[];
  schedule: {
    id: string;
    academicYear: string;
    className: string;
    classId: string;
    section: string | null;
    sectionId: string | null;
    subject: string;
    subjectId: string;
  }[];
  announcements: {
    id: string;
    title: string;
    body: string;
    audience: string;
    publishedAt: string;
  }[];
  notifications: {
    id: string;
    title: string;
    body: string;
    type: string;
    readAt: string | null;
    createdAt: string;
  }[];
}

export async function apiTeacherDashboard(): Promise<TeacherDashboardResponse> {
  return api<TeacherDashboardResponse>("/dashboard/teacher");
}

export const money = (n: number) => formatMoney(n, { decimals: 0 });
