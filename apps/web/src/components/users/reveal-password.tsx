"use client";

import { useState } from "react";
import { Copy, Eye, EyeOff, KeyRound } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";

type Reveal =
  | { known: true; password: string; isDefault: boolean }
  | { known: false; isDefault: false; adminOnly?: boolean };

/**
 * "Show password" for an admin looking at a student, teacher, parent or user.
 *
 * A password the school issued (the student ID, the shared 12345) is shown to
 * whoever may open this. One the person chose is shown to the Super
 * Administrator only; the server decides, and notes every look in the audit
 * log. One chosen before the system kept a copy cannot be shown to anybody.
 */
export function RevealPassword({
  path,
  className,
}: {
  /** e.g. `/students/<id>/portal-password` */
  path: string;
  className?: string;
}) {
  const t = useT();
  const [state, setState] = useState<Reveal | null>(null);
  const [visible, setVisible] = useState(true);
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    try {
      setState(await api<Reveal>(path));
      setVisible(true);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("auth.couldNotCheckPassword"), "error");
    } finally {
      setLoading(false);
    }
  }

  if (!state) {
    return (
      <Button type="button" variant="outline" onClick={load} disabled={loading} className={`h-8 px-3 text-xs ${className ?? ""}`}>
        <Eye className="me-1.5 h-4 w-4" />
        {loading ? t("auth.checkingPassword") : t("auth.showPassword")}
      </Button>
    );
  }

  if (!state.known) {
    return (
      <div className={`flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300 ${className ?? ""}`}>
        <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {state.adminOnly ? t("auth.onlySuperAdminSees") : t("auth.passwordNotKept")}
        </span>
      </div>
    );
  }

  return (
    <div className={`inline-flex flex-wrap items-center gap-1 rounded-lg border bg-secondary/50 px-2.5 py-1.5 ${className ?? ""}`}>
      <span className="text-xs text-muted-foreground">{t("auth.passwordColon")}</span>
      <code className="font-mono text-sm font-semibold tracking-wide">
        {visible ? state.password : "••••••"}
      </code>
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        title={visible ? t("auth.hidePassword") : t("auth.showPassword")}
        aria-label={visible ? t("auth.hidePassword") : t("auth.showPassword")}
        className="rounded p-1 text-muted-foreground hover:text-foreground"
      >
        {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        title={t("auth.copyPassword")}
        aria-label={t("auth.copyPassword")}
        onClick={() => {
          void navigator.clipboard?.writeText(state.password).then(
            () => toast(t("auth.passwordCopied"), "success"),
            () => undefined,
          );
        }}
        className="rounded p-1 text-muted-foreground hover:text-foreground"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
      {!state.isDefault && (
        <span className="text-xs text-muted-foreground">· {t("auth.chosenByOwner")}</span>
      )}
    </div>
  );
}
