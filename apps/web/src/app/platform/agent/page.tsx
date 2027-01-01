"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Plus, Search } from "lucide-react";
import { AGENT_TRIAL_DAYS } from "@ekulmis/shared";
import {
  AgentCards,
  AgentCommissionsTable,
  AgentPayoutsTable,
  AgentSchoolsTable,
  usd,
} from "@/components/platform/agent-statement";
import { SchoolFormDialog } from "@/components/platform/school-form-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { Select } from "@/components/ui/select";
import { Tabs } from "@/components/ui/tabs";
import { useT } from "@/lib/i18n/provider";
import {
  assignAgentPlan,
  changeAgentPassword,
  createAgentSchool,
  fetchAgentOverview,
  type AgentOverview,
  type AgentSchool,
  type AgentSchoolState,
} from "@/lib/platform/agents";
import { usePlatformAuth } from "@/lib/platform/auth";
import { toast } from "@/lib/toast";

const STATES: AgentSchoolState[] = ["ACTIVE", "TRIAL", "EXPIRED", "SUSPENDED"];

/** An agent's own page: their schools, what they have earned and been paid. */
export default function AgentHomePage() {
  const t = useT();
  const router = useRouter();
  const { admin, logout } = usePlatformAuth();
  const [data, setData] = useState<AgentOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("schools");
  const [search, setSearch] = useState("");
  const [state, setState] = useState<AgentSchoolState | "">("");
  const [adding, setAdding] = useState(false);
  const [planFor, setPlanFor] = useState<AgentSchool | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchAgentOverview());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const mine = useMemo(() => (data?.schools ?? []).filter((s) => s.mine), [data]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.schools ?? []).filter(
      (s) =>
        (!state || s.state === state) &&
        (!q || s.name.toLowerCase().includes(q) || s.subdomain.includes(q)),
    );
  }, [data, search, state]);

  if (error && !data) return <p className="text-rose-300">{error}</p>;
  if (!data) return <p className="text-slate-400">{t("platformAgents.loading")}</p>;
  const canAssign = data.permissions.includes("subscriptions.assign");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {t("platformAgents.hello", { name: admin?.name ?? admin?.username ?? "" })}
          </h1>
          <p className="mt-1 text-sm text-slate-400">{t("platformAgents.mySubtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setPasswordOpen(true)}>
            <KeyRound className="me-2 h-4 w-4" />
            {t("platformAgents.changePassword")}
          </Button>
          {data.permissions.includes("schools.create") && (
            <Button className="bg-violet-600 hover:bg-violet-500" onClick={() => setAdding(true)}>
              <Plus className="me-2 h-4 w-4" />
              {t("platformAgents.registerSchool")}
            </Button>
          )}
        </div>
      </div>

      <AgentCards totals={data.totals} schools={mine} />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "schools", label: t("platformAgents.schools") },
          { id: "commissions", label: t("platformAgents.commissions") },
          { id: "payouts", label: t("platformAgents.payouts") },
          { id: "plans", label: t("platformAgents.plans") },
        ]}
      />

      {tab === "schools" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <div className="relative w-full max-w-md">
              <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                className="border-white/10 bg-white/5 ps-9 text-white"
                placeholder={t("platformAgents.searchSchools")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Select
              className="w-44"
              aria-label={t("platformAgents.status")}
              value={state}
              onChange={(e) => setState(e.target.value as AgentSchoolState | "")}
            >
              <option value="">{t("platformAgents.allStates")}</option>
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {t(`platformAgents.state${s}`)}
                </option>
              ))}
            </Select>
          </div>
          <AgentSchoolsTable
            schools={shown}
            actions={
              canAssign
                ? (s) =>
                    s.mine && s.state !== "ACTIVE" && s.state !== "SUSPENDED" ? (
                      <button
                        type="button"
                        className="text-xs text-violet-300 hover:underline"
                        onClick={() => setPlanFor(s)}
                      >
                        {t("platformAgents.openPlan")}
                      </button>
                    ) : null
                : undefined
            }
          />
        </div>
      )}
      {tab === "commissions" && <AgentCommissionsTable rows={data.commissions} />}
      {tab === "payouts" && <AgentPayoutsTable rows={data.payouts} />}
      {tab === "plans" && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.plans.map((p) => (
            <div key={p.id} className="rounded-xl border border-white/10 bg-white/5 p-4">
              <p className="font-semibold text-white">{p.name}</p>
              <p className="mt-1 text-sm text-slate-400">
                {p.priceUsd === null ? "—" : usd(p.priceUsd)}
                {p.maxStudents ? ` · ${t("platformAgents.upToStudents", { n: p.maxStudents })}` : ""}
              </p>
              <p className="mt-3 text-sm text-slate-300">
                {t("platformAgents.youEarn")}{" "}
                <span className="font-semibold text-emerald-300">{usd(p.commissionUsd)}</span>
              </p>
            </div>
          ))}
        </div>
      )}

      <SchoolFormDialog
        open={adding}
        maxTrialDays={AGENT_TRIAL_DAYS}
        onClose={() => setAdding(false)}
        onSubmit={async (values) => {
          try {
            const res = await createAgentSchool(values);
            toast(t("platformAgents.schoolRegistered", { school: res.school.name }), "success");
            await load();
          } catch (e) {
            toast(e instanceof Error ? e.message : t("platformAgents.failed"), "error");
            throw e;
          }
        }}
      />
      {planFor && (
        <PlanDialog
          school={planFor}
          plans={data.plans}
          onClose={() => setPlanFor(null)}
          onDone={() => {
            setPlanFor(null);
            void load();
          }}
        />
      )}
      {passwordOpen && (
        <PasswordDialog
          onClose={() => setPasswordOpen(false)}
          onDone={async () => {
            await logout();
            router.replace("/platform/login");
          }}
        />
      )}
    </div>
  );
}

function PlanDialog({
  school,
  plans,
  onClose,
  onDone,
}: {
  school: AgentSchool;
  plans: AgentOverview["plans"];
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await assignAgentPlan(school.id, planId);
      toast(t("platformAgents.saved"), "success");
      onDone();
    } catch (err) {
      toast(err instanceof Error ? err.message : t("platformAgents.failed"), "error");
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t("platformAgents.openPlan")} — ${school.name}`}
      description={t("platformAgents.openPlanHint")}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("platformAgents.cancel")}
          </Button>
          <Button type="submit" form="agent-plan" disabled={busy || !planId}>
            {t(busy ? "platformAgents.saving" : "platformAgents.save")}
          </Button>
        </>
      }
    >
      <form id="agent-plan" onSubmit={submit}>
        <Label htmlFor="agent-plan-id">{t("platformAgents.plan")}</Label>
        <Select id="agent-plan-id" value={planId} onChange={(e) => setPlanId(e.target.value)}>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} — {t("platformAgents.daysCount", { n: p.durationDays })}
            </option>
          ))}
        </Select>
      </form>
    </Dialog>
  );
}

function PasswordDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next.length < 8) return toast(t("platformAgents.needPassword"), "error");
    setBusy(true);
    try {
      await changeAgentPassword(current, next);
      toast(t("platformAgents.passwordChanged"), "success");
      await onDone();
    } catch (err) {
      toast(err instanceof Error ? err.message : t("platformAgents.failed"), "error");
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("platformAgents.changePassword")}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("platformAgents.cancel")}
          </Button>
          <Button type="submit" form="agent-password-form" disabled={busy || !current || !next}>
            {t(busy ? "platformAgents.saving" : "platformAgents.save")}
          </Button>
        </>
      }
    >
      <form id="agent-password-form" onSubmit={submit} className="space-y-4">
        <div>
          <Label htmlFor="pw-current">{t("platformAgents.currentPassword")}</Label>
          <PasswordInput id="pw-current" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="pw-next">{t("platformAgents.newPassword")}</Label>
          <PasswordInput id="pw-next" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">{t("platformAgents.passwordHint")}</p>
        </div>
      </form>
    </Dialog>
  );
}
