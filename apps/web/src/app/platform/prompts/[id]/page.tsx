"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { fetchPlatformPrompt, type PlatformPromptDetail } from "@/lib/platform/api";

type Filter = "ALL" | "ANSWERED" | "SEEN" | "NOT_SEEN";

const STATE: Record<Exclude<Filter, "ALL">, { label: string; cls: string }> = {
  ANSWERED: { label: "Answered", cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" },
  SEEN: { label: "Seen, no answer", cls: "border-amber-500/30 bg-amber-500/10 text-amber-300" },
  NOT_SEEN: { label: "Not seen yet", cls: "border-white/10 bg-white/5 text-slate-400" },
};

function when(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function PlatformPromptDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<PlatformPromptDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("ALL");

  async function load() {
    setLoading(true);
    try {
      setData(await fetchPlatformPrompt(id));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const counts = useMemo(() => {
    const s = data?.schools ?? [];
    return {
      ALL: s.length,
      ANSWERED: s.filter((x) => x.state === "ANSWERED").length,
      SEEN: s.filter((x) => x.state === "SEEN").length,
      NOT_SEEN: s.filter((x) => x.state === "NOT_SEEN").length,
    };
  }, [data]);

  if (!data) {
    return <div className="py-20 text-center text-slate-400">{loading ? "Loading…" : "Message not found."}</div>;
  }

  const { prompt, schools, responses, choiceCounts } = data;
  const isQuestion = prompt.kind === "QUESTION";
  const shown = filter === "ALL" ? schools : schools.filter((s) => s.state === filter);
  const totalChoices = Object.values(choiceCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href="/platform/prompts" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white">
            <ArrowLeft className="h-3.5 w-3.5" /> All messages
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-white">{prompt.title}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {isQuestion ? "Question" : "Announcement"} · {prompt.status} · created {when(prompt.createdAt)}
            {prompt.createdBy ? ` by ${prompt.createdBy}` : ""}
          </p>
          <p className="mt-3 max-w-3xl whitespace-pre-line text-sm text-slate-300">{prompt.body}</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-200 hover:bg-white/10"
        >
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} /> Refresh
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="Schools aimed at" value={counts.ALL} />
        <Figure label="Schools that saw it" value={counts.ANSWERED + counts.SEEN} />
        {isQuestion ? (
          <>
            <Figure label="Schools that answered" value={counts.ANSWERED} tone="text-emerald-300" />
            <Figure label="Schools still to answer" value={counts.ALL - counts.ANSWERED} tone="text-amber-300" />
          </>
        ) : (
          <>
            <Figure label="People who saw it" value={schools.reduce((a, s) => a + s.seenPeople, 0)} />
            <Figure label="Schools not reached yet" value={counts.NOT_SEEN} tone="text-amber-300" />
          </>
        )}
      </div>

      {isQuestion && totalChoices > 0 && (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="mb-3 text-sm font-medium text-white">Answers by choice</p>
          <div className="space-y-2">
            {prompt.choices.map((c) => {
              const n = choiceCounts[c] ?? 0;
              const pct = totalChoices ? Math.round((n / totalChoices) * 100) : 0;
              return (
                <div key={c} className="grid grid-cols-[10rem_1fr_4rem] items-center gap-3 text-sm">
                  <span className="truncate text-slate-200">{c}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-violet-500" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-end tabular-nums text-slate-300">{n} · {pct}%</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isQuestion && (
        <div className="rounded-xl border border-white/10 bg-white/5">
          <p className="border-b border-white/10 px-4 py-3 text-sm font-medium text-white">Answers ({responses.length})</p>
          {responses.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-400">No answers yet.</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {responses.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm text-white">
                      <span className="font-medium">{r.schoolName}</span>
                      <span className="text-slate-400"> · {r.username ?? "—"}</span>
                    </p>
                    <span className="text-xs text-slate-500">{when(r.updatedAt)}</span>
                  </div>
                  {r.choice && (
                    <span className="mt-1 inline-block rounded-full border border-violet-400/40 bg-violet-500/10 px-2 py-0.5 text-xs text-violet-200">
                      {r.choice}
                    </span>
                  )}
                  {r.text && <p className="mt-1 whitespace-pre-line text-sm text-slate-300">{r.text}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="rounded-xl border border-white/10 bg-white/5">
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-3">
          <p className="me-auto text-sm font-medium text-white">School by school</p>
          {(["ALL", "ANSWERED", "SEEN", "NOT_SEEN"] as Filter[])
            .filter((f) => isQuestion || f !== "ANSWERED")
            .map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs",
                  filter === f ? "border-violet-400 bg-violet-500/20 text-violet-100" : "border-white/10 text-slate-300 hover:bg-white/5",
                )}
              >
                {f === "ALL" ? "All" : STATE[f].label} ({counts[f]})
              </button>
            ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/10 text-slate-400">
                <th className="px-4 py-2 text-start">School</th>
                <th className="px-4 py-2 text-start">State</th>
                <th className="px-4 py-2 text-end">People who saw it</th>
                <th className="px-4 py-2 text-end">Times shown</th>
                <th className="px-4 py-2 text-end">Closed it</th>
                <th className="px-4 py-2 text-start">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.schoolId} className="border-b border-white/5">
                  <td className="px-4 py-2">
                    <span className="text-white">{s.name}</span>
                    <span className="ms-2 font-mono text-xs text-slate-500">{s.subdomain}</span>
                  </td>
                  <td className="px-4 py-2">
                    {(() => {
                      const st = !isQuestion && s.state === "ANSWERED" ? STATE.SEEN : STATE[s.state];
                      return <span className={cn("rounded-full border px-2 py-0.5 text-xs", st.cls)}>{!isQuestion && s.state !== "NOT_SEEN" ? "Seen" : st.label}</span>;
                    })()}
                  </td>
                  <td className="px-4 py-2 text-end tabular-nums text-slate-300">{s.seenPeople}</td>
                  <td className="px-4 py-2 text-end tabular-nums text-slate-300">{s.totalViews}</td>
                  <td className="px-4 py-2 text-end tabular-nums text-slate-300">{s.closed}</td>
                  <td className="px-4 py-2 text-slate-400">{when(s.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <p className="text-xs text-slate-400">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums text-white", tone)}>{value.toLocaleString()}</p>
    </div>
  );
}
