"use client";


import { useT } from "@/lib/i18n/provider";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Loader2,
  Package,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  apiPurchaseSmsPackage,
  apiSmsBalance,
  apiSmsPackages,
  apiSmsPaymentOrders,
  apiSmsPaymentReceipt,
  apiSmsPaymentStatus,
  apiVerifySmsPayment,
  type SmsBalance,
  type SmsPackage,
  type SmsPaymentOrderRow,
  type SmsPaymentReceipt,
  type SmsPaymentStatusInfo,
  type CustomSmsRate,
} from "@/lib/sms/api";
import { toast } from "@/lib/toast";
import { followPayment, isWaiting } from "@/lib/payments";
import { cn } from "@/lib/utils";

function money(n: string | number, currency = "USD") {
  const v = typeof n === "string" ? Number(n) : n;
  return `${currency} ${Number.isFinite(v) ? v.toFixed(2) : n}`;
}

const STATUS_CLASS: Record<string, string> = {
  SUCCESS: "bg-emerald-500/10 text-emerald-700",
  FAILED: "bg-rose-500/10 text-rose-700",
  EXPIRED: "bg-rose-500/10 text-rose-700",
  PENDING: "bg-amber-500/10 text-amber-700",
  PROCESSING: "bg-sky-500/10 text-sky-700",
  REFUNDED: "bg-violet-500/10 text-violet-700",
  CANCELLED: "bg-muted text-muted-foreground",
};

export default function SchoolSmsPackagesPage() {
  const t = useT();
  const [balance, setBalance] = useState<SmsBalance | null>(null);
  const [packages, setPackages] = useState<SmsPackage[]>([]);
  const [orders, setOrders] = useState<SmsPaymentOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payerAccount, setPayerAccount] = useState("");
  const [channel, setChannel] = useState<"API_PURCHASE" | "HPP_PURCHASE">(
    "API_PURCHASE",
  );
  const [selectedPkg, setSelectedPkg] = useState<string>("");
  /**
   * Buying a quantity rather than a package.
   *
   * A school that needs 640 messages had to buy 1,000 or ask the platform to
   * invent a package. The amount here is only ever displayed — the server
   * prices the order from its own rate, because a price the buyer can name is
   * not a price.
   */
  const [customRate, setCustomRate] = useState<CustomSmsRate | null>(null);
  const [customQty, setCustomQty] = useState("");
  const [receipt, setReceipt] = useState<SmsPaymentReceipt | null>(null);
  const [tab, setTab] = useState<"buy" | "history" | "receipt">("buy");
  const [paymentStatus, setPaymentStatus] = useState<SmsPaymentStatusInfo | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, pkgs, ords, status] = await Promise.all([
        apiSmsBalance(),
        apiSmsPackages(),
        apiSmsPaymentOrders().catch(() => [] as SmsPaymentOrderRow[]),
        apiSmsPaymentStatus().catch(
          () => ({ paymentsUnlocked: true, manualPaymentNumber: null, manualPaymentInstructions: null }) as SmsPaymentStatusInfo,
        ),
      ]);
      setBalance(b);
      setPackages(pkgs.packages);
      setCustomRate(pkgs.custom);
      setOrders(ords);
      setPaymentStatus(status);
      setSelectedPkg(
        (prev) => prev || pkgs.packages.find((p) => p.isActive)?.id || "",
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load packages", "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const customEnabled = Boolean(
    customRate?.pricePerSms && customRate.pricePerSms > 0,
  );
  const customQtyNumber = Number(customQty);
  const customValid =
    customEnabled &&
    Number.isInteger(customQtyNumber) &&
    customQtyNumber >= (customRate?.minSms ?? 0) &&
    customQtyNumber <= (customRate?.maxSms ?? 0);
  // Shown, never sent. The server charges its own figure; this is here so
  // nobody is surprised by what leaves their wallet.
  const customPrice =
    customValid && customRate?.pricePerSms
      ? Math.ceil(customQtyNumber * customRate.pricePerSms * 100) / 100
      : null;

  /** Stay with a payment until the phone is answered, and say if it was not. */
  async function heard(first: SmsPaymentReceipt): Promise<SmsPaymentReceipt> {
    setReceipt(first);
    if (first.hppUrl || !isWaiting(first.status)) return first;
    toast(t("settingsSubscription.approveOnPhone"), "info");
    const end = await followPayment(first, () => apiSmsPaymentReceipt(first.id));
    setReceipt(end);
    if (isWaiting(end.status) || end.status === "EXPIRED") {
      toast(t("settingsSubscription.notConfirmedYet"), "info");
    } else if (end.status !== "SUCCESS") {
      toast(end.failureReason || "Payment failed", "error");
    }
    return end;
  }

  async function buyCustom() {
    if (!customValid) return;
    if (channel === "API_PURCHASE" && !payerAccount.trim()) {
      toast("Enter the mobile wallet number to pay from", "error");
      return;
    }
    setPayingId("custom");
    try {
      const res = await apiPurchaseSmsPackage({
        customCredits: customQtyNumber,
        payerAccount: payerAccount.trim() || undefined,
        channel,
      });
      const end = await heard(res);
      if (end.status === "SUCCESS") {
        toast(`${customQtyNumber} SMS added.`, "success");
        setCustomQty("");
      }
      setTab("receipt");
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Purchase failed", "error");
    } finally {
      setPayingId(null);
    }
  }

  async function buy() {
    if (!selectedPkg) {
      toast("Select a package", "error");
      return;
    }
    if (channel === "API_PURCHASE" && !payerAccount.trim()) {
      toast("Enter the mobile wallet number to pay from", "error");
      return;
    }
    setPayingId(selectedPkg);
    try {
      const res = await apiPurchaseSmsPackage({
        packageId: selectedPkg,
        payerAccount: payerAccount.trim() || undefined,
        channel,
      });
      const end = await heard(res);
      if (end.status === "SUCCESS") {
        toast(
          `Payment successful — ${end.credits} SMS credits activated`,
          "success",
        );
        setTab("receipt");
      } else if (res.hppUrl) {
        toast("Redirecting to WaafiPay…", "info");
        window.open(res.hppUrl, "_blank", "noopener,noreferrer");
        setTab("receipt");
      } else {
        setTab("receipt");
      }
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Payment failed", "error");
    } finally {
      setPayingId(null);
    }
  }

  async function openReceipt(id: string) {
    try {
      const r = await apiSmsPaymentReceipt(id);
      setReceipt(r);
      setTab("receipt");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load receipt", "error");
    }
  }

  async function verify(id: string) {
    try {
      const r = await apiVerifySmsPayment(id);
      setReceipt(r);
      if (r.status === "SUCCESS") {
        toast("Payment verified — credits activated", "success");
      } else {
        toast(`Status: ${r.status}`, "info");
      }
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Verification failed", "error");
    }
  }

  const activePurchase = balance?.purchases.find((p) => p.status === "ACTIVE");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Package className="h-6 w-6 text-primary" />
            {t("smsPackages.smsPackages")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("smsPackages.buySmsCreditsWithHormuudWaafipay")}
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/sms"
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-accent"
          >
            <Wallet className="h-4 w-4" /> {t("smsPackages.sendSms")}
          </Link>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="me-2 h-4 w-4" /> {t("smsPackages.refresh")}
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">{t("smsPackages.remainingBalance")}</p>
          <p className="mt-1 text-3xl font-bold">
            {loading ? "…" : (balance?.creditsRemaining ?? 0)}
          </p>
        </div>
        <div className="rounded-2xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">{t("smsPackages.activePackage")}</p>
          <p className="mt-1 text-lg font-semibold">
            {activePurchase?.package.name ?? "None"}
          </p>
          {activePurchase ? (
            <p className="text-xs text-muted-foreground">
              {activePurchase.creditsRemaining} / {activePurchase.creditsTotal}{" "}
              {t("smsPackages.credits")}
            </p>
          ) : null}
        </div>
        <div className="rounded-2xl border bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">{t("smsPackages.purchases")}</p>
          <p className="mt-1 text-3xl font-bold">
            {balance?.purchases.length ?? 0}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["buy", "Buy package"],
            ["history", "Purchase history"],
            ["receipt", "Receipt"],
          ] as const
        ).map(([id, label]) => (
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

      {tab === "buy" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            {packages.length === 0 ? (
              <div className="rounded-2xl border bg-card p-8 text-center text-muted-foreground">
                {t("smsPackages.noSmsPackagesPublishedYetContact")}
              </div>
            ) : (
              packages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPkg(p.id)}
                  className={cn(
                    "w-full rounded-2xl border p-4 text-start shadow-sm transition",
                    selectedPkg === p.id
                      ? "border-primary bg-primary/5 ring-2 ring-primary/30"
                      : "bg-card hover:border-primary/40",
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{p.name}</p>
                      {p.description ? (
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          {p.description}
                        </p>
                      ) : null}
                      <p className="mt-2 text-sm">
                        <span className="font-medium">
                          {p.credits.toLocaleString()} {t("smsPackages.sms")}
                        </span>
                      </p>
                    </div>
                    <p className="text-lg font-bold text-primary">
                      {money(p.price, p.currency)}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>

          {paymentStatus && !paymentStatus.paymentsUnlocked ? (
            <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
              <h2 className="flex items-center gap-2 font-semibold">
                <Wallet className="h-4 w-4" /> Pay manually
              </h2>
              <p className="text-sm text-muted-foreground">
                Automatic payment is temporarily off. Send the package amount
                to the number below, then contact your school administrator —
                the Super Admin will activate your credits once the transfer
                is confirmed.
              </p>
              {paymentStatus.manualPaymentNumber ? (
                <div className="rounded-xl border bg-secondary/40 p-4">
                  <p className="text-xs text-muted-foreground">Send money to</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-primary">
                    {paymentStatus.manualPaymentNumber}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700">
                  No manual payment number has been set up yet — contact the platform administrator.
                </div>
              )}
              {paymentStatus.manualPaymentInstructions ? (
                <p className="text-sm text-muted-foreground">
                  {paymentStatus.manualPaymentInstructions}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
              <h2 className="flex items-center gap-2 font-semibold">
                <CreditCard className="h-4 w-4" /> {t("smsPackages.payWithWaafipay")}
              </h2>
              <div>
                <Label>{t("smsPackages.paymentChannel")}</Label>
                <Select
                  className="mt-1.5"
                  value={channel}
                  onChange={(e) =>
                    setChannel(e.target.value as "API_PURCHASE" | "HPP_PURCHASE")
                  }
                >
                  <option value="API_PURCHASE">
                    {t("smsPackages.directMobileWalletEvcZaadSahal")}
                  </option>
                  <option value="HPP_PURCHASE">{t("smsPackages.hostedPaymentPage")}</option>
                </Select>
              </div>
              <div>
                <Label>{t("smsPackages.payerMobileNumber")}</Label>
                <Input
                  className="mt-1.5"
                  value={payerAccount}
                  onChange={(e) => setPayerAccount(e.target.value)}
                  placeholder="252611111111"
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("smsPackages.internationalFormatNoRequiredForDirect")}
                </p>
              </div>
              <Button
                className="w-full"
                disabled={!selectedPkg || payingId !== null}
                onClick={() => void buy()}
              >
                {payingId ? (
                  <Loader2 className="me-2 h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="me-2 h-4 w-4" />
                )}
                {t("smsPackages.payActivatePackage")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t("smsPackages.afterWaafiConfirmsPaymentCreditsAre")}
              </p>

              {/* A quantity of the school's own choosing, at the same rate as
                  the packages. Hidden entirely when the platform has not set
                  a rate — an empty box would read as "coming soon". */}
              {customEnabled && customRate && (
                <div className="mt-6 border-t pt-5">
                  <h3 className="font-semibold">Extended SMS</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Need an amount that is not on the list? Enter how many SMS
                    you want — from {customRate.minSms.toLocaleString()} to{" "}
                    {customRate.maxSms.toLocaleString()}.
                  </p>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <div className="min-w-[140px] flex-1">
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        How many SMS
                      </label>
                      <input
                        inputMode="numeric"
                        value={customQty}
                        onChange={(e) =>
                          setCustomQty(e.target.value.replace(/[^0-9]/g, ""))
                        }
                        placeholder={String(customRate.minSms)}
                        className="h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus:border-primary"
                      />
                    </div>
                    <div className="min-w-[120px]">
                      <p className="text-xs text-muted-foreground">You pay</p>
                      <p className="mt-1 text-xl font-bold tabular-nums">
                        {customPrice === null
                          ? "—"
                          : money(customPrice, customRate.currency)}
                      </p>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {money(customRate.pricePerSms ?? 0, customRate.currency)} per
                    SMS. The final amount is confirmed by the payment itself.
                  </p>
                  {customQty && !customValid && (
                    <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                      Enter a whole number between{" "}
                      {customRate.minSms.toLocaleString()} and{" "}
                      {customRate.maxSms.toLocaleString()}.
                    </p>
                  )}
                  <Button
                    className="mt-3 w-full"
                    disabled={!customValid || payingId !== null}
                    onClick={() => void buyCustom()}
                  >
                    {payingId === "custom" ? (
                      <Loader2 className="me-2 h-4 w-4 animate-spin" />
                    ) : (
                      <CreditCard className="me-2 h-4 w-4" />
                    )}
                    Pay for {customValid ? customQtyNumber.toLocaleString() : "—"}{" "}
                    SMS
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}

      {tab === "history" ? (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">{t("smsPackages.package")}</th>
                  <th className="px-4 py-3">{t("smsPackages.amount")}</th>
                  <th className="px-4 py-3">{t("smsPackages.status")}</th>
                  <th className="px-4 py-3">{t("smsPackages.receipt")}</th>
                  <th className="px-4 py-3">{t("smsPackages.date")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {orders.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-10 text-center text-muted-foreground"
                    >
                      {t("smsPackages.noPurchasesYet")}
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => (
                    <tr key={o.id} className="border-b last:border-0">
                      <td className="px-4 py-3">
                        <p className="font-medium">{o.package.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {o.credits} {t("smsPackages.credits")}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {money(o.amount, o.currency)}
                      </td>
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
                          {t("smsPackages.view")}
                        </Button>
                        {(o.status === "PENDING" || o.status === "PROCESSING") && (
                          <Button
                            className="ms-2 h-8 px-3 text-xs"
                            onClick={() => void verify(o.id)}
                          >
                            {t("smsPackages.verify")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {balance && balance.purchases.length > 0 ? (
            <div className="border-t p-4">
              <h3 className="mb-2 text-sm font-semibold">{t("smsPackages.activeCreditWallets")}</h3>
              <ul className="space-y-2 text-sm">
                {balance.purchases.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border px-3 py-2"
                  >
                    <span>
                      {p.package.name}{" "}
                      <span className="text-muted-foreground">({p.status})</span>
                    </span>
                    <span className="font-medium">
                      {p.creditsRemaining} / {p.creditsTotal}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "receipt" ? (
        receipt ? (
          <div className="mx-auto max-w-lg space-y-4 rounded-2xl border bg-card p-6 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{t("smsPackages.paymentReceipt")}</h2>
              {receipt.status === "SUCCESS" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-500" />
              ) : null}
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">{t("smsPackages.status")}</dt>
                <dd className="font-medium">{receipt.status}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("smsPackages.receipt")}</dt>
                <dd className="font-mono text-xs">
                  {receipt.receiptNumber ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("smsPackages.package")}</dt>
                <dd className="font-medium">{receipt.package.name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("smsPackages.credits")}</dt>
                <dd className="font-medium">{receipt.credits}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("smsPackages.amount")}</dt>
                <dd className="font-medium">
                  {money(receipt.amount, receipt.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("smsPackages.waafiTxn")}</dt>
                <dd className="font-mono text-xs">
                  {receipt.waafiTransactionId ?? "—"}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground">{t("smsPackages.reference")}</dt>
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
                <ExternalLink className="h-4 w-4" /> {t("smsPackages.continueOnWaafipay")}
              </a>
            ) : null}
            {(receipt.status === "PENDING" ||
              receipt.status === "PROCESSING") && (
              <Button
                className="w-full"
                variant="outline"
                onClick={() => void verify(receipt.id)}
              >
                {t("smsPackages.verifyPaymentWithWaafi")}
              </Button>
            )}
            {receipt.failureReason ? (
              <p className="text-sm text-rose-600">{receipt.failureReason}</p>
            ) : null}
            {receipt.auditLogs.length > 0 ? (
              <div>
                <h3 className="mb-2 text-sm font-semibold">{t("smsPackages.auditTrail")}</h3>
                <ul className="max-h-48 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                  {receipt.auditLogs.map((a) => (
                    <li key={a.id}>
                      {new Date(a.createdAt).toLocaleString()} — {a.action}:{" "}
                      {a.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-center text-muted-foreground">
            {t("smsPackages.selectAPurchaseFromHistoryTo")}
          </p>
        )
      ) : null}
    </div>
  );
}
