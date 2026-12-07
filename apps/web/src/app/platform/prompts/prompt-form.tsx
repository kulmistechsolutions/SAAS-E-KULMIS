"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  createPlatformPrompt,
  fetchPlatformSchools,
  updatePlatformPrompt,
  type PlatformPromptInput,
  type PlatformPromptRow,
} from "@/lib/platform/api";
import type { PlatformSchool } from "@/lib/platform/types";

const PAGES: { value: string; label: string }[] = [
  { value: "/dashboard", label: "Dashboard" },
  { value: "/finance", label: "Fees" },
  { value: "/students", label: "Students" },
  { value: "/teachers", label: "Teachers" },
  { value: "/attendance", label: "Attendance" },
  { value: "/examinations", label: "Examinations" },
  { value: "/salary", label: "Salary" },
  { value: "/expenses", label: "Expenses" },
  { value: "/reports", label: "Reports" },
  { value: "/sms", label: "SMS" },
  { value: "/settings", label: "Settings" },
];

const ROLES: { value: string; label: string }[] = [
  { value: "ADMINISTRATOR", label: "Administrators (and school owner)" },
  { value: "FINANCE_OFFICER", label: "Finance officers" },
  { value: "ACADEMIC_MANAGER", label: "Academic managers" },
  { value: "EXAM_MANAGER", label: "Exam managers" },
  { value: "ATTENDANCE_OFFICER", label: "Attendance officers" },
  { value: "RECEPTION_OFFICER", label: "Reception" },
  { value: "LIBRARIAN", label: "Librarians" },
];

const FIELD =
  "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none";

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const EMPTY: PlatformPromptInput = {
  kind: "ANNOUNCEMENT",
  tone: "INFO",
  display: "MODAL",
  title: "",
  body: "",
  choices: [],
  allowText: true,
  ctaLabel: null,
  ctaUrl: null,
  pages: [],
  roles: ["ADMINISTRATOR"],
  schoolIds: [],
  maxViews: 3,
  dismissible: true,
  status: "ACTIVE",
  endsAt: null,
};

export function PromptForm({
  initial,
  onClose,
  onSaved,
}: {
  initial: PlatformPromptRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState<PlatformPromptInput>(() =>
    initial
      ? {
          kind: initial.kind,
          tone: initial.tone,
          display: initial.display,
          title: initial.title,
          body: initial.body,
          choices: initial.choices,
          allowText: initial.allowText,
          ctaLabel: initial.ctaLabel,
          ctaUrl: initial.ctaUrl,
          pages: initial.pages,
          roles: initial.roles.filter((r) => r !== "SUPER_ADMINISTRATOR"),
          schoolIds: initial.schoolIds,
          maxViews: initial.maxViews,
          dismissible: initial.dismissible,
          status: initial.status,
          startsAt: initial.startsAt,
          endsAt: initial.endsAt,
        }
      : EMPTY,
  );
  const [choicesText, setChoicesText] = useState((initial?.choices ?? []).join("\n"));
  const [schools, setSchools] = useState<PlatformSchool[]>([]);
  const [schoolSearch, setSchoolSearch] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchPlatformSchools()
      .then((s) => setSchools(s.filter((x) => x.status === "ACTIVE")))
      .catch(() => undefined);
  }, []);

  const set = <K extends keyof PlatformPromptInput>(k: K, v: PlatformPromptInput[K]) =>
    setF((p) => ({ ...p, [k]: v }));
  const toggle = (k: "pages" | "roles" | "schoolIds", v: string) =>
    setF((p) => ({ ...p, [k]: p[k].includes(v) ? p[k].filter((x) => x !== v) : [...p[k], v] }));

  const shownSchools = useMemo(() => {
    const q = schoolSearch.trim().toLowerCase();
    return q
      ? schools.filter((s) => s.name.toLowerCase().includes(q) || s.subdomain.toLowerCase().includes(q))
      : schools;
  }, [schools, schoolSearch]);

  async function save() {
    const choices =
      f.kind === "QUESTION"
        ? choicesText
            .split("\n")
            .map((c) => c.trim())
            .filter(Boolean)
        : [];
    if (!f.title.trim() || !f.body.trim()) {
      toast("Write a title and the message first.", "error");
      return;
    }
    if (!f.roles.length) {
      toast("Choose at least one kind of staff.", "error");
      return;
    }
    if (f.kind === "QUESTION" && !choices.length && !f.allowText) {
      toast("A question needs answer buttons or a text box.", "error");
      return;
    }
    const body: PlatformPromptInput = {
      ...f,
      choices,
      ctaLabel: f.ctaLabel?.trim() || null,
      ctaUrl: f.ctaUrl?.trim() || null,
      startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : undefined,
      endsAt: f.endsAt ? new Date(f.endsAt).toISOString() : null,
    };
    setSaving(true);
    try {
      if (initial) await updatePlatformPrompt(initial.id, body);
      else await createPlatformPrompt(body);
      toast(initial ? "Message updated" : "Message sent to schools", "success");
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Save failed", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-white/10 bg-slate-900/80 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">{initial ? "Edit message" : "New message"}</h2>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-white/10" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* What it says */}
        <div className="space-y-4">
          <Row label="Type">
            <Segmented
              value={f.kind}
              onChange={(v) => set("kind", v as PlatformPromptInput["kind"])}
              options={[
                { value: "ANNOUNCEMENT", label: "Announcement" },
                { value: "QUESTION", label: "Question / feedback" },
              ]}
            />
          </Row>
          <Row label="Purpose (sets the colour)">
            <Segmented
              value={f.tone}
              onChange={(v) => set("tone", v as PlatformPromptInput["tone"])}
              options={[
                { value: "INFO", label: "Information" },
                { value: "OFFER", label: "Price / offer" },
                { value: "UPDATE", label: "Update" },
                { value: "WARNING", label: "Important" },
              ]}
            />
          </Row>
          <Row label="Title">
            <input className={FIELD} value={f.title} maxLength={160} onChange={(e) => set("title", e.target.value)} placeholder="e.g. New prices from January" />
          </Row>
          <Row label="Message">
            <textarea className={cn(FIELD, "min-h-32")} value={f.body} maxLength={4000} onChange={(e) => set("body", e.target.value)} placeholder="What you want school administrators to read" />
          </Row>
          {f.kind === "QUESTION" && (
            <>
              <Row label="Answer buttons (one per line, optional)">
                <textarea className={cn(FIELD, "min-h-20")} value={choicesText} onChange={(e) => setChoicesText(e.target.value)} placeholder={"Yes\nNo\nNot sure"} />
              </Row>
              <Check checked={f.allowText} onChange={(v) => set("allowText", v)} label="Also give them a text box to write in" />
            </>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Row label="Link text (optional)">
              <input className={FIELD} value={f.ctaLabel ?? ""} maxLength={60} onChange={(e) => set("ctaLabel", e.target.value)} placeholder="See the new plans" />
            </Row>
            <Row label="Link (/page or https://…)">
              <input className={FIELD} value={f.ctaUrl ?? ""} maxLength={500} onChange={(e) => set("ctaUrl", e.target.value)} placeholder="/settings/subscription" />
            </Row>
          </div>
        </div>

        {/* Where, who, how often */}
        <div className="space-y-4">
          <Row label="How it appears">
            <Segmented
              value={f.display}
              onChange={(v) => set("display", v as PlatformPromptInput["display"])}
              options={[
                { value: "MODAL", label: "Pop-up window" },
                { value: "BANNER", label: "Banner above the page" },
              ]}
            />
          </Row>
          <Row label="Pages it appears on">
            <div className="flex flex-wrap gap-1.5">
              <Chip on={f.pages.length === 0} onClick={() => set("pages", [])}>
                Any page — right after sign-in
              </Chip>
              {PAGES.map((p) => (
                <Chip key={p.value} on={f.pages.includes(p.value)} onClick={() => toggle("pages", p.value)}>
                  {p.label}
                </Chip>
              ))}
            </div>
          </Row>
          <Row label="Who sees it">
            <div className="flex flex-wrap gap-1.5">
              {ROLES.map((r) => (
                <Chip key={r.value} on={f.roles.includes(r.value)} onClick={() => toggle("roles", r.value)}>
                  {r.label}
                </Chip>
              ))}
            </div>
          </Row>
          <div className="grid gap-3 sm:grid-cols-2">
            <Row label="Times each person sees it (0 = until closed)">
              <input type="number" min={0} max={100} className={FIELD} value={f.maxViews} onChange={(e) => set("maxViews", Math.max(0, Math.min(100, Number(e.target.value) || 0)))} />
            </Row>
            <Row label="Status">
              <select className={FIELD} value={f.status} onChange={(e) => set("status", e.target.value as PlatformPromptInput["status"])}>
                <option value="ACTIVE">Running</option>
                <option value="PAUSED">Paused</option>
                <option value="ENDED">Ended</option>
              </select>
            </Row>
            <Row label="Starts">
              <input type="datetime-local" className={FIELD} value={toLocalInput(f.startsAt)} onChange={(e) => set("startsAt", e.target.value || undefined)} />
            </Row>
            <Row label="Ends (optional)">
              <input type="datetime-local" className={FIELD} value={toLocalInput(f.endsAt)} onChange={(e) => set("endsAt", e.target.value || null)} />
            </Row>
          </div>
          <Check
            checked={f.dismissible}
            onChange={(v) => set("dismissible", v)}
            label={f.kind === "QUESTION" ? "They may close it without answering" : "They may close it"}
          />

          <Row label={`Schools (${f.schoolIds.length ? `${f.schoolIds.length} chosen` : `all ${schools.length} active schools`})`}>
            <div className="space-y-2">
              <div className="flex gap-2">
                <input className={FIELD} value={schoolSearch} onChange={(e) => setSchoolSearch(e.target.value)} placeholder="Search schools…" />
                {f.schoolIds.length > 0 && (
                  <button type="button" className="shrink-0 text-xs text-violet-300 hover:underline" onClick={() => set("schoolIds", [])}>
                    All schools
                  </button>
                )}
              </div>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-white/10">
                {shownSchools.map((s) => (
                  <label key={s.id} className="flex cursor-pointer items-center gap-2 border-b border-white/5 px-3 py-1.5 text-sm text-slate-200 last:border-0 hover:bg-white/5">
                    <input type="checkbox" checked={f.schoolIds.includes(s.id)} onChange={() => toggle("schoolIds", s.id)} />
                    <span className="truncate">{s.name}</span>
                    <span className="ms-auto font-mono text-xs text-slate-500">{s.subdomain}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-slate-500">Leave every box empty to reach all schools.</p>
            </div>
          </Row>
        </div>
      </div>

      <div className="mt-5 flex justify-end gap-2 border-t border-white/10 pt-4">
        <Button variant="outline" className="border-white/10 bg-white/5 text-slate-200 hover:bg-white/10" onClick={onClose}>
          Cancel
        </Button>
        <Button className="bg-violet-600 hover:bg-violet-500" onClick={() => void save()} disabled={saving}>
          {saving ? "Saving…" : initial ? "Save changes" : "Send to schools"}
        </Button>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-slate-400">{label}</p>
      {children}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        on ? "border-violet-400 bg-violet-500/20 text-violet-100" : "border-white/10 text-slate-300 hover:bg-white/5",
      )}
    >
      {children}
    </button>
  );
}

function Segmented({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-lg border border-white/10 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            value === o.value ? "bg-violet-600 text-white" : "text-slate-300 hover:bg-white/5",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
