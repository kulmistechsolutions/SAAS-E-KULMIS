"use client";


import { useT } from "@/lib/i18n/provider";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Layers,
  Loader2,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { shortDate } from "@/lib/students/format";
import { useIsSchoolSuperAdmin } from "@/lib/users/super-admin";
import { toast } from "@/lib/toast";
import { followPayment, isWaiting } from "@/lib/payments";
import type {
  SchoolSubscriptionMe,
  SubscriptionExtendResource,
  SubscriptionExtensionOrderRow,
} from "@/lib/subscriptions/types";
import {
  apiPreviewSubscriptionExtend,
  apiPurchaseSubscriptionExtend,
  apiPurchaseSubscriptionPlan,
  apiSubscriptionExtensionOrders,
  apiSubscriptionExtensionReceipt,
  apiSubscriptionPaymentOrders,
  apiSubscriptionPaymentReceipt,
  apiSubscriptionPlans,
  apiVerifySubscriptionExtension,
  apiVerifySubscriptionPayment,
  type AvailableSubscriptionPlan,
  type SubscriptionPaymentOrderRow,
  type SubscriptionPaymentReceipt,
} from "@/lib/subscriptions/api";

function money(n: string | number | null, currency = "USD") {
  if (n == null) return "—";
  const v = typeof n === "string" ? Number(n) : n;
  return `${currency} ${Number.isFinite(v) ? v.toFixed(2) : n}`;
}

const STATUS_CLASS: Record<string, string> = {
  SUCCESS: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  FAILED: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  EXPIRED: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  PENDING: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  PROCESSING: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  CANCELLED: "bg-muted text-muted-foreground",
};

function UsageBar({
  label,
  used,
  limit,
  remaining,
}: {
  label: string;
  used: number;
  limit: number | null;
  remaining: number | null;
}) {
  const t = useT();
  const pct =
    limit == null || limit <= 0
      ? null
      : Math.min(100, Math.round((used / limit) * 100));
  const unlimited = limit == null;

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">
          {unlimited
            ? `${used.toLocaleString()} used · Unlimited`
            : `${used.toLocaleString()} / ${limit.toLocaleString()}`}
        </p>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-secondary">
        <div
          className={cn(
            "h-full rounded-full transition-all",
            pct == null
              ? "w-1/12 bg-emerald-500/60"
              : pct >= 90
                ? "bg-rose-500"
                : pct >= 70
                  ? "bg-amber-500"
                  : "bg-emerald-500",
          )}
          style={{ width: pct == null ? "8%" : `${pct}%` }}
        />
      </div>
      {!unlimited && remaining != null && (
        <p className="mt-2 text-xs text-muted-foreground">
          {remaining.toLocaleString()} {t("settingsSubscription.remainingThisPeriod")}
        </p>
      )}
    </div>
  );
}

function ExtendTriggerButton({
  active,
  onClick,
}: {
  active: boolean;
  onClick: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full rounded-lg border px-3 py-1.5 text-xs font-medium transition",
        active
          ? "border-primary bg-primary/10 text-primary"
          : "border-dashed text-muted-foreground hover:border-primary/40 hover:text-primary",
      )}
    >
      {active
        ? t("settingsSubscription.cancelExtend")
        : t("settingsSubscription.extendCapacity")}
    </button>
  );
}

export default function SubscriptionSettingsPage() {
  const t = useT();
  const router = useRouter();
  const isAdmin = useIsSchoolSuperAdmin();
  const [tab, setTab] = useState<"current" | "plans" | "history" | "receipt">(
    "current",
  );

  const [data, setData] = useState<SchoolSubscriptionMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [plans, setPlans] = useState<AvailableSubscriptionPlan[]>([]);
  const [orders, setOrders] = useState<SubscriptionPaymentOrderRow[]>([]);
  const [selectedPlan, setSelectedPlan] = useState("");
  const [billingCycle, setBillingCycle] = useState<"MONTHLY" | "YEARLY">(
    "MONTHLY",
  );
  const [payerAccount, setPayerAccount] = useState("");
  const [channel, setChannel] = useState<"API_PURCHASE" | "HPP_PURCHASE">(
    "API_PURCHASE",
  );
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<SubscriptionPaymentReceipt | null>(
    null,
  );

  const [extendResource, setExtendResource] =
    useState<SubscriptionExtendResource | null>(null);
  const [extendQty, setExtendQty] = useState(10);
  const [extendPreview, setExtendPreview] = useState<{
    unitPriceUsd: number | string;
    amount: number | string;
    cycleRemainingDays: number;
    cycleTotalDays: number;
  } | null>(null);
  const [extendPreviewLoading, setExtendPreviewLoading] = useState(false);
  const [extendPayerAccount, setExtendPayerAccount] = useState("");
  const [extendChannel, setExtendChannel] = useState<
    "API_PURCHASE" | "HPP_PURCHASE"
  >("API_PURCHASE");
  const [extending, setExtending] = useState(false);
  const [extensions, setExtensions] = useState<SubscriptionExtensionOrderRow[]>(
    [],
  );

  useEffect(() => {
    if (!isAdmin) router.replace("/settings");
  }, [isAdmin, router]);

  const loadCurrent = useCallback(() => {
    setLoading(true);
    return api<SchoolSubscriptionMe>("/subscriptions/me")
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Failed to load subscription");
        setData(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const loadPlans = useCallback(async () => {
    try {
      const [p, o] = await Promise.all([
        apiSubscriptionPlans(),
        apiSubscriptionPaymentOrders().catch(() => []),
      ]);
      setPlans(p);
      setOrders(o);
      setSelectedPlan((prev) => prev || p[0]?.id || "");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load plans", "error");
    }
  }, []);

  const loadExtensions = useCallback(async () => {
    try {
      setExtensions(await apiSubscriptionExtensionOrders());
    } catch {
      // non-critical — the current-usage view still works without history
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void loadCurrent();
    void loadPlans();
    void loadExtensions();
  }, [isAdmin, loadCurrent, loadPlans, loadExtensions]);

  useEffect(() => {
    if (!extendResource || extendQty <= 0) {
      setExtendPreview(null);
      return;
    }
    let cancelled = false;
    setExtendPreviewLoading(true);
    apiPreviewSubscriptionExtend({ resource: extendResource, quantity: extendQty })
      .then((res) => {
        if (!cancelled) setExtendPreview(res);
      })
      .catch((e) => {
        if (!cancelled) {
          setExtendPreview(null);
          toast(e instanceof Error ? e.message : "Failed to price extension", "error");
        }
      })
      .finally(() => {
        if (!cancelled) setExtendPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [extendResource, extendQty]);

  async function payExtend() {
    if (!extendResource) return;
    if (extendChannel === "API_PURCHASE" && !extendPayerAccount.trim()) {
      return toast("Enter the mobile wallet number to pay from", "error");
    }
    setExtending(true);
    try {
      const res = await apiPurchaseSubscriptionExtend({
        resource: extendResource,
        quantity: extendQty,
        payerAccount: extendPayerAccount.trim() || undefined,
        channel: extendChannel,
      });
      if (res.hppUrl && isWaiting(res.status)) {
        toast("Redirecting to WaafiPay…", "info");
        window.open(res.hppUrl, "_blank", "noopener,noreferrer");
      } else {
        if (isWaiting(res.status)) toast(t("settingsSubscription.approveOnPhone"), "info");
        const end = await followPayment(res, () => apiSubscriptionExtensionReceipt(res.id));
        if (end.status === "SUCCESS") {
          toast(`Extended — +${extendQty} ${extendResource.toLowerCase()}`, "success");
          setExtendResource(null);
          setExtendPreview(null);
          setExtendPayerAccount("");
        } else if (isWaiting(end.status) || end.status === "EXPIRED") {
          toast(t("settingsSubscription.notConfirmedYet"), "info");
        } else {
          toast(end.failureReason || "Payment failed", "error");
        }
      }
      await Promise.all([loadCurrent(), loadExtensions()]);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Payment failed", "error");
    } finally {
      setExtending(false);
    }
  }

  async function verifyExtend(id: string) {
    try {
      const r = await apiVerifySubscriptionExtension(id);
      if (r.status === "SUCCESS") {
        toast("Payment verified — capacity extended", "success");
        await loadCurrent();
      } else {
        toast(`Status: ${r.status}`, "info");
      }
      await loadExtensions();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Verification failed", "error");
    }
  }

  async function buy() {
    if (!selectedPlan) return toast("Select a plan", "error");
    if (channel === "API_PURCHASE" && !payerAccount.trim()) {
      return toast("Enter the mobile wallet number to pay from", "error");
    }
    setPaying(true);
    try {
      const res = await apiPurchaseSubscriptionPlan({
        planId: selectedPlan,
        payerAccount: payerAccount.trim() || undefined,
        channel,
        billingCycle,
      });
      setReceipt(res);
      if (res.hppUrl && isWaiting(res.status)) {
        toast("Redirecting to WaafiPay…", "info");
        window.open(res.hppUrl, "_blank", "noopener,noreferrer");
      } else {
        if (isWaiting(res.status)) toast(t("settingsSubscription.approveOnPhone"), "info");
        const end = await followPayment(res, () => apiSubscriptionPaymentReceipt(res.id));
        setReceipt(end);
        if (end.status === "SUCCESS") {
          toast(`Subscription activated — plan "${end.plan.name}"`, "success");
        } else if (isWaiting(end.status) || end.status === "EXPIRED") {
          toast(t("settingsSubscription.notConfirmedYet"), "info");
        } else {
          toast(end.failureReason || "Payment failed", "error");
        }
      }
      setTab("receipt");
      await Promise.all([loadCurrent(), loadPlans()]);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Payment failed", "error");
    } finally {
      setPaying(false);
    }
  }

  async function openReceipt(id: string) {
    try {
      const r = await apiSubscriptionPaymentReceipt(id);
      setReceipt(r);
      setTab("receipt");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load receipt", "error");
    }
  }

  async function verify(id: string) {
    try {
      const r = await apiVerifySubscriptionPayment(id);
      setReceipt(r);
      if (r.status === "SUCCESS") {
        toast("Payment verified — subscription activated", "success");
        await loadCurrent();
      } else {
        toast(`Status: ${r.status}`, "info");
      }
      await loadPlans();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Verification failed", "error");
    }
  }

  if (!isAdmin) return null;

  const toneStyles = {
    green:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
    orange:
      "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100",
    red: "border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-100",
  } as const;

  const ToneIcon =
    data?.banner.tone === "green"
      ? CheckCircle2
      : data?.banner.tone === "orange"
        ? AlertTriangle
        : XCircle;

  const TABS = [
    ["current", "Current"],
    ["plans", "Plans"],
    ["history", "Payment history"],
    ["receipt", "Receipt"],
  ] as const;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Layers className="h-6 w-6 text-primary" />
          {t("settingsSubscription.subscription")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("settingsSubscription.currentPlanUsageAndUpgradeOptions")}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm",
              tab === id
                ? "bg-primary text-primary-foreground"
                : "bg-secondary text-muted-foreground hover:bg-secondary/80",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "current" && (
        <>
          {loading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("settingsSubscription.loadingSubscription")}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {!loading && data && (
            <>
              <div
                role="status"
                className={cn(
                  "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
                  toneStyles[data.banner.tone],
                )}
              >
                <ToneIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">{data.banner.message}</p>
                  <p className="mt-0.5 text-xs opacity-80">
                    {t("settingsSubscription.status")} {data.status}
                    {data.daysRemaining != null && data.daysRemaining >= 0
                      ? ` · ${data.daysRemaining} day(s) left`
                      : ""}
                  </p>
                </div>
              </div>

              <dl className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-xs text-muted-foreground">{t("settingsSubscription.plan")}</dt>
                  <dd className="mt-1 font-medium">
                    {data.plan?.name ?? "No plan assigned"}
                  </dd>
                </div>
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-xs text-muted-foreground">{t("settingsSubscription.period")}</dt>
                  <dd className="mt-1 font-medium">
                    {data.startDate || data.endDate
                      ? `${shortDate(data.startDate)} → ${shortDate(data.endDate)}`
                      : "—"}
                    {data.billingCycle && (
                      <span className="ms-2 text-xs font-normal text-muted-foreground">
                        (
                        {data.billingCycle === "YEARLY"
                          ? t("settingsSubscription.yearly")
                          : t("settingsSubscription.monthly")}
                        )
                      </span>
                    )}
                  </dd>
                </div>
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-xs text-muted-foreground">{t("settingsSubscription.assignedBy")}</dt>
                  <dd className="mt-1 font-medium">
                    {data.assignedByUsername ?? "Self-purchased"}
                  </dd>
                </div>
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-xs text-muted-foreground">{t("settingsSubscription.assignedOn")}</dt>
                  <dd className="mt-1 font-medium">{shortDate(data.assignedAt)}</dd>
                </div>
              </dl>

              <div>
                <h2 className="mb-3 text-sm font-semibold">{t("settingsSubscription.usage")}</h2>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-2">
                    <UsageBar
                      label={t("settingsSubscription.students")}
                      used={data.studentCount}
                      limit={data.studentLimit}
                      remaining={data.studentsRemaining}
                    />
                    {data.canExtendStudents && (
                      <ExtendTriggerButton
                        active={extendResource === "STUDENT"}
                        onClick={() =>
                          setExtendResource((r) => (r === "STUDENT" ? null : "STUDENT"))
                        }
                      />
                    )}
                  </div>
                  <div className="space-y-2">
                    <UsageBar
                      label={t("settingsSubscription.teachers")}
                      used={data.teacherCount}
                      limit={data.teacherLimit}
                      remaining={data.teachersRemaining}
                    />
                    {data.canExtendTeachers && (
                      <ExtendTriggerButton
                        active={extendResource === "TEACHER"}
                        onClick={() =>
                          setExtendResource((r) => (r === "TEACHER" ? null : "TEACHER"))
                        }
                      />
                    )}
                  </div>
                  <div className="space-y-2">
                    <UsageBar
                      label={t("settingsSubscription.aiGradingThisMonth")}
                      used={data.aiGradingUsed}
                      limit={data.aiLimit}
                      remaining={data.aiRemaining}
                    />
                    {data.canExtendAiGrading && (
                      <ExtendTriggerButton
                        active={extendResource === "AI_GRADING"}
                        onClick={() =>
                          setExtendResource((r) => (r === "AI_GRADING" ? null : "AI_GRADING"))
                        }
                      />
                    )}
                  </div>
                </div>

                {extendResource && (
                  <div className="mt-4 space-y-4 rounded-2xl border border-primary/30 bg-primary/5 p-5">
                    <h3 className="font-semibold">
                      {t("settingsSubscription.extendCapacity")} —{" "}
                      {extendResource === "STUDENT"
                        ? t("settingsSubscription.students")
                        : extendResource === "TEACHER"
                          ? t("settingsSubscription.teachers")
                          : t("settingsSubscription.aiGradingThisMonth")}
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label>{t("settingsSubscription.howManyMoreUnits")}</Label>
                        <Input
                          className="mt-1.5"
                          type="number"
                          min={1}
                          value={extendQty}
                          onChange={(e) => setExtendQty(Math.max(1, Number(e.target.value) || 0))}
                        />
                      </div>
                      <div>
                        <Label>{t("settingsSubscription.paymentChannel")}</Label>
                        <Select
                          className="mt-1.5"
                          value={extendChannel}
                          onChange={(e) =>
                            setExtendChannel(e.target.value as "API_PURCHASE" | "HPP_PURCHASE")
                          }
                        >
                          <option value="API_PURCHASE">
                            {t("settingsSubscription.directMobileWalletEvcZaadSahal")}
                          </option>
                          <option value="HPP_PURCHASE">
                            {t("settingsSubscription.hostedPaymentPage")}
                          </option>
                        </Select>
                      </div>
                    </div>
                    <div>
                      <Label>{t("settingsSubscription.payerMobileNumber")}</Label>
                      <Input
                        className="mt-1.5"
                        value={extendPayerAccount}
                        onChange={(e) => setExtendPayerAccount(e.target.value)}
                        placeholder="252611111111"
                      />
                    </div>

                    <div className="rounded-xl border bg-card p-4 text-sm">
                      {extendPreviewLoading ? (
                        <p className="flex items-center gap-2 text-muted-foreground">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t("settingsSubscription.calculatingPrice")}
                        </p>
                      ) : extendPreview ? (
                        <>
                          <p className="text-lg font-bold text-primary">
                            {money(extendPreview.amount)}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {t("settingsSubscription.proratedForDaysLeftInCycle", {
                              days: extendPreview.cycleRemainingDays,
                              total: extendPreview.cycleTotalDays,
                            })}
                          </p>
                        </>
                      ) : (
                        <p className="text-muted-foreground">
                          {t("settingsSubscription.enterAQuantityToSeePrice")}
                        </p>
                      )}
                    </div>

                    <Button
                      className="w-full"
                      disabled={extending || !extendPreview || Number(extendPreview.amount) <= 0}
                      onClick={() => void payExtend()}
                    >
                      {extending ? (
                        <Loader2 className="me-2 h-4 w-4 animate-spin" />
                      ) : (
                        <CreditCard className="me-2 h-4 w-4" />
                      )}
                      {t("settingsSubscription.payAmpExtendNow")}
                    </Button>
                  </div>
                )}

                {extensions.length > 0 && (
                  <div className="mt-4 overflow-hidden rounded-2xl border bg-card shadow-sm">
                    <div className="overflow-x-auto">
                      <table className="w-full text-start text-sm">
                        <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                          <tr>
                            <th className="px-4 py-2">{t("settingsSubscription.extendCapacity")}</th>
                            <th className="px-4 py-2">{t("settingsSubscription.amount")}</th>
                            <th className="px-4 py-2">{t("settingsSubscription.status")}</th>
                            <th className="px-4 py-2">{t("settingsSubscription.date")}</th>
                            <th className="px-4 py-2" />
                          </tr>
                        </thead>
                        <tbody>
                          {extensions.slice(0, 5).map((o) => (
                            <tr key={o.id} className="border-b last:border-0">
                              <td className="px-4 py-2">
                                +{o.quantity} {o.resource.toLowerCase()}
                              </td>
                              <td className="px-4 py-2">{money(o.amount, o.currency)}</td>
                              <td className="px-4 py-2">
                                <span
                                  className={cn(
                                    "rounded-full px-2 py-0.5 text-xs font-medium",
                                    STATUS_CLASS[o.status] ?? STATUS_CLASS.PENDING,
                                  )}
                                >
                                  {o.status}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-xs text-muted-foreground">
                                {new Date(o.createdAt).toLocaleString()}
                              </td>
                              <td className="px-4 py-2 text-end">
                                {(o.status === "PENDING" || o.status === "PROCESSING") && (
                                  <Button
                                    className="h-8 px-3 text-xs"
                                    onClick={() => void verifyExtend(o.id)}
                                  >
                                    {t("settingsSubscription.verify")}
                                  </Button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              {(!data.plan || data.status !== "ACTIVE") && (
                <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
                  <p className="font-medium">
                    {data.plan
                      ? "Renew your subscription to keep using premium features."
                      : "No plan assigned yet — pick one to unlock student/teacher limits and AI grading."}
                  </p>
                  <Button className="mt-3" onClick={() => setTab("plans")}>
                    {t("settingsSubscription.viewAvailablePlans")}
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {tab === "plans" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="flex justify-center rounded-lg bg-secondary p-1">
              {(["MONTHLY", "YEARLY"] as const).map((cycle) => (
                <button
                  key={cycle}
                  type="button"
                  onClick={() => setBillingCycle(cycle)}
                  className={cn(
                    "flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition",
                    billingCycle === cycle
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground",
                  )}
                >
                  {cycle === "MONTHLY"
                    ? t("settingsSubscription.monthly")
                    : t("settingsSubscription.yearly")}
                </button>
              ))}
            </div>
            {plans.length === 0 ? (
              <div className="rounded-2xl border bg-card p-8 text-center text-muted-foreground">
                {t("settingsSubscription.noPlansPublishedYetContactYour")}
              </div>
            ) : (
              plans.map((p) => {
                const price =
                  billingCycle === "YEARLY"
                    ? p.computedYearlyPriceUsd
                    : p.computedMonthlyPriceUsd;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPlan(p.id)}
                    className={cn(
                      "w-full rounded-2xl border p-4 text-start shadow-sm transition",
                      selectedPlan === p.id
                        ? "border-primary bg-primary/5 ring-2 ring-primary/30"
                        : "bg-card hover:border-primary/40",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold">{p.name}</p>
                        <p className="mt-2 text-sm text-muted-foreground">
                          {p.maxStudents ?? "Unlimited"} {t("settingsSubscription.students")}{" "}
                          {p.maxTeachers ?? "Unlimited"} {t("settingsSubscription.teachers")}{" "}
                          {p.aiGradingMonthlyQuota ?? "Unlimited"} {t("settingsSubscription.aiGradesMo")}
                        </p>
                        {p.pricePerStudentUsd != null ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {t("settingsSubscription.perStudentRate", {
                              rate: String(p.pricePerStudentUsd),
                            })}
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {p.durationDays} {t("settingsSubscription.days")}
                          </p>
                        )}
                      </div>
                      <div className="text-end">
                        <p className="text-lg font-bold text-primary">{money(price)}</p>
                        <p className="text-xs text-muted-foreground">
                          /
                          {billingCycle === "YEARLY"
                            ? t("settingsSubscription.yr")
                            : t("settingsSubscription.mo")}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
            <h2 className="flex items-center gap-2 font-semibold">
              <CreditCard className="h-4 w-4" /> {t("settingsSubscription.payWithWaafipay")}
            </h2>
            <div>
              <Label>{t("settingsSubscription.paymentChannel")}</Label>
              <Select
                className="mt-1.5"
                value={channel}
                onChange={(e) =>
                  setChannel(e.target.value as "API_PURCHASE" | "HPP_PURCHASE")
                }
              >
                <option value="API_PURCHASE">
                  {t("settingsSubscription.directMobileWalletEvcZaadSahal")}
                </option>
                <option value="HPP_PURCHASE">{t("settingsSubscription.hostedPaymentPage")}</option>
              </Select>
            </div>
            <div>
              <Label>{t("settingsSubscription.payerMobileNumber")}</Label>
              <Input
                className="mt-1.5"
                value={payerAccount}
                onChange={(e) => setPayerAccount(e.target.value)}
                placeholder="252611111111"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {t("settingsSubscription.internationalFormatNoRequiredForDirect")}
              </p>
            </div>
            <Button
              className="w-full"
              disabled={!selectedPlan || paying}
              onClick={() => void buy()}
            >
              {paying ? (
                <Loader2 className="me-2 h-4 w-4 animate-spin" />
              ) : (
                <CreditCard className="me-2 h-4 w-4" />
              )}
              {t("settingsSubscription.payAmpActivatePlan")}
            </Button>
            <p className="text-xs text-muted-foreground">
              {t("settingsSubscription.afterWaafiConfirmsPaymentYourPlan")}
            </p>
          </div>
        </div>
      )}

      {tab === "history" && (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">{t("settingsSubscription.plan")}</th>
                  <th className="px-4 py-3">{t("settingsSubscription.amount")}</th>
                  <th className="px-4 py-3">{t("settingsSubscription.status")}</th>
                  <th className="px-4 py-3">{t("settingsSubscription.receipt")}</th>
                  <th className="px-4 py-3">{t("settingsSubscription.date")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                      {t("settingsSubscription.noPurchasesYet")}
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => (
                    <tr key={o.id} className="border-b last:border-0">
                      <td className="px-4 py-3 font-medium">{o.plan.name}</td>
                      <td className="px-4 py-3">{money(o.amount, o.currency)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            STATUS_CLASS[o.status] ?? STATUS_CLASS.PENDING,
                          )}
                        >
                          {o.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">
                        {o.receiptNumber ?? o.referenceId}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {new Date(o.paidAt ?? o.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <Button
                          variant="outline"
                          className="h-8 px-3 text-xs"
                          onClick={() => void openReceipt(o.id)}
                        >
                          {t("settingsSubscription.view")}
                        </Button>
                        {(o.status === "PENDING" || o.status === "PROCESSING") && (
                          <Button
                            className="ms-2 h-8 px-3 text-xs"
                            onClick={() => void verify(o.id)}
                          >
                            {t("settingsSubscription.verify")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "receipt" &&
        (receipt ? (
          <div className="mx-auto max-w-lg space-y-4 rounded-2xl border bg-card p-6 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{t("settingsSubscription.paymentReceipt")}</h2>
              {receipt.status === "SUCCESS" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-500" />
              ) : null}
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">{t("settingsSubscription.status")}</dt>
                <dd className="font-medium">{receipt.status}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("settingsSubscription.receipt")}</dt>
                <dd className="font-mono text-xs">{receipt.receiptNumber ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("settingsSubscription.plan")}</dt>
                <dd className="font-medium">{receipt.plan.name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("settingsSubscription.amount")}</dt>
                <dd className="font-medium">{money(receipt.amount, receipt.currency)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("settingsSubscription.waafiTxn")}</dt>
                <dd className="font-mono text-xs">
                  {receipt.waafiTransactionId ?? "—"}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground">{t("settingsSubscription.reference")}</dt>
                <dd className="font-mono text-xs">{receipt.referenceId}</dd>
              </div>
            </dl>
            {receipt.hppUrl && receipt.status !== "SUCCESS" ? (
              <a
                href={receipt.hppUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
              >
                <ExternalLink className="h-4 w-4" /> {t("settingsSubscription.continueOnWaafipay")}
              </a>
            ) : null}
            {(receipt.status === "PENDING" || receipt.status === "PROCESSING") && (
              <Button
                className="w-full"
                variant="outline"
                onClick={() => void verify(receipt.id)}
              >
                {t("settingsSubscription.verifyPaymentWithWaafi")}
              </Button>
            )}
            {receipt.failureReason ? (
              <p className="text-sm text-rose-600">{receipt.failureReason}</p>
            ) : null}
            {receipt.auditLogs.length > 0 ? (
              <div>
                <h3 className="mb-2 text-sm font-semibold">{t("settingsSubscription.auditTrail")}</h3>
                <ul className="max-h-48 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                  {receipt.auditLogs.map((a) => (
                    <li key={a.id}>
                      {new Date(a.createdAt).toLocaleString()} — {a.action}: {a.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-center text-muted-foreground">
            {t("settingsSubscription.selectAPurchaseFromPaymentHistory")}
          </p>
        ))}
    </div>
  );
}
