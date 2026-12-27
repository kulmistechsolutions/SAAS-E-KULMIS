"use client";


import { useT, type TranslationKey } from "@/lib/i18n/provider";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  Ban,
  Building2,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Users,
  Download,
  Search,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tabs } from "@/components/ui/tabs";
import { Pagination } from "@/components/ui/pagination";
import { PlanFormDialog, type PlanFormValues } from "@/components/platform/plan-form-dialog";
import { AssignSubscriptionDialog } from "@/components/platform/assign-subscription-dialog";
import { GrantExtendDialog } from "@/components/platform/grant-extend-dialog";
import { UnansweredPayments } from "@/components/platform/unanswered-payments";
import { shortDate } from "@/lib/platform/format";
import { toast } from "@/lib/toast";
import { usePlatformAuth } from "@/lib/platform/auth";
import {
  assignPlatformSchoolSubscription,
  cancelPlatformSchoolSubscription,
  createPlatformSubscriptionPlan,
  deletePlatformSubscriptionPlan,
  fetchPlatformSchoolSubscriptions,
  fetchPlatformSubscriptionDashboard,
  fetchPlatformSubscriptionHistory,
  fetchPlatformSubscriptionPlans,
  grantPlatformSchoolExtension,
  updatePlatformSubscriptionPlan,
  type PlatformSchoolSubscriptionRow,
  type PlatformSubscriptionDashboard,
  type PlatformSubscriptionHistoryRow,
  type PlatformSubscriptionPlan,
} from "@/lib/platform/api";
import { useHydrated } from "@/lib/use-hydrated";

/** Keys, not finished text — the `Tabs` component just renders `label` as-is, so the render site below wraps each one in t(). */
const TAB_KEYS: { id: string; label: TranslationKey }[] = [
  { id: "overview", label: "platformSubscriptions.overview" },
  { id: "plans", label: "platformSubscriptions.plans" },
  { id: "schools", label: "platformSubscriptions.schools" },
  { id: "payments", label: "platformPayments.tab" },
  { id: "history", label: "platformSubscriptions.history" },
];

function StatusBadge({ status }: { status: "ACTIVE" | "EXPIRED" | "CANCELLED" }) {
  const styles =
    status === "ACTIVE"
      ? "bg-emerald-500/10 text-emerald-400"
      : status === "EXPIRED"
        ? "bg-rose-500/10 text-rose-400"
        : "bg-slate-500/10 text-slate-400";
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${styles}`}>
      {status}
    </span>
  );
}

function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: typeof Building2;
  tone: "violet" | "emerald" | "rose" | "amber" | "sky" | "indigo";
}) {
  const tones = {
    violet: "from-violet-500/20 to-violet-500/5 text-violet-300",
    emerald: "from-emerald-500/20 to-emerald-500/5 text-emerald-300",
    rose: "from-rose-500/20 to-rose-500/5 text-rose-300",
    amber: "from-amber-500/20 to-amber-500/5 text-amber-300",
    sky: "from-sky-500/20 to-sky-500/5 text-sky-300",
    indigo: "from-indigo-500/20 to-indigo-500/5 text-indigo-300",
  };
  return (
    <div
      className={`rounded-2xl border border-white/10 bg-gradient-to-br p-5 shadow-sm ${tones[tone]}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
            {label}
          </p>
          <p className="mt-2 text-3xl font-bold tabular-nums text-white">{value}</p>
          {hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
        </div>
        <span className="rounded-xl bg-white/5 p-2.5">
          <Icon className="h-5 w-5" />
        </span>
      </div>
    </div>
  );
}

function exportHistoryCsv(rows: PlatformSubscriptionHistoryRow[]) {
  const header = [
    "School",
    "Subdomain",
    "Plan",
    "Assigned By",
    "Assigned Date",
    "Expired Date",
    "Status",
    "Action",
  ];
  const lines = rows.map((r) =>
    [
      r.school.name,
      r.school.subdomain,
      r.plan,
      r.assignedBy,
      r.assignedDate.slice(0, 10),
      r.expiredDate.slice(0, 10),
      r.status,
      r.action,
    ]
      .map((c) => `"${String(c).replace(/"/g, '""')}"`)
      .join(","),
  );
  const blob = new Blob([[header.join(","), ...lines].join("\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `subscription-history-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function PlatformSubscriptionsPage() {
  const t = useT();
  const { admin } = usePlatformAuth();
  const canMutate = admin?.role !== "OPERATOR";
  const mounted = useHydrated();
  const [tab, setTab] = useState("overview");
  const [plans, setPlans] = useState<PlatformSubscriptionPlan[]>([]);
  const [rows, setRows] = useState<PlatformSchoolSubscriptionRow[]>([]);
  const [dashboard, setDashboard] = useState<PlatformSubscriptionDashboard | null>(
    null,
  );
  const [loading, setLoading] = useState(true);

  const [historyRows, setHistoryRows] = useState<PlatformSubscriptionHistoryRow[]>(
    [],
  );
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageCount, setHistoryPageCount] = useState(1);
  // This list is paged by the server, so the chosen size is a query
  // parameter rather than a slice — the same control, one layer deeper.
  const [historyPageSize, setHistoryPageSize] = useState(20);
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatus, setHistoryStatus] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);

  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<PlatformSubscriptionPlan | null>(
    null,
  );
  // Schools tab: find a school, then give or renew its plan.
  const [schoolSearch, setSchoolSearch] = useState("");
  type SchoolFilter = "ALL" | "ACTIVE" | "ENDING" | "EXPIRED" | "NO_PLAN";
  const [schoolFilter, setSchoolFilter] = useState<SchoolFilter>("ALL");
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignRow, setAssignRow] = useState<PlatformSchoolSubscriptionRow | null>(
    null,
  );
  const [extendOpen, setExtendOpen] = useState(false);
  const [extendRow, setExtendRow] = useState<PlatformSchoolSubscriptionRow | null>(
    null,
  );

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [p, r, d] = await Promise.all([
        fetchPlatformSubscriptionPlans(),
        fetchPlatformSchoolSubscriptions(),
        fetchPlatformSubscriptionDashboard(),
      ]);
      setPlans(p);
      setRows(r);
      setDashboard(d);
    } catch {
      /* keep previous state */
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetchPlatformSubscriptionHistory({
        search: historySearch || undefined,
        status: historyStatus || undefined,
        page: historyPage,
        pageSize: historyPageSize,
      });
      setHistoryRows(res.rows);
      setHistoryTotal(res.total);
      setHistoryPageCount(res.pageCount);
    } catch {
      toast("Failed to load subscription history", "error");
    } finally {
      setHistoryLoading(false);
    }
  }, [historySearch, historyStatus, historyPage, historyPageSize]);

  useEffect(() => {
    if (mounted) void reload();
  }, [mounted, reload]);
  useEffect(() => {
    if (mounted && tab === "history") void loadHistory();
  }, [mounted, tab, loadHistory]);

  const statusBreakdown = useMemo(() => {
    if (!dashboard) return [];
    return Object.entries(dashboard.subscriptionStatus).map(([k, v]) => ({
      label: k,
      value: v,
    }));
  }, [dashboard]);

  async function handleCreateOrUpdatePlan(values: PlanFormValues) {
    if (editingPlan) {
      await updatePlatformSubscriptionPlan(editingPlan.id, values);
      toast(`Plan "${values.name}" updated`, "success");
    } else {
      await createPlatformSubscriptionPlan(values);
      toast(`Plan "${values.name}" created`, "success");
    }
    await reload();
  }

  async function handleDeletePlan(plan: PlatformSubscriptionPlan) {
    if (!confirm(`Delete plan "${plan.name}"? This can't be undone.`)) return;
    try {
      await deletePlatformSubscriptionPlan(plan.id);
      toast("Plan deleted", "success");
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to delete plan", "error");
    }
  }

  async function handleAssign(
    planId: string,
    customDuration?: { unit: "DAYS" | "MONTHS"; value: number },
  ) {
    if (!assignRow) return;
    await assignPlatformSchoolSubscription(assignRow.school.id, {
      planId,
      customDuration,
    });
    toast(`Plan assigned to ${assignRow.school.name}`, "success");
    await reload();
    if (tab === "history") void loadHistory();
  }

  async function handleGrantExtend(resource: "STUDENT" | "TEACHER" | "AI_GRADING", quantity: number) {
    if (!extendRow) return;
    await grantPlatformSchoolExtension(extendRow.school.id, { resource, quantity });
    toast(`Granted +${quantity} ${resource.toLowerCase()} to ${extendRow.school.name}`, "success");
    await reload();
  }

  async function handleCancel(row: PlatformSchoolSubscriptionRow) {
    if (!confirm(`Cancel ${row.school.name}'s subscription?`)) return;
    try {
      await cancelPlatformSchoolSubscription(row.school.id);
      toast("Subscription cancelled", "success");
      await reload();
      if (tab === "history") void loadHistory();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to cancel", "error");
    }
  }

  const DAY = 24 * 60 * 60 * 1000;
  const daysLeft = (r: PlatformSchoolSubscriptionRow) =>
    r.subscription ? Math.ceil((new Date(r.subscription.endDate).getTime() - Date.now()) / DAY) : null;
  const schoolCounts = useMemo(() => {
    const c = { ALL: rows.length, ACTIVE: 0, ENDING: 0, EXPIRED: 0, NO_PLAN: 0 };
    for (const r of rows) {
      if (!r.subscription) c.NO_PLAN += 1;
      else if (r.subscription.status === "ACTIVE") {
        c.ACTIVE += 1;
        const d = daysLeft(r);
        if (d !== null && d <= 7) c.ENDING += 1;
      } else c.EXPIRED += 1;
    }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const visibleSchools = useMemo(() => {
    const q = schoolSearch.trim().toLowerCase();
    const out = rows.filter((r) => {
      if (q && !`${r.school.name} ${r.school.subdomain}`.toLowerCase().includes(q)) return false;
      const sub = r.subscription;
      if (schoolFilter === "NO_PLAN") return !sub;
      if (schoolFilter === "ACTIVE") return sub?.status === "ACTIVE";
      if (schoolFilter === "EXPIRED") return !!sub && sub.status !== "ACTIVE";
      if (schoolFilter === "ENDING") {
        const d = daysLeft(r);
        return sub?.status === "ACTIVE" && d !== null && d <= 7;
      }
      return true;
    });
    // "Ending soon" reads soonest-first; every other view keeps the school order.
    if (schoolFilter === "ENDING") {
      out.sort((a, b) => (daysLeft(a) ?? 0) - (daysLeft(b) ?? 0));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, schoolSearch, schoolFilter]);

  if (!mounted) return <div className="text-slate-400">{t("platformSubscriptions.loading")}</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t("platformSubscriptions.subscriptions")}</h1>
          <p className="mt-1 text-sm text-slate-400">
            {t("platformSubscriptions.plansSchoolAssignmentsUsageLimitsAnd")}
          </p>
        </div>
        {tab === "plans" && canMutate && (
          <Button
            className="bg-violet-600 hover:bg-violet-500"
            onClick={() => {
              setEditingPlan(null);
              setPlanDialogOpen(true);
            }}
          >
            <Plus className="me-2 h-4 w-4" />
            {t("platformSubscriptions.newPlan")}
          </Button>
        )}
        {!canMutate && (
          <p className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-400">
            {t("platformSubscriptions.readOnlyOperatorRole")}
          </p>
        )}
      </div>

      <Tabs
        tabs={TAB_KEYS.map((tk) => ({ id: tk.id, label: t(tk.label) }))}
        active={tab}
        onChange={setTab}
        className="border-white/10 text-slate-400"
      />

      {tab === "payments" && (
        <UnansweredPayments canMutate={canMutate} onSettled={() => void reload()} />
      )}

      {tab === "overview" && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <KpiCard
              label={t("platformSubscriptions.totalSchools")}
              value={dashboard?.totalSchools ?? "—"}
              icon={Building2}
              tone="violet"
            />
            <KpiCard
              label={t("platformSubscriptions.activeSchools")}
              value={dashboard?.activeSchools ?? "—"}
              hint={
                dashboard
                  ? `${dashboard.expiringSoon} expiring within 7 days`
                  : undefined
              }
              icon={CheckCircle2}
              tone="emerald"
            />
            <KpiCard
              label={t("platformSubscriptions.expiredSchools")}
              value={dashboard?.expiredSchools ?? "—"}
              hint={
                dashboard
                  ? `${dashboard.unassignedSchools} unassigned`
                  : undefined
              }
              icon={AlertTriangle}
              tone="rose"
            />
            <KpiCard
              label={t("platformSubscriptions.totalAiUsage")}
              value={
                dashboard
                  ? dashboard.totalAiQuota != null
                    ? `${dashboard.totalAiUsage} / ${dashboard.totalAiQuota}`
                    : dashboard.totalAiUsage
                  : "—"
              }
              hint={t("platformSubscriptions.currentBillingMonthAcrossSchools")}
              icon={Sparkles}
              tone="sky"
            />
            <KpiCard
              label={t("platformSubscriptions.studentUsage")}
              value={
                dashboard
                  ? dashboard.studentCap != null
                    ? `${dashboard.studentUsage} / ${dashboard.studentCap}`
                    : dashboard.studentUsage
                  : "—"
              }
              hint={t("platformSubscriptions.studentsEnrolledVsPlanCaps")}
              icon={Users}
              tone="indigo"
            />
            <KpiCard
              label={t("platformSubscriptions.subscriptionStatus")}
              value={
                dashboard
                  ? `${dashboard.subscriptionStatus.ACTIVE} active`
                  : "—"
              }
              hint={
                dashboard
                  ? `${dashboard.subscriptionStatus.EXPIRED} expired · ${dashboard.subscriptionStatus.CANCELLED} cancelled`
                  : undefined
              }
              icon={RefreshCw}
              tone="amber"
            />
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="font-semibold text-white">{t("platformSubscriptions.statusBreakdown")}</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {statusBreakdown.map((s) => (
                <div
                  key={s.label}
                  className="rounded-xl border border-white/5 bg-black/20 px-4 py-3"
                >
                  <p className="text-xs uppercase tracking-wide text-slate-500">
                    {s.label}
                  </p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-white">
                    {s.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "plans" && (
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/10 text-start text-slate-400">
                <th className="px-4 py-3">{t("platformSubscriptions.plan")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.maxStudents")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.maxTeachers")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.duration")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.aiGradingMo")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.library")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.price")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.status")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id} className="border-b border-white/5 hover:bg-white/5">
                  <td className="px-4 py-3 font-medium text-white">{p.name}</td>
                  <td className="px-4 py-3 text-slate-300">
                    {p.maxStudents ?? "Unlimited"}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {p.maxTeachers ?? "Unlimited"}
                  </td>
                  <td className="px-4 py-3 text-slate-300">{p.durationDays} {t("platformSubscriptions.days")}</td>
                  <td className="px-4 py-3 text-slate-300">
                    {p.aiGradingMonthlyQuota ?? "Unlimited"}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {p.libraryStorageMb != null
                      ? `${p.libraryStorageMb} MB`
                      : "Unlimited"}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {p.pricePerStudentUsd != null ? (
                      <span>
                        ${p.pricePerStudentUsd}/{t("platformSubscriptions.studentMonth")}
                        {p.computedMonthlyPriceUsd != null && (
                          <span className="ms-1 text-xs text-slate-500">
                            (${p.computedMonthlyPriceUsd}/{t("platformSubscriptions.month")})
                          </span>
                        )}
                      </span>
                    ) : p.priceUsd != null ? (
                      `$${p.priceUsd}`
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        p.isActive
                          ? "bg-emerald-500/10 text-emerald-400"
                          : "bg-slate-500/10 text-slate-400"
                      }`}
                    >
                      {p.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {canMutate ? (
                      <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPlan(p);
                          setPlanDialogOpen(true);
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                        title={t("platformSubscriptions.edit")}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeletePlan(p)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                        title={t("platformSubscriptions.delete")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    ) : null}
                  </td>
                </tr>
              ))}
              {plans.length === 0 && !loading && (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                    {t("platformSubscriptions.noPlansYetCreateYourFirst")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "schools" && (
        <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              className="border-white/10 bg-white/5 ps-9 text-white placeholder:text-slate-500"
              placeholder="Search a school by name or subdomain…"
              value={schoolSearch}
              onChange={(e) => setSchoolSearch(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ["ALL", "All"],
              ["ACTIVE", "Active"],
              ["ENDING", "Ending ≤ 7 days"],
              ["EXPIRED", "Expired"],
              ["NO_PLAN", "No plan"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSchoolFilter(id)}
                className={
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
                  (schoolFilter === id
                    ? "border-violet-400/50 bg-violet-500/20 text-violet-200"
                    : "border-white/10 bg-white/5 text-slate-400 hover:text-white")
                }
              >
                {label} <span className="opacity-70">{schoolCounts[id]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/10 text-start text-slate-400">
                <th className="px-4 py-3">{t("platformSubscriptions.school")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.plan")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.students")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.aiGrading")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.ends")}</th>
                <th className="px-4 py-3">{t("platformSubscriptions.status")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visibleSchools.map((row) => (
                <tr key={row.school.id} className="border-b border-white/5 hover:bg-white/5">
                  <td className="px-4 py-3">
                    <Link
                      href={`/platform/schools/${row.school.id}`}
                      className="font-medium text-white hover:text-violet-300 hover:underline"
                    >
                      {row.school.name}
                    </Link>
                    <p className="font-mono text-xs text-slate-500">
                      {row.school.subdomain}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {row.subscription?.plan.name ?? "— unassigned —"}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {row.studentCount}
                    {row.subscription?.plan.maxStudents != null
                      ? ` / ${row.subscription.plan.maxStudents}`
                      : ""}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {row.subscription
                      ? `${row.subscription.aiGradingUsed}${
                          row.subscription.plan.aiGradingMonthlyQuota != null
                            ? ` / ${row.subscription.plan.aiGradingMonthlyQuota}`
                            : ""
                        }`
                      : "—"}
                  </td>
                  <td className="px-4 py-3 text-slate-400">
                    {row.subscription ? shortDate(row.subscription.endDate) : "—"}
                    {row.subscription?.status === "ACTIVE" && (
                      <span
                        className={
                          "ms-2 text-xs " +
                          ((daysLeft(row) ?? 99) <= 7 ? "text-amber-400" : "text-slate-500")
                        }
                      >
                        {(daysLeft(row) ?? 0) <= 0 ? "ends today" : `${daysLeft(row)}d left`}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {row.subscription ? (
                      <StatusBadge status={row.subscription.status} />
                    ) : (
                      <span className="rounded-full bg-slate-500/10 px-2.5 py-0.5 text-xs font-medium text-slate-400">
                        {t("platformSubscriptions.noPlan")}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {canMutate ? (
                      <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAssignRow(row);
                          setAssignOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/20"
                        title={
                          row.subscription ? "Renew / change plan" : "Assign plan"
                        }
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        {!row.subscription
                          ? "Give plan"
                          : row.subscription.status === "ACTIVE"
                            ? "Renew"
                            : "Give plan"}
                      </button>
                      {row.subscription &&
                        row.subscription.status !== "CANCELLED" && (
                          <button
                            type="button"
                            onClick={() => {
                              setExtendRow(row);
                              setExtendOpen(true);
                            }}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                            title={t("platformSubscriptions.grantExtend")}
                          >
                            <Zap className="h-4 w-4" />
                          </button>
                        )}
                      {row.subscription &&
                        row.subscription.status !== "CANCELLED" && (
                          <button
                            type="button"
                            onClick={() => void handleCancel(row)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                            title={t("platformSubscriptions.cancelSubscription")}
                          >
                            <Ban className="h-4 w-4" />
                          </button>
                        )}
                    </div>
                    ) : null}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && !loading && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-500">
                    {t("platformSubscriptions.noSchoolsYet")}
                  </td>
                </tr>
              )}
              {rows.length > 0 && visibleSchools.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-500">
                    No school matches “{schoolSearch.trim()}”{schoolFilter !== "ALL" ? " in this filter" : ""}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">
          Showing {visibleSchools.length} of {rows.length} schools
        </p>
        </div>
      )}

      {tab === "history" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                className="border-white/10 bg-white/5 ps-9 text-white placeholder:text-slate-500"
                placeholder={t("platformSubscriptions.searchSchoolPlanAdmin")}
                value={historySearch}
                onChange={(e) => {
                  setHistoryPage(1);
                  setHistorySearch(e.target.value);
                }}
              />
            </div>
            <Select
              className="w-40 border-white/10 bg-white/5 text-white"
              value={historyStatus}
              onChange={(e) => {
                setHistoryPage(1);
                setHistoryStatus(e.target.value);
              }}
            >
              <option value="">{t("platformSubscriptions.allStatus")}</option>
              <option value="ACTIVE">{t("platformSubscriptions.active")}</option>
              <option value="EXPIRED">{t("platformSubscriptions.expired")}</option>
              <option value="CANCELLED">{t("platformSubscriptions.cancelled")}</option>
            </Select>
            <Button
              variant="outline"
              className="border-white/10 text-slate-200"
              onClick={() => exportHistoryCsv(historyRows)}
              disabled={historyRows.length === 0}
            >
              <Download className="me-2 h-4 w-4" />
              {t("platformSubscriptions.exportCsv")}
            </Button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/10 text-start text-slate-400">
                  <th className="px-4 py-3">{t("platformSubscriptions.school")}</th>
                  <th className="px-4 py-3">{t("platformSubscriptions.plan")}</th>
                  <th className="px-4 py-3">{t("platformSubscriptions.assignedBy")}</th>
                  <th className="px-4 py-3">{t("platformSubscriptions.assignedDate")}</th>
                  <th className="px-4 py-3">{t("platformSubscriptions.expiredDate")}</th>
                  <th className="px-4 py-3">{t("platformSubscriptions.status")}</th>
                </tr>
              </thead>
              <tbody>
                {historyRows.map((r) => (
                  <tr key={r.id} className="border-b border-white/5 hover:bg-white/5">
                    <td className="px-4 py-3">
                      <Link
                        href={`/platform/schools/${r.school.id}`}
                        className="font-medium text-white hover:underline"
                      >
                        {r.school.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{r.plan}</td>
                    <td className="px-4 py-3 text-slate-300">{r.assignedBy}</td>
                    <td className="px-4 py-3 text-slate-400">
                      {shortDate(r.assignedDate)}
                    </td>
                    <td className="px-4 py-3 text-slate-400">
                      {shortDate(r.expiredDate)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                  </tr>
                ))}
                {historyRows.length === 0 && !historyLoading && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-12 text-center text-slate-500"
                    >
                      {t("platformSubscriptions.noHistoryRecordsYet")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            page={historyPage}
            pageCount={historyPageCount}
            total={historyTotal}
            pageSize={historyPageSize}
            onPageSizeChange={(n) => {
              setHistoryPageSize(n);
              setHistoryPage(1);
            }}
            onPageChange={setHistoryPage}
          />
        </div>
      )}

      <PlanFormDialog
        open={planDialogOpen}
        onClose={() => setPlanDialogOpen(false)}
        plan={editingPlan}
        onSubmit={handleCreateOrUpdatePlan}
      />
      <AssignSubscriptionDialog
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        row={assignRow}
        plans={plans.filter((p) => p.isActive)}
        onSubmit={handleAssign}
      />
      <GrantExtendDialog
        open={extendOpen}
        onClose={() => setExtendOpen(false)}
        row={extendRow}
        onSubmit={handleGrantExtend}
      />
    </div>
  );
}
