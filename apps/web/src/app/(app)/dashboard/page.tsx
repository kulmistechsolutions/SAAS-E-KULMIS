"use client";

import { useActiveDivision } from "@/lib/academics/use-division";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  DollarSign,
  FileText,
  GraduationCap,
  Info,
  Receipt,
  School,
  UserPlus,
  Users,
  UsersRound,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/provider";
import { useSchoolBranding } from "@/lib/settings/use-school-branding";
import { roleLabel } from "@/lib/users/format";
import { isRouteAllowedForRole } from "@/lib/rbac/routes";
import { toast } from "@/lib/toast";
import { shortMonthLabel } from "@/lib/fees/format";
import { StatCard, type StatTheme } from "@/components/dashboard/stat-card";
import { TeacherDashboard } from "@/components/dashboard/teacher-dashboard";
import {
  AdmissionAreaChart,
  AttendanceDonut,
  FeeAreaChart,
  IncomeExpenseBars,
} from "@/components/dashboard/charts";
import { cn } from "@/lib/utils";
import {
  apiAdminDashboard,
  money,
  type AdminDashboardResponse,
} from "@/lib/dashboard/api";
import { quickActions } from "@/lib/dashboard-data";
import {
  useT,
  type Translate,
  type TranslationKey,
} from "@/lib/i18n/provider";

const STAT_ICONS: Record<string, LucideIcon> = {
  students: Users,
  teachers: GraduationCap,
  parents: UsersRound,
  classes: School,
  fees: DollarSign,
  attendance: CalendarCheck,
};

const ACTION_ICONS: Record<string, LucideIcon> = {
  "add-student": UserPlus,
  "collect-fees": DollarSign,
  attendance: CalendarCheck,
  exam: FileText,
  quiz: ClipboardList,
  expense: Receipt,
  report: BarChart3,
  notice: Bell,
  calendar: CalendarDays,
};

const ALERT_ICONS: Record<string, LucideIcon> = {
  alert: AlertTriangle,
  info: Info,
  check: CheckCircle2,
};

/** Turn an audit action code (e.g. "SETTINGS_UPDATED") into a sentence fragment ("Settings updated"). */
function humanizeAuditAction(action: string): string {
  const words = action.toLowerCase().split("_");
  return words.length ? words[0]!.charAt(0).toUpperCase() + words[0]!.slice(1) + " " + words.slice(1).join(" ") : action;
}

/** Turn a module slug (e.g. "student-attendance") into "Student attendance". */
function humanizeAuditModule(module: string): string {
  const s = module.replace(/-/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const ACTION_ROUTES: Record<string, string> = {
  "Add Student": "/students?add=1",
  "Collect Fees": "/finance/collect",
  "Take Attendance": "/attendance/students",
  "Create Exam": "/examinations/create",
  "Create Quiz": "/quiz/create",
  "Add Expense": "/expenses/list?add=1",
  "Generate Report": "/reports",
  "Send Notice": "/announcements?compose=1",
};

// Quick actions are plain buttons: one look, the icon says what each does.
const ACTION_TILE = "border bg-card text-foreground hover:bg-muted";
const ACTION_THEME: Record<StatTheme, string> = {
  violet: ACTION_TILE,
  emerald: ACTION_TILE,
  amber: ACTION_TILE,
  sky: ACTION_TILE,
  rose: ACTION_TILE,
  teal: ACTION_TILE,
};

const ALERT_TONE: Record<string, string> = {
  rose: "text-rose-500",
  amber: "text-amber-500",
  sky: "text-sky-500",
  emerald: "text-emerald-500",
};

const ACTIVITY_COLORS = [
  "#3b82f6",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#22c55e",
];

/**
 * Every visible section a role holds. Absent (an older API, or an
 * administrator) means all of them, which is what it meant before.
 */
function visibleSections(data: AdminDashboardResponse) {
  return (
    data.visible ?? {
      students: true,
      teachers: true,
      parents: true,
      academics: true,
      attendance: true,
      fees: data.financeVisible !== false,
      finance: data.financeVisible !== false,
      exams: true,
      activity: true,
    }
  );
}

/**
 * What the outstanding figure is made of. With next month already set up two
 * months are open at once, and one unexplained total beside Fee Management's
 * own month reads as a mistake — so each part is named.
 */
function outstandingHint(data: AdminDashboardResponse, t: Translate): string {
  const f = data.fees;
  if (!f.billedAhead || !f.billedMonth) {
    return `${f.partialPayments} partial · ${f.freeStudents} free`;
  }
  const inMonth = f.billedMonthOutstanding ?? 0;
  const earlier = Math.max(0, f.totalOutstanding - inMonth);
  const parts = [`${shortMonthLabel(f.billedMonth)}: ${money(inMonth)}`];
  if (earlier > 0) parts.push(`${t("dashboard.earlierMonths")}: ${money(earlier)}`);
  return parts.join(" · ");
}

function buildStats(data: AdminDashboardResponse, t: Translate) {
  const shown = visibleSections(data);
  const cards = [
    {
      key: "students",
      section: "students" as const,
      label: "Total Students",
      labelKey: "dashboard.totalStudents" as TranslationKey,
      // Enrolled students, not every student ever — the Students page counts
      // the same way, and a total that quietly included a withdrawn student
      // from a previous year is why the two screens disagreed.
      value: data.students.active.toLocaleString(),
      hint: `+${data.students.newThisMonth} this month`,
      hintTone: "up" as const,
      icon: "students" as const,
      theme: "violet" as const,
    },
    {
      key: "teachers",
      section: "teachers" as const,
      label: "Total Teachers",
      labelKey: "dashboard.totalTeachers" as TranslationKey,
      value: data.teachers.total.toLocaleString(),
      hint: `${data.teachers.active} active`,
      hintTone: "muted" as const,
      icon: "teachers" as const,
      theme: "emerald" as const,
    },
    {
      key: "parents",
      section: "parents" as const,
      label: "Total Parents",
      labelKey: "dashboard.totalParents" as TranslationKey,
      value: data.parents.total.toLocaleString(),
      hint: t("dashboard.registered"),
      hintTone: "muted" as const,
      icon: "parents" as const,
      theme: "amber" as const,
    },
    {
      key: "classes",
      section: "academics" as const,
      label: "Total Classes",
      labelKey: "dashboard.totalClasses" as TranslationKey,
      value: data.academics.classes.toLocaleString(),
      hint: `${data.academics.sections} Sections`,
      hintTone: "muted" as const,
      icon: "classes" as const,
      theme: "sky" as const,
    },
    {
      key: "fees",
      section: "fees" as const,
      label: "Fees Outstanding",
      labelKey: "dashboard.feesOutstanding" as TranslationKey,
      value: money(data.fees.totalOutstanding),
      hint: outstandingHint(data, t),
      hintTone: "muted" as const,
      icon: "fees" as const,
      theme: "rose" as const,
    },
    {
      key: "attendance",
      section: "attendance" as const,
      label: "Today's Attendance",
      labelKey: "dashboard.todaysAttendance" as TranslationKey,
      value: `${data.attendanceToday.percentage}%`,
      hint: t("dashboard.present"),
      hintTone: "muted" as const,
      icon: "attendance" as const,
      theme: "teal" as const,
    },
  ];
  // A card for a module the role was never granted is not a card with a zero
  // in it — it is a card that should not be on the page.
  return cards.filter((c) => shown[c.section]);
}

function buildAttendance(data: AdminDashboardResponse, t: Translate) {
  const { present, absent, late, total } = data.attendanceToday;
  const pct = (n: number) => (total ? `${Math.round((n / total) * 1000) / 10}%` : "0%");
  return {
    total,
    segments: [
      { name: t("dashboard.present"), value: present, percent: pct(present), color: "#22c55e" },
      { name: t("dashboard.absent"), value: absent, percent: pct(absent), color: "#ef4444" },
      { name: t("dashboard.late"), value: late, percent: pct(late), color: "#f59e0b" },
    ],
  };
}

function buildAlerts(data: AdminDashboardResponse, t: Translate) {
  const alerts: { text: string; icon: "alert" | "info" | "check"; tone: string }[] = [];
  const money_ = data.financeVisible !== false;
  if (money_ && data.fees.totalOutstanding > 0) {
    alerts.push({
      text: `${money(data.fees.totalOutstanding)} in outstanding fees`,
      icon: "alert",
      tone: "rose",
    });
  }
  if (data.teacherAttendanceToday.absent > 0) {
    alerts.push({
      text: `${data.teacherAttendanceToday.absent} teachers absent today`,
      icon: "alert",
      tone: "amber",
    });
  }
  if (money_ && data.fees.partialPayments > 0) {
    alerts.push({
      text: `${data.fees.partialPayments} students with partial payments`,
      icon: "info",
      tone: "sky",
    });
  }
  if (alerts.length === 0) {
    alerts.push({
      text: t("dashboard.allSystemsNormal"),
      icon: "check",
      tone: "emerald",
    });
  }
  return alerts;
}

function Panel({
  title,
  action,
  onAction,
  id,
  className,
  children,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  id?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "animate-fade-up flex h-full flex-col rounded-2xl border bg-card p-5 shadow-sm",
        className,
      )}
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        {action && (
          <button
            onClick={onAction}
            className="shrink-0 text-xs font-medium text-primary hover:underline"
          >
            {action}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

async function fetchDashboardWithRetry(
  attempts = 3,
): Promise<AdminDashboardResponse> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await apiAdminDashboard();
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
      }
    }
  }
  throw lastError;
}

export default function DashboardPage() {
  const { user } = useAuth();

  if (user?.role === "TEACHER") {
    return <TeacherDashboard />;
  }

  return <AdminDashboard />;
}

function AdminDashboard() {
  const tr = useT();
  const t = useT();
  const { user } = useAuth();
  const { lang } = useI18n();
  const branding = useSchoolBranding();
  /** Greeted by name rather than username ("Kts"). From /auth/me. */
  const [fullName, setFullName] = useState<string | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void api<{ fullName?: string | null }>("/auth/me")
      .then((me) => {
        if (live) setFullName(me.fullName?.trim() || null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!actionsOpen) return;
    const close = () => setActionsOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [actionsOpen]);
  const router = useRouter();
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const division = useActiveDivision();
  const latestLoad = useRef(0);
  const loadDashboard = useCallback(async (showToastOnError = true) => {
    const mine = ++latestLoad.current;
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetchDashboardWithRetry();
      // Another division was entered while this one was on its way.
      if (mine !== latestLoad.current) return;
      setData(res);
    } catch {
      if (mine !== latestLoad.current) return;
      setData(null);
      setLoadError(true);
      if (showToastOnError) toast(t("dashboard.loadFailed"), "error");
    } finally {
      if (mine === latestLoad.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the request reads the division itself
  }, [t, division]);

  useEffect(() => {
    if (!user) return;
    void loadDashboard();
  }, [user, loadDashboard]);

  const stats = useMemo(() => (data ? buildStats(data, t) : []), [data, t]);
  const attendanceBreakdown = useMemo(
    () => (data ? buildAttendance(data, t) : null),
    [data, t],
  );
  const feeCollection = useMemo(() => {
    if (!data) return null;
    const total = data.fees.collectedThisMonth;
    return {
      total: money(total),
      change: `${money(data.fees.collectedToday)} collected today`,
      series: data.charts.feeCollection.map((p) => ({
        label: p.label,
        value: p.value,
      })),
    };
  }, [data]);
  const incomeVsExpense = useMemo(() => {
    if (!data) return null;
    const { finance, charts } = data;
    return {
      income: money(finance.totalIncome),
      expenses: money(finance.totalExpenses),
      netIncome: money(finance.netIncome),
      series: charts.incomeVsExpense.map((p) => ({
        label: p.label,
        income: p.income,
        expense: p.expense,
      })),
    };
  }, [data]);
  const recentActivities = useMemo(() => {
    if (!data) return [];
    return data.recentActivities.map((a, i) => ({
      id: a.id,
      text: `${humanizeAuditAction(a.action)} · ${humanizeAuditModule(a.module)} (${a.username})`,
      color: ACTIVITY_COLORS[i % ACTIVITY_COLORS.length]!,
    }));
  }, [data]);
  const upcomingExams = useMemo(() => {
    if (!data) return [];
    return data.upcomingExams.map((e) => {
      const d = new Date(e.date);
      return {
        id: e.id,
        day: d.toLocaleDateString(undefined, { day: "2-digit" }),
        month: d.toLocaleDateString(undefined, { month: "short" }).toUpperCase(),
        title: e.title,
        subtitle: `${e.className}${e.section ? ` - ${e.section}` : " - All Sections"}`,
      };
    });
  }, [data]);
  const alerts = useMemo(() => (data ? buildAlerts(data, t) : []), [data, t]);
  const admissionTrend = useMemo(
    () => data?.charts.studentGrowth ?? [],
    [data],
  );
  const systemInfo = useMemo(() => {
    if (!data) return [];
    // The last place the school's money was still being read out to whoever
    // could log in — as a zero, which is not a leak but is still a figure a
    // register-taker was never granted.
    const v = visibleSections(data);
    return [
      { label: "Academic Year", labelKey: "dashboard.academicYear" as TranslationKey, value: data.activeAcademicYear ?? "—", tone: "default" as const },
      ...(v.academics
        ? [{ label: "Total Subjects", labelKey: "dashboard.totalSubjects" as TranslationKey, value: String(data.academics.subjects), tone: "default" as const }]
        : []),
      ...(v.finance
        ? [{ label: "Net Income", labelKey: "dashboard.netIncome" as TranslationKey, value: money(data.finance.netIncome), tone: "default" as const }]
        : []),
      ...(v.fees
        ? [{ label: "Fee Collection (Month)", labelKey: "dashboard.feeCollectionMonth" as TranslationKey, value: money(data.fees.collectedThisMonth), tone: "default" as const }]
        : []),
      // "Database: Connected" and "Server: Online" were hard-coded strings
      // rendered by the very page that could only appear if both were true.
      // A status that cannot read "down" is decoration, not a status, and it
      // told every school which engine sits behind the system.
    ];
  }, [data, t]);

  // A shortcut to a page the role cannot open is not a shortcut. These were
  // offering an attendance officer "Collect Fees", "Add Student" and "Add
  // Expense", each of which ends at a refusal.
  const visibleQuickActions = quickActions.filter((q) => {
    const href = ACTION_ROUTES[q.label];
    if (!href) return true;
    return isRouteAllowedForRole(user?.role ?? "", href.split("?")[0]!);
  });

  function runAction(label: string) {
    const href = ACTION_ROUTES[label];
    if (href) router.push(href);
    else toast(`${label} — coming soon`, "info");
  }

  const name =
    fullName ||
    (user?.username
      ? user.username.charAt(0).toUpperCase() + user.username.slice(1)
      : "Admin");
  // In the page's own language, not the browser's: an English date on a
  // Somali screen read as part of a different system.
  const today = new Date().toLocaleDateString(
    lang === "so" ? "so-SO" : lang === "ar" ? "ar" : "en-GB",
    { year: "numeric", month: "long", day: "numeric", weekday: "long" },
  );

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        {tr("dashboard.loadingDashboard")}
      </div>
    );
  }

  // The API zeroes the money for roles that have no claim on it and says so
  // here; the screen leaves those panels out rather than reporting a school
  // that earned nothing.
  // Each panel answers to the module that grants it, the same way the cards
  // above do — otherwise a role keeps whichever panels nobody remembered to
  // gate, which is how the register-taker came to see the school's roll.
  const shown = data ? visibleSections(data) : null;
  const showFinance = shown ? shown.finance : data?.financeVisible !== false;

  if (!data || !attendanceBreakdown || !feeCollection || !incomeVsExpense) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 text-muted-foreground">
        <p>{loadError ? "Could not reach the dashboard API." : "Dashboard data unavailable."}</p>
        {loadError ? (
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            {tr("dashboard.retry")}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-foreground sm:text-3xl">
            {tr("dashboard.welcomeBack")} {name}!
          </h1>
          {/* Who is signed in, where, and for which year — the greeting alone
              said "Kts" and nothing else. */}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-foreground/80">
            <span>{branding.name}</span>
            {user?.role && (
              <>
                <span className="text-muted-foreground">·</span>
                <span>{roleLabel(user.role)}</span>
              </>
            )}
            {data.activeAcademicYear && (
              <>
                <span className="text-muted-foreground">·</span>
                <span>
                  {tr("dashboard.academicYear")} {data.activeAcademicYear}
                </span>
              </>
            )}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {tr("dashboard.headerSummary")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm text-foreground shadow-sm">
            <CalendarDays className="h-4 w-4 text-muted-foreground" />
            <span className="text-muted-foreground">{tr("dashboard.headerToday")}:</span>
            <span className="font-medium">{today}</span>
          </span>
          {/* Opens the shortcuts right here; it used to scroll the page to a
              panel further down, which read as the button doing nothing. */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={actionsOpen}
              onClick={(e) => {
                e.stopPropagation();
                setActionsOpen((o) => !o);
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
            >
              {tr("dashboard.quickActions")}
              <ChevronDown className={cn("h-4 w-4 transition-transform", actionsOpen && "rotate-180")} />
            </button>
            {actionsOpen && (
              <div
                role="menu"
                onClick={(e) => e.stopPropagation()}
                className="absolute start-0 z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] sm:end-0 sm:start-auto overflow-hidden rounded-xl border bg-card shadow-lg"
              >
                <p className="border-b px-3 py-2 text-xs text-muted-foreground">
                  {tr("dashboard.quickActionsHint")}
                </p>
                {visibleQuickActions.map((q) => {
                  const Icon = ACTION_ICONS[q.icon];
                  return (
                    <button
                      key={q.label}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionsOpen(false);
                        runAction(q.label);
                      }}
                      className="flex w-full items-center gap-3 px-3 py-2 text-start text-sm hover:bg-secondary"
                    >
                      <span className={cn("flex h-7 w-7 items-center justify-center rounded-lg", ACTION_THEME[q.theme])}>
                        <Icon className="h-4 w-4" />
                      </span>
                      {t(q.titleKey)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
        {stats.map((s) => (
          <StatCard
            key={s.key}
            label={t(s.labelKey)}
            value={s.value}
            hint={s.hint}
            hintTone={s.hintTone === "up" ? "up" : "muted"}
            theme={s.theme}
            icon={STAT_ICONS[s.icon]}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {shown?.attendance !== false && (
        <Panel title={tr("dashboard.attendanceOverviewToday")}>
          <div className="flex flex-col items-center gap-4 sm:flex-row">
            <div className="relative w-full max-w-[220px]">
              <AttendanceDonut segments={attendanceBreakdown.segments} />
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-bold text-foreground">
                  {data.attendanceToday.percentage}%
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("dashboard.present")}
                </span>
              </div>
            </div>
            <div className="flex-1 space-y-3">
              {attendanceBreakdown.segments.map((s) => (
                <div key={s.name} className="flex items-center gap-2 text-sm">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="text-muted-foreground">{s.name}</span>
                  <span className="ms-auto font-medium text-foreground">
                    {s.value.toLocaleString()}{" "}
                    <span className="text-muted-foreground">({s.percent})</span>
                  </span>
                </div>
              ))}
              <div className="border-t pt-3 text-sm text-muted-foreground">
                {tr("dashboard.totalStudents")}{" "}
                <span className="font-semibold text-foreground">
                  {attendanceBreakdown.total.toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </Panel>
        )}

        {showFinance && (
        <Panel title={tr("dashboard.feeCollectionOverviewThisMonth")}>
          <p className="text-xs text-muted-foreground">
            {t("dashboard.totalCollected")}
          </p>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {feeCollection.total}
            </span>
          </div>
          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            {feeCollection.change}
          </span>
          <div className="mt-3">
            <FeeAreaChart data={feeCollection.series} />
          </div>
        </Panel>
        )}

        {showFinance && (
        <Panel title={tr("dashboard.incomeVsExpenseThisMonth")}>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              {tr("dashboard.income")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
              {tr("dashboard.expenses")}
            </span>
          </div>
          <div className="mt-2">
            <IncomeExpenseBars data={incomeVsExpense.series} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 border-t pt-3 text-center text-xs">
            <div>
              <p className="text-muted-foreground">{t("dashboard.income")}</p>
              <p className="font-semibold text-emerald-600 dark:text-emerald-400">
                {incomeVsExpense.income}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">{t("dashboard.expenses")}</p>
              <p className="font-semibold text-rose-600 dark:text-rose-400">
                {incomeVsExpense.expenses}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">{t("dashboard.netIncome")}</p>
              <p className="font-semibold text-foreground">
                {incomeVsExpense.netIncome}
              </p>
            </div>
          </div>
        </Panel>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {shown?.exams !== false && (
        <Panel
          title={t("dashboard.upcomingExams")}
          action={t("dashboard.viewAll")}
          onAction={() => router.push("/examinations")}
        >
          {upcomingExams.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{tr("dashboard.noUpcomingExamsScheduled")}</p>
          ) : (
            <ul className="space-y-3">
              {upcomingExams.map((e) => (
                <li
                  key={e.id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 transition-colors hover:bg-secondary/50"
                  onClick={() => router.push("/examinations")}
                >
                  <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <span className="text-sm font-bold leading-none">{e.day}</span>
                    <span className="text-[10px] font-medium">{e.month}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {e.title}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {e.subtitle}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </li>
              ))}
            </ul>
          )}
        </Panel>
        )}

        {shown?.activity !== false && (
        <Panel
          title={t("dashboard.recentActivities")}
          action={t("dashboard.viewAll")}
          onAction={() => toast("Activity log — coming soon", "info")}
        >
          <ul className="space-y-4">
            {recentActivities.length > 0 ? (
              recentActivities.map((a) => (
                <li key={a.id} className="flex items-start gap-3 text-sm">
                  <span
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: a.color }}
                  />
                  <span className="text-foreground">{a.text}</span>
                </li>
              ))
            ) : (
              <li className="text-sm text-muted-foreground">{tr("dashboard.noRecentActivity")}</li>
            )}
          </ul>
        </Panel>
        )}

        <Panel
          title={t("dashboard.alertsNotifications")}
          action={t("dashboard.viewAll")}
          onAction={() => toast("Notifications — coming soon", "info")}
        >
          <ul className="space-y-3">
            {alerts.map((a, i) => {
              const Icon = ALERT_ICONS[a.icon];
              return (
                <li key={`${a.icon}-${i}`} className="flex items-start gap-3 text-sm">
                  <Icon
                    className={cn("mt-0.5 h-4 w-4 shrink-0", ALERT_TONE[a.tone])}
                  />
                  <span className="text-foreground">{a.text}</span>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel title={t("dashboard.quickActions")} id="quick-actions">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {visibleQuickActions.map((q) => {
              const Icon = ACTION_ICONS[q.icon];
              return (
                <button
                  key={q.label}
                  onClick={() => runAction(q.label)}
                  className={cn(
                    "flex flex-col items-center gap-2 rounded-xl p-3 text-center transition-colors",
                    ACTION_THEME[q.theme],
                  )}
                >
                  <Icon className="h-5 w-5" />
                  <span className="text-[11px] font-medium leading-tight">
                    {t(q.titleKey)}
                  </span>
                </button>
              );
            })}
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-4">
        {shown?.students !== false && (
        <Panel title={t("dashboard.studentAdmissionTrend")} className="xl:col-span-2">
          <AdmissionAreaChart data={admissionTrend} />
        </Panel>
        )}

        {showFinance && (
        <Panel
          title={t("dashboard.recentPayments")}
          action={t("dashboard.viewAll")}
          onAction={() => router.push("/finance/history")}
        >
          <ul className="space-y-3">
            {data.recentPayments.slice(0, 5).map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{p.student}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {p.receiptNumber} · {p.className ?? "—"}
                  </p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums text-emerald-600">
                  {money(p.amount)}
                </span>
              </li>
            ))}
            {data.recentPayments.length === 0 && (
              <li className="text-sm text-muted-foreground">{tr("dashboard.noPaymentsYet")}</li>
            )}
          </ul>
        </Panel>
        )}

        <Panel title="This year at a glance">
          <ul className="divide-y">
            {systemInfo.map((s) => (
              <li
                key={s.label}
                className="flex items-center justify-between py-2.5 text-sm"
              >
                <span className="text-muted-foreground">{t(s.labelKey)}</span>
                <span className="font-medium text-foreground">{s.value}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
