"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Info, Megaphone, Tag, TriangleAlert, X } from "lucide-react";
import { useT } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  answerPrompt,
  dismissPrompt,
  fetchActivePrompts,
  markPromptSeen,
  promptOnPage,
  type SchoolPrompt,
} from "@/lib/platform-prompts";

const TONE: Record<SchoolPrompt["tone"], { icon: typeof Info; strip: string; chip: string }> = {
  INFO: { icon: Info, strip: "border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40", chip: "text-sky-700 dark:text-sky-300" },
  OFFER: { icon: Tag, strip: "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40", chip: "text-emerald-700 dark:text-emerald-300" },
  UPDATE: { icon: Megaphone, strip: "border-indigo-200 bg-indigo-50 dark:border-indigo-900 dark:bg-indigo-950/40", chip: "text-indigo-700 dark:text-indigo-300" },
  WARNING: { icon: TriangleAlert, strip: "border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40", chip: "text-amber-700 dark:text-amber-300" },
};

/** How often the waiting list is asked for again, at most. */
const REFRESH_MS = 10 * 60 * 1000;
const SEEN_KEY = "ekulmis_prompts_seen";

/** One showing per prompt per browser tab, however often the page re-renders. */
function seenThisVisit(id: string): boolean {
  try {
    const list = JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? "[]") as string[];
    if (list.includes(id)) return true;
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...list, id]));
  } catch {
    /* storage unavailable: count it anyway */
  }
  return false;
}

/**
 * Puts the platform owner's messages in front of school staff on the pages
 * they were aimed at. One at a time; a pop-up waits for the person to close
 * or answer it, a banner sits above the page. Asking costs one small request
 * per ten minutes, so it never slows a page down.
 */
export function PlatformPromptHost() {
  const pathname = usePathname() ?? "";
  const [prompts, setPrompts] = useState<SchoolPrompt[]>([]);
  const [gone, setGone] = useState<string[]>([]);
  const loadedAt = useRef(0);

  const load = useCallback(async () => {
    loadedAt.current = Date.now();
    try {
      setPrompts(await fetchActivePrompts());
    } catch {
      /* a message is never worth an error on the page */
    }
  }, []);

  useEffect(() => {
    if (Date.now() - loadedAt.current > REFRESH_MS) void load();
  }, [pathname, load]);

  const here = useMemo(
    () => prompts.filter((p) => !gone.includes(p.id) && promptOnPage(p, pathname)),
    [prompts, gone, pathname],
  );
  const modal = here.find((p) => p.display === "MODAL");
  const banner = here.find((p) => p.display === "BANNER");

  useEffect(() => {
    for (const p of [modal, banner]) {
      if (p && !seenThisVisit(p.id)) void markPromptSeen(p.id).catch(() => undefined);
    }
  }, [modal, banner]);

  const done = (id: string) => setGone((g) => [...g, id]);

  return (
    <>
      {banner && <PromptBanner prompt={banner} onDone={() => done(banner.id)} />}
      {modal && <PromptModal prompt={modal} onDone={() => done(modal.id)} />}
    </>
  );
}

function usePromptActions(prompt: SchoolPrompt, onDone: () => void) {
  const t = useT();
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function close() {
    onDone();
    if (prompt.dismissible) await dismissPrompt(prompt.id).catch(() => undefined);
  }

  async function send() {
    if (!choice && !text.trim()) {
      toast(t("platformPrompt.pickOrWrite"), "error");
      return;
    }
    setBusy(true);
    try {
      await answerPrompt(prompt.id, {
        ...(choice ? { choice } : {}),
        ...(text.trim() ? { text: text.trim() } : {}),
      });
      toast(t("platformPrompt.thanks"), "success");
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return { t, choice, setChoice, text, setText, busy, close, send };
}

function PromptAnswer({ prompt, a }: { prompt: SchoolPrompt; a: ReturnType<typeof usePromptActions> }) {
  if (prompt.kind !== "QUESTION") return null;
  return (
    <div className="space-y-3">
      {prompt.choices.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {prompt.choices.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => a.setChoice(a.choice === c ? null : c)}
              className={cn(
                "rounded-lg border px-3 py-1.5 text-sm transition-colors",
                a.choice === c ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
              )}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {prompt.allowText && (
        <Textarea
          value={a.text}
          onChange={(e) => a.setText(e.target.value)}
          placeholder={a.t("platformPrompt.answerPlaceholder")}
          aria-label={a.t("platformPrompt.yourAnswer")}
          rows={3}
          maxLength={4000}
        />
      )}
    </div>
  );
}

function Cta({ prompt }: { prompt: SchoolPrompt }) {
  if (!prompt.ctaUrl || !prompt.ctaLabel) return null;
  const external = /^https:\/\//i.test(prompt.ctaUrl);
  return (
    <a
      href={prompt.ctaUrl}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className="text-sm font-medium text-primary underline-offset-2 hover:underline"
    >
      {prompt.ctaLabel}
    </a>
  );
}

function PromptModal({ prompt, onDone }: { prompt: SchoolPrompt; onDone: () => void }) {
  const a = usePromptActions(prompt, onDone);
  const tone = TONE[prompt.tone] ?? TONE.INFO;
  const Icon = tone.icon;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby={`prompt-${prompt.id}`}>
      <div className="absolute inset-0 bg-black/40" aria-hidden onClick={prompt.dismissible ? () => void a.close() : undefined} />
      <div className="relative w-full max-w-lg rounded-xl border bg-card shadow-xl">
        <div className="flex items-start gap-3 border-b p-5">
          <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border", tone.strip, tone.chip)}>
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-muted-foreground">{a.t("platformPrompt.fromPlatform")}</p>
            <h2 id={`prompt-${prompt.id}`} className="mt-0.5 text-lg font-semibold leading-snug">{prompt.title}</h2>
          </div>
          {prompt.dismissible && (
            <button type="button" onClick={() => void a.close()} className="rounded-md p-1 text-muted-foreground hover:bg-muted" aria-label={a.t("platformPrompt.close")}>
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto p-5">
          <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">{prompt.body}</p>
          <Cta prompt={prompt} />
          <PromptAnswer prompt={prompt} a={a} />
        </div>
        <div className="flex justify-end gap-2 border-t p-4">
          {prompt.dismissible && (
            <Button variant="outline" onClick={() => void a.close()}>
              {prompt.kind === "QUESTION" ? a.t("platformPrompt.later") : a.t("platformPrompt.close")}
            </Button>
          )}
          {prompt.kind === "QUESTION" && (
            <Button onClick={() => void a.send()} disabled={a.busy}>
              {a.busy ? a.t("platformPrompt.sending") : a.t("platformPrompt.send")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function PromptBanner({ prompt, onDone }: { prompt: SchoolPrompt; onDone: () => void }) {
  const a = usePromptActions(prompt, onDone);
  const tone = TONE[prompt.tone] ?? TONE.INFO;
  const Icon = tone.icon;
  return (
    <div className={cn("mb-4 rounded-xl border p-4", tone.strip)} role="status">
      <div className="flex items-start gap-3">
        <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", tone.chip)} />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-semibold leading-snug">{prompt.title}</p>
          <p className="whitespace-pre-line text-sm text-foreground/80">{prompt.body}</p>
          <Cta prompt={prompt} />
          <PromptAnswer prompt={prompt} a={a} />
          {prompt.kind === "QUESTION" && (
            <Button className="h-8 px-3 text-xs" onClick={() => void a.send()} disabled={a.busy}>
              {a.busy ? a.t("platformPrompt.sending") : a.t("platformPrompt.send")}
            </Button>
          )}
        </div>
        {prompt.dismissible && (
          <button type="button" onClick={() => void a.close()} className="rounded-md p-1 text-muted-foreground hover:bg-background/60" aria-label={a.t("platformPrompt.close")}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
