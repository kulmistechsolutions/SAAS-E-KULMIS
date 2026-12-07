"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MessageSquarePlus, Pause, Play, RefreshCw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  fetchPlatformPrompts,
  setPlatformPromptStatus,
  type PlatformPromptRow,
  type PromptStatus,
} from "@/lib/platform/api";
import { PromptForm } from "./prompt-form";

const STATUS_CLS: Record<PromptStatus, string> = {
  ACTIVE: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  PAUSED: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  ENDED: "border-white/10 bg-white/5 text-slate-400",
};

export default function PlatformPromptsPage() {
  const [rows, setRows] = useState<PlatformPromptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PlatformPromptRow | "new" | null>(null);

  async function load() {
    setLoading(true);
    try {
      setRows(await fetchPlatformPrompts());
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function changeStatus(id: string, status: PromptStatus) {
    try {
      await setPlatformPromptStatus(id, status);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "error");
    }
  }

  const totals = useMemo(
    () => ({
      active: rows.filter((r) => r.status === "ACTIVE").length,
      responses: rows.reduce((a, r) => a + r.stats.responses, 0),
      views: rows.reduce((a, r) => a + r.stats.totalViews, 0),
    }),
    [rows],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Messages &amp; feedback</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Tell school administrators about a price change or an update, or ask them a
            question and collect their answers. Choose the pages it appears on and how many
            times each person sees it.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="border-white/10 bg-white/5 text-slate-200 hover:bg-white/10" onClick={() => void load()}>
            <RefreshCw className={cn("me-2 h-4 w-4", loading && "animate-spin")} />
            Refresh
          </Button>
          <Button className="bg-violet-600 hover:bg-violet-500" onClick={() => setEditing("new")}>
            <MessageSquarePlus className="me-2 h-4 w-4" />
            New message
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Figure label="Running now" value={totals.active} />
        <Figure label="Times seen, all messages" value={totals.views} />
        <Figure label="Answers received" value={totals.responses} />
      </div>

      {editing && (
        <PromptForm
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}

      <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-start text-slate-400">
              <th className="px-4 py-3 text-start">Message</th>
              <th className="px-4 py-3 text-start">Status</th>
              <th className="px-4 py-3 text-end">Schools aimed at</th>
              <th className="px-4 py-3 text-end">Schools that saw it</th>
              <th className="px-4 py-3 text-end">People / views</th>
              <th className="px-4 py-3 text-end">Answered</th>
              <th className="px-4 py-3 text-end">Not yet answered</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                  No messages yet. Use “New message” to write the first one.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-white/5 align-top hover:bg-white/[0.03]">
                <td className="px-4 py-3">
                  <Link href={`/platform/prompts/${r.id}`} className="font-medium text-white hover:text-violet-300">
                    {r.title}
                  </Link>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {r.kind === "QUESTION" ? "Question" : "Announcement"} · {r.display === "MODAL" ? "Pop-up" : "Banner"} ·{" "}
                    {r.pages.length ? r.pages.join(", ") : "every page"} ·{" "}
                    {r.maxViews ? `up to ${r.maxViews}× per person` : "until closed"}
                  </p>
                </td>
                <td className="px-4 py-3">
                  <span className={cn("rounded-full border px-2 py-0.5 text-xs", STATUS_CLS[r.status])}>{r.status}</span>
                </td>
                <td className="px-4 py-3 text-end tabular-nums text-slate-300">{r.stats.targetedSchools}</td>
                <td className="px-4 py-3 text-end tabular-nums text-slate-300">{r.stats.seenSchools}</td>
                <td className="px-4 py-3 text-end tabular-nums text-slate-300">
                  {r.stats.seenPeople} / {r.stats.totalViews}
                </td>
                <td className="px-4 py-3 text-end tabular-nums text-emerald-300">
                  {r.kind === "QUESTION" ? `${r.stats.answeredSchools} schools` : "—"}
                </td>
                <td className="px-4 py-3 text-end tabular-nums text-amber-300">
                  {r.kind === "QUESTION" ? `${r.stats.pendingSchools} schools` : "—"}
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-3 text-xs">
                    <button type="button" className="text-slate-300 hover:text-white hover:underline" onClick={() => setEditing(r)}>
                      Edit
                    </button>
                    {r.status === "ACTIVE" && (
                      <button type="button" className="inline-flex items-center gap-1 text-amber-300 hover:underline" onClick={() => void changeStatus(r.id, "PAUSED")}>
                        <Pause className="h-3 w-3" /> Pause
                      </button>
                    )}
                    {r.status !== "ACTIVE" && (
                      <button type="button" className="inline-flex items-center gap-1 text-emerald-300 hover:underline" onClick={() => void changeStatus(r.id, "ACTIVE")}>
                        <Play className="h-3 w-3" /> Run
                      </button>
                    )}
                    {r.status !== "ENDED" && (
                      <button type="button" className="inline-flex items-center gap-1 text-slate-400 hover:underline" onClick={() => void changeStatus(r.id, "ENDED")}>
                        <Square className="h-3 w-3" /> End
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-white">{value.toLocaleString()}</p>
    </div>
  );
}
