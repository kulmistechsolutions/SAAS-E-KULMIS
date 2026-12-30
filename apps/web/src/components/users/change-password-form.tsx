"use client";

import { FormEvent, useState } from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { ApiError } from "@/lib/api";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";

const MIN_LENGTH = 8;

/**
 * The one form parents, students and teachers change their own password with.
 *
 * It says that the school's Super Administrator can see the password, because
 * they can (api/src/auth/chosen-password.ts) and the person choosing it is the
 * one who has to know.
 */
export function ChangePasswordForm({
  onSubmit,
}: {
  onSubmit: (currentPassword: string, newPassword: string) => Promise<void>;
}) {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (next.length < MIN_LENGTH) return setError(t("auth.passwordTooShort"));
    if (next !== confirm) return setError(t("auth.passwordsDoNotMatch"));
    if (next === current) return setError(t("auth.passwordSame"));
    setError(null);
    setSaving(true);
    try {
      await onSubmit(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      toast(t("auth.passwordChanged"), "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(
        err instanceof ApiError && err.status === 429
          ? t("auth.tooManyAttempts")
          : /current password is incorrect/i.test(message)
            ? t("auth.currentPasswordWrong")
            : // The server names the school's own rule the password breaks.
              message || t("auth.passwordNotChanged"),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid max-w-md gap-4">
      <div>
        <Label htmlFor="cp-current">{t("auth.currentPassword")}</Label>
        <PasswordInput
          id="cp-current"
          wrapperClassName="mt-1"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="cp-new">{t("auth.newPassword")}</Label>
        <PasswordInput
          id="cp-new"
          wrapperClassName="mt-1"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted-foreground">{t("auth.passwordHint")}</p>
      </div>
      <div>
        <Label htmlFor="cp-confirm">{t("auth.confirmPassword")}</Label>
        <PasswordInput
          id="cp-confirm"
          wrapperClassName="mt-1"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      <p className="flex items-start gap-2 rounded-lg border bg-secondary/40 p-3 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{t("auth.adminCanSeePassword")}</span>
      </p>
      {error && (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <Button type="submit" className="justify-self-start" disabled={saving || !current || !next || !confirm}>
        {saving ? t("common.saving") : t("auth.changePassword")}
      </Button>
    </form>
  );
}
