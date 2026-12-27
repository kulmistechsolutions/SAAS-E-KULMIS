"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/provider";
import {
  fetchPlatformUnansweredPayments,
  settlePlatformPayment,
  type PaymentOutcome,
  type PlatformUnansweredPayment,
} from "@/lib/platform/api";
import { shortDate } from "@/lib/platform/format";
import { toast } from "@/lib/toast";

/**
 * Payments WaafiPay never said yes or no to. The owner looks each one up in the
 * merchant account by its reference or phone number and says what happened.
 */
export function UnansweredPayments({
  canMutate,
  onSettled,
}: {
  canMutate: boolean;
  onSettled: () => void;
}) {
  const t = useT();
  const [rows, setRows] = useState<PlatformUnansweredPayment[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await fetchPlatformUnansweredPayments());
    } catch (e) {
      setRows([]);
      toast(e instanceof Error ? e.message : "Failed to load payments", "error");
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function settle(row: PlatformUnansweredPayment, outcome: PaymentOutcome) {
    const ask = {
      OPEN: t("platformPayments.confirmOpen"),
      RECORD_ONLY: t("platformPayments.confirmRecord"),
      NOT_RECEIVED: t("platformPayments.confirmNotReceived"),
    }[outcome];
    if (!confirm(`${row.school.name} · ${row.currency} ${Number(row.amount).toFixed(2)}\n\n${ask}`)) return;
    setBusy(row.id);
    try {
      await settlePlatformPayment(row.id, outcome);
      toast(t("platformPayments.saved"), "success");
      await load();
      onSettled();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(null);
    }
  }

  if (!rows) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />;

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-slate-400">{t("platformPayments.explain")}</p>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-white/10 p-6 text-center text-sm text-slate-400">
          {t("platformPayments.none")}
        </p>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-white">{r.school.name}</p>
                  <p className="text-xs text-slate-400">
                    <bdi>{r.school.subdomain}</bdi> · {r.planName} · <bdi>{new Date(r.createdAt).toLocaleString()}</bdi>
                  </p>
                  <p className="mt-1 text-sm text-slate-300">
                    <bdi className="font-semibold tabular-nums">{r.currency} {Number(r.amount).toFixed(2)}</bdi>
                    {" · "}
                    <bdi>{r.payerAccount ?? "—"}</bdi>
                  </p>
                  <p className="break-all font-mono text-xs text-slate-500"><bdi>{r.referenceId}</bdi></p>
                </div>
                <div className="text-end text-xs text-slate-400">
                  {r.subscription && (
                    <p>
                      {r.subscription.status === "ACTIVE"
                        ? t("platformPayments.openUntil")
                        : t("platformPayments.closedSince")}{" "}
                      <bdi>{shortDate(r.subscription.endDate)}</bdi>
                    </p>
                  )}
                  {r.openedAfter && (
                    <p className="mt-1 text-amber-300">
                      {r.openedAfter.paid
                        ? t("platformPayments.paidAgainOn")
                        : t("platformPayments.openedByYouOn")}{" "}
                      <bdi>{shortDate(r.openedAfter.at)}</bdi>
                    </p>
                  )}
                </div>
              </div>
              {canMutate && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button className="h-9" disabled={busy !== null} onClick={() => void settle(r, "OPEN")}>
                    {t("platformPayments.receivedAddTime")}
                  </Button>
                  {r.openedAfter && (
                    <Button className="h-9" variant="outline" disabled={busy !== null} onClick={() => void settle(r, "RECORD_ONLY")}>
                      {t("platformPayments.receivedAlreadyGiven")}
                    </Button>
                  )}
                  <Button className="h-9" variant="outline" disabled={busy !== null} onClick={() => void settle(r, "NOT_RECEIVED")}>
                    {t("platformPayments.notReceived")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
