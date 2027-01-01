"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, UserPlus } from "lucide-react";
import { AgentFormDialog } from "@/components/platform/agent-form-dialog";
import { usd } from "@/components/platform/agent-statement";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n/provider";
import { fetchAgents, type AgentRow } from "@/lib/platform/agents";
import { toast } from "@/lib/toast";

export default function PlatformAgentsPage() {
  const t = useT();
  const router = useRouter();
  const [rows, setRows] = useState<AgentRow[] | null>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await fetchAgents());
    } catch (e) {
      setRows([]);
      toast(e instanceof Error ? e.message : t("platformAgents.failed"), "error");
    }
  }, [t]);
  useEffect(() => void load(), [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) => !q || r.name.toLowerCase().includes(q) || r.username.toLowerCase().includes(q),
    );
  }, [rows, search]);
  const owed = (rows ?? []).reduce((s, r) => s + r.balance, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t("platformAgents.title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">{t("platformAgents.subtitle")}</p>
        </div>
        <Button className="bg-violet-600 hover:bg-violet-500" onClick={() => setAdding(true)}>
          <UserPlus className="me-2 h-4 w-4" />
          {t("platformAgents.newUser")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-md">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <Input
            className="border-white/10 bg-white/5 ps-9 text-white"
            placeholder={t("platformAgents.searchUsers")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <p className="text-sm text-slate-400">
          {t("platformAgents.totalOwed")} <span className="font-semibold text-white">{usd(owed)}</span>
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-slate-400">
              <th className="px-4 py-3 text-start">{t("platformAgents.name")}</th>
              <th className="px-4 py-3 text-start">{t("platformAgents.status")}</th>
              <th className="px-4 py-3 text-start">{t("platformAgents.schools")}</th>
              <th className="px-4 py-3 text-start">{t("platformAgents.activeSchools")}</th>
              <th className="px-4 py-3 text-start">{t("platformAgents.thisMonth")}</th>
              <th className="px-4 py-3 text-start">{t("platformAgents.paidOut")}</th>
              <th className="px-4 py-3 text-start">{t("platformAgents.balance")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-b border-white/5 hover:bg-white/5">
                <td className="px-4 py-3">
                  <Link href={`/platform/agents/${r.id}`} className="font-medium text-white hover:text-violet-300">
                    {r.name}
                  </Link>
                  <p className="font-mono text-xs text-slate-500">{r.username}</p>
                </td>
                <td className="px-4 py-3">
                  <span className={r.isActive ? "text-emerald-300" : "text-rose-300"}>
                    {t(r.isActive ? "platformAgents.open" : "platformAgents.closed")}
                  </span>
                </td>
                <td className="px-4 py-3 text-slate-300">{r.schools}</td>
                <td className="px-4 py-3 text-slate-300">{r.activeSchools}</td>
                <td className="px-4 py-3 text-slate-300">{usd(r.thisMonth)}</td>
                <td className="px-4 py-3 text-slate-300">{usd(r.paidOut)}</td>
                <td className="px-4 py-3 font-semibold text-white">{usd(r.balance)}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-slate-500">
                  {t(rows === null ? "platformAgents.loading" : "platformAgents.noUsers")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {adding && (
        <AgentFormDialog
          detail={null}
          onClose={() => setAdding(false)}
          onSaved={(id) => router.push(`/platform/agents/${id}`)}
        />
      )}
    </div>
  );
}
