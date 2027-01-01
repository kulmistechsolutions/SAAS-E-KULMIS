"use client";

import { useT } from "@/lib/i18n/provider";
import { shortDate, tenantUrl } from "@/lib/platform/format";
import type {
  AgentCommissionRow,
  AgentPayoutRow,
  AgentSchool,
  AgentSchoolState,
  AgentTotals,
} from "@/lib/platform/agents";
import { cn } from "@/lib/utils";

export const usd = (n: number) => `$${n.toFixed(2)}`;

const STATE_TONE: Record<AgentSchoolState, string> = {
  ACTIVE: "bg-emerald-500/15 text-emerald-300",
  TRIAL: "bg-sky-500/15 text-sky-300",
  EXPIRED: "bg-amber-500/15 text-amber-300",
  SUSPENDED: "bg-rose-500/15 text-rose-300",
};

export function AgentCards({ totals, schools }: { totals: AgentTotals; schools: AgentSchool[] }) {
  const t = useT();
  const active = schools.filter((s) => s.state === "ACTIVE").length;
  const cards = [
    { label: t("platformAgents.balance"), value: usd(totals.balance), hint: t("platformAgents.balanceHint"), strong: true },
    { label: t("platformAgents.thisMonth"), value: usd(totals.thisMonth), hint: t("platformAgents.thisMonthHint") },
    { label: t("platformAgents.paidOut"), value: usd(totals.paidOut), hint: t("platformAgents.paidOutHint") },
    { label: t("platformAgents.schools"), value: String(schools.length), hint: t("platformAgents.activeCount", { n: active }) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((c) => (
        <div
          key={c.label}
          className={cn(
            "rounded-xl border p-4",
            c.strong ? "border-violet-500/40 bg-violet-500/10" : "border-white/10 bg-white/5",
          )}
        >
          <p className="text-xs text-slate-400">{c.label}</p>
          <p className="mt-1 text-2xl font-bold text-white">{c.value}</p>
          <p className="mt-1 text-xs text-slate-500">{c.hint}</p>
        </div>
      ))}
    </div>
  );
}

const head = "border-b border-white/10 text-start text-slate-400";

function Empty({ span, text }: { span: number; text: string }) {
  return (
    <tr>
      <td colSpan={span} className="px-4 py-10 text-center text-slate-500">
        {text}
      </td>
    </tr>
  );
}

export function AgentSchoolsTable({
  schools,
  actions,
}: {
  schools: AgentSchool[];
  actions?: (s: AgentSchool) => React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
      <table className="w-full text-sm">
        <thead>
          <tr className={head}>
            <th className="px-4 py-3 text-start">{t("platformAgents.school")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.status")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.plan")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.endsOn")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.lastPaid")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.students")}</th>
            {actions && <th className="px-4 py-3" />}
          </tr>
        </thead>
        <tbody>
          {schools.map((s) => (
            <tr key={s.id} className="border-b border-white/5">
              <td className="px-4 py-3">
                <p className="font-medium text-white">{s.name}</p>
                <a
                  href={tenantUrl(s.subdomain)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs text-violet-400 hover:underline"
                >
                  {s.subdomain}
                </a>
              </td>
              <td className="px-4 py-3">
                <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", STATE_TONE[s.state])}>
                  {t(`platformAgents.state${s.state}`)}
                </span>
              </td>
              <td className="px-4 py-3 text-slate-300">{s.planName ?? "—"}</td>
              <td className="px-4 py-3 text-slate-300">{s.endsAt ? shortDate(s.endsAt) : "—"}</td>
              <td className="px-4 py-3 text-slate-300">{s.lastPaidAt ? shortDate(s.lastPaidAt) : "—"}</td>
              <td className="px-4 py-3 text-slate-300">{s.students}</td>
              {actions && <td className="px-4 py-3">{actions(s)}</td>}
            </tr>
          ))}
          {schools.length === 0 && <Empty span={actions ? 7 : 6} text={t("platformAgents.noSchools")} />}
        </tbody>
      </table>
    </div>
  );
}

export function AgentCommissionsTable({
  rows,
  onRemove,
}: {
  rows: AgentCommissionRow[];
  onRemove?: (row: AgentCommissionRow) => void;
}) {
  const t = useT();
  return (
    <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
      <table className="w-full text-sm">
        <thead>
          <tr className={head}>
            <th className="px-4 py-3 text-start">{t("platformAgents.date")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.school")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.plan")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.schoolPaid")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.commission")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.status")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="border-b border-white/5">
              <td className="px-4 py-3 text-slate-300">{shortDate(c.paidAt)}</td>
              <td className="px-4 py-3">
                <p className="font-medium text-white">{c.schoolName}</p>
                {c.byHand && (
                  <p className="text-xs text-slate-500">
                    {t("platformAgents.cash")}
                    {c.note ? ` · ${c.note}` : ""}
                  </p>
                )}
              </td>
              <td className="px-4 py-3 text-slate-300">
                {c.planName} · {t("platformAgents.monthsCount", { n: c.months })}
              </td>
              <td className="px-4 py-3 text-slate-300">{usd(c.paidUsd)}</td>
              <td className="px-4 py-3 font-semibold text-emerald-300">{usd(c.amountUsd)}</td>
              <td className="px-4 py-3">
                <span className={c.settled ? "text-slate-500" : "text-amber-300"}>
                  {t(c.settled ? "platformAgents.settled" : "platformAgents.waiting")}
                </span>
                {onRemove && c.byHand && !c.settled && (
                  <button
                    type="button"
                    onClick={() => onRemove(c)}
                    className="ms-3 text-xs text-rose-300 hover:underline"
                  >
                    {t("platformAgents.remove")}
                  </button>
                )}
              </td>
            </tr>
          ))}
          {rows.length === 0 && <Empty span={6} text={t("platformAgents.noCommissions")} />}
        </tbody>
      </table>
    </div>
  );
}

export function AgentPayoutsTable({ rows }: { rows: AgentPayoutRow[] }) {
  const t = useT();
  return (
    <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
      <table className="w-full text-sm">
        <thead>
          <tr className={head}>
            <th className="px-4 py-3 text-start">{t("platformAgents.date")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.amount")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.paymentsCovered")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.method")}</th>
            <th className="px-4 py-3 text-start">{t("platformAgents.note")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className="border-b border-white/5">
              <td className="px-4 py-3 text-slate-300">{shortDate(p.createdAt)}</td>
              <td className="px-4 py-3 font-semibold text-white">{usd(p.amountUsd)}</td>
              <td className="px-4 py-3 text-slate-300">{p.payments}</td>
              <td className="px-4 py-3 text-slate-300">{p.method ?? "—"}</td>
              <td className="px-4 py-3 text-slate-300">{p.note ?? "—"}</td>
            </tr>
          ))}
          {rows.length === 0 && <Empty span={5} text={t("platformAgents.noPayouts")} />}
        </tbody>
      </table>
    </div>
  );
}
