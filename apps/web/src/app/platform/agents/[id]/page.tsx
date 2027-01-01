"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Banknote, HandCoins, Pencil, School } from "lucide-react";
import { AgentFormDialog } from "@/components/platform/agent-form-dialog";
import {
  AgentCards,
  AgentCommissionsTable,
  AgentPayoutsTable,
  AgentSchoolsTable,
  usd,
} from "@/components/platform/agent-statement";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs } from "@/components/ui/tabs";
import { useT } from "@/lib/i18n/provider";
import {
  fetchAgent,
  fetchAssignableSchools,
  payAgent,
  recordAgentCash,
  removeAgentCash,
  setSchoolAgent,
  type AgentDetail,
  type AssignableSchool,
} from "@/lib/platform/agents";
import { fetchPlatformSubscriptionPlans, type PlatformSubscriptionPlan } from "@/lib/platform/api";
import { toast } from "@/lib/toast";

type Open = "edit" | "pay" | "school" | "cash" | null;

export default function PlatformAgentPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<AgentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("schools");
  const [open, setOpen] = useState<Open>(null);

  const load = useCallback(async () => {
    try {
      setDetail(await fetchAgent(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  /** Do it, say so, and show the figures as they now stand. */
  async function act(work: () => Promise<unknown>, done: string) {
    try {
      await work();
      toast(done, "success");
      setOpen(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : t("platformAgents.failed"), "error");
    }
    await load();
  }

  if (error && !detail) return <p className="text-rose-300">{error}</p>;
  if (!detail) return <p className="text-slate-400">{t("platformAgents.loading")}</p>;
  const { agent, totals } = detail;

  return (
    <div className="space-y-6">
      <Link href="/platform/agents" className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
        {t("platformAgents.title")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{agent.name}</h1>
          <p className="mt-1 text-sm text-slate-400">
            <span className="font-mono">{agent.username}</span>
            {agent.phone ? ` · ${agent.phone}` : ""} ·{" "}
            <span className={agent.isActive ? "text-emerald-300" : "text-rose-300"}>
              {t(agent.isActive ? "platformAgents.open" : "platformAgents.closed")}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setOpen("edit")}>
            <Pencil className="me-2 h-4 w-4" />
            {t("platformAgents.edit")}
          </Button>
          <Button variant="outline" onClick={() => setOpen("school")}>
            <School className="me-2 h-4 w-4" />
            {t("platformAgents.giveSchool")}
          </Button>
          <Button variant="outline" onClick={() => setOpen("cash")}>
            <Banknote className="me-2 h-4 w-4" />
            {t("platformAgents.recordCash")}
          </Button>
          <Button
            className="bg-violet-600 hover:bg-violet-500"
            disabled={totals.balance <= 0}
            onClick={() => setOpen("pay")}
          >
            <HandCoins className="me-2 h-4 w-4" />
            {t("platformAgents.payOut")}
          </Button>
        </div>
      </div>

      <AgentCards totals={totals} schools={detail.schools} />
      {detail.rates.length === 0 && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          {t("platformAgents.noRates")}
        </p>
      )}

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "schools", label: t("platformAgents.schools") },
          { id: "commissions", label: t("platformAgents.commissions") },
          { id: "payouts", label: t("platformAgents.payouts") },
        ]}
      />
      {tab === "schools" && (
        <AgentSchoolsTable
          schools={detail.schools}
          actions={(s) => (
            <button
              type="button"
              className="text-xs text-rose-300 hover:underline"
              onClick={() => {
                if (!confirm(t("platformAgents.takeBackConfirm", { school: s.name }))) return;
                void act(() => setSchoolAgent(s.id, null), t("platformAgents.saved"));
              }}
            >
              {t("platformAgents.takeBack")}
            </button>
          )}
        />
      )}
      {tab === "commissions" && (
        <AgentCommissionsTable
          rows={detail.commissions}
          onRemove={(c) => {
            if (!confirm(t("platformAgents.removeConfirm", { amount: usd(c.amountUsd) }))) return;
            void act(() => removeAgentCash(id, c.id), t("platformAgents.saved"));
          }}
        />
      )}
      {tab === "payouts" && <AgentPayoutsTable rows={detail.payouts} />}

      {open === "edit" && (
        <AgentFormDialog detail={detail} onClose={() => setOpen(null)} onSaved={() => void load()} />
      )}
      {open === "pay" && (
        <PayDialog
          name={agent.name}
          amount={totals.balance}
          onClose={() => setOpen(null)}
          onPay={(method, note) =>
            act(
              () =>
                payAgent(id, {
                  amountUsd: totals.balance,
                  method: method || undefined,
                  note: note || undefined,
                }),
              t("platformAgents.paidDone", { amount: usd(totals.balance) }),
            )
          }
        />
      )}
      {open === "school" && (
        <GiveSchoolDialog
          agentId={id}
          onClose={() => setOpen(null)}
          onGive={(schoolId) => act(() => setSchoolAgent(schoolId, id), t("platformAgents.saved"))}
        />
      )}
      {open === "cash" && (
        <CashDialog
          detail={detail}
          onClose={() => setOpen(null)}
          onSave={(body) => act(() => recordAgentCash(id, body), t("platformAgents.saved"))}
        />
      )}
    </div>
  );
}

function Foot({ form, busy, onClose, label }: { form: string; busy: boolean; onClose: () => void; label: string }) {
  const t = useT();
  return (
    <>
      <Button type="button" variant="outline" onClick={onClose}>
        {t("platformAgents.cancel")}
      </Button>
      <Button type="submit" form={form} disabled={busy}>
        {busy ? t("platformAgents.saving") : label}
      </Button>
    </>
  );
}

/** One submit at a time: a second press while the first is going does nothing. */
function useSubmit(work: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    submit: async (e: React.FormEvent) => {
      e.preventDefault();
      if (busy) return;
      setBusy(true);
      try {
        await work();
      } finally {
        setBusy(false);
      }
    },
  };
}

function PayDialog({
  name,
  amount,
  onClose,
  onPay,
}: {
  name: string;
  amount: number;
  onClose: () => void;
  onPay: (method: string, note: string) => Promise<void>;
}) {
  const t = useT();
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const { busy, submit } = useSubmit(() => onPay(method.trim(), note.trim()));
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("platformAgents.payOut")}
      description={t("platformAgents.payHint")}
      footer={<Foot form="agent-pay" busy={busy} onClose={onClose} label={t("platformAgents.payConfirm", { amount: usd(amount) })} />}
    >
      <form id="agent-pay" onSubmit={submit} className="space-y-4">
        <p className="rounded-lg border p-4 text-center">
          <span className="block text-sm text-muted-foreground">{name}</span>
          <span className="mt-1 block text-3xl font-bold">{usd(amount)}</span>
        </p>
        <div>
          <Label htmlFor="pay-method">{t("platformAgents.method")}</Label>
          <Input id="pay-method" maxLength={60} placeholder="EVC Plus" value={method} onChange={(e) => setMethod(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="pay-note">{t("platformAgents.note")}</Label>
          <Input id="pay-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </form>
    </Dialog>
  );
}

function GiveSchoolDialog({
  agentId,
  onClose,
  onGive,
}: {
  agentId: string;
  onClose: () => void;
  onGive: (schoolId: string) => Promise<void>;
}) {
  const t = useT();
  const [schools, setSchools] = useState<AssignableSchool[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const { busy, submit } = useSubmit(async () => {
    const s = schools.find((x) => x.id === schoolId);
    if (!s) return;
    if (s.agent && !confirm(t("platformAgents.moveConfirm", { school: s.name, name: s.agent.name }))) return;
    await onGive(s.id);
  });
  useEffect(() => {
    fetchAssignableSchools()
      .then((all) => setSchools(all.filter((s) => s.agent?.id !== agentId)))
      .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
  }, [agentId]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("platformAgents.giveSchool")}
      description={t("platformAgents.giveSchoolHint")}
      footer={<Foot form="agent-school" busy={busy || !schoolId} onClose={onClose} label={t("platformAgents.save")} />}
    >
      <form id="agent-school" onSubmit={submit}>
        <Label htmlFor="give-school">{t("platformAgents.school")}</Label>
        <Select id="give-school" value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
          <option value="">{t("platformAgents.chooseSchool")}</option>
          {schools.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.subdomain}){s.agent ? ` — ${s.agent.name}` : ""}
            </option>
          ))}
        </Select>
      </form>
    </Dialog>
  );
}

function CashDialog({
  detail,
  onClose,
  onSave,
}: {
  detail: AgentDetail;
  onClose: () => void;
  onSave: (body: { schoolId: string; planId: string; months: number; paidUsd: number; note?: string }) => Promise<void>;
}) {
  const t = useT();
  const [plans, setPlans] = useState<PlatformSubscriptionPlan[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [planId, setPlanId] = useState("");
  const [months, setMonths] = useState("1");
  const [paid, setPaid] = useState("");
  const [note, setNote] = useState("");
  const rate = detail.rates.find((r) => r.planId === planId)?.amountUsd ?? 0;
  const ready = !!schoolId && !!planId && Number(months) >= 1 && Number(paid) > 0;
  const earns = Math.min(rate * Number(months || 0), Number(paid || 0));
  const { busy, submit } = useSubmit(() =>
    onSave({
      schoolId,
      planId,
      months: Math.trunc(Number(months)),
      paidUsd: Math.round(Number(paid) * 100) / 100,
      note: note.trim() || undefined,
    }),
  );
  useEffect(() => {
    fetchPlatformSubscriptionPlans()
      .then((all) => setPlans(all.filter((p) => detail.rates.some((r) => r.planId === p.id))))
      .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
  }, [detail.rates]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("platformAgents.recordCash")}
      description={t("platformAgents.recordCashHint")}
      footer={<Foot form="agent-cash" busy={busy || !ready} onClose={onClose} label={t("platformAgents.save")} />}
    >
      <form id="agent-cash" onSubmit={submit} className="space-y-4">
        <div>
          <Label htmlFor="cash-school">{t("platformAgents.school")}</Label>
          <Select id="cash-school" value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
            <option value="">{t("platformAgents.chooseSchool")}</option>
            {detail.schools.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="cash-plan">{t("platformAgents.plan")}</Label>
          <Select id="cash-plan" value={planId} onChange={(e) => setPlanId(e.target.value)}>
            <option value="">{t("platformAgents.choosePlan")}</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label htmlFor="cash-months">{t("platformAgents.months")}</Label>
            <Input id="cash-months" type="number" min={1} max={24} value={months} onChange={(e) => setMonths(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="cash-paid">{t("platformAgents.schoolPaid")} ($)</Label>
            <Input id="cash-paid" type="number" min={0} step="0.01" value={paid} onChange={(e) => setPaid(e.target.value)} />
          </div>
        </div>
        <div>
          <Label htmlFor="cash-note">{t("platformAgents.note")}</Label>
          <Input id="cash-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("platformAgents.commission")}: <span className="font-semibold text-foreground">{usd(earns)}</span>
        </p>
      </form>
    </Dialog>
  );
}
