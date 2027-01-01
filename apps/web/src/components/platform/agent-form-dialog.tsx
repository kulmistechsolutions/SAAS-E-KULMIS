"use client";

import { useEffect, useState } from "react";
import { AGENT_PERMISSIONS, type AgentPermission } from "@ekulmis/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { useT, type TranslationKey } from "@/lib/i18n/provider";
import { createAgent, updateAgent, type AgentDetail } from "@/lib/platform/agents";
import { fetchPlatformSubscriptionPlans, type PlatformSubscriptionPlan } from "@/lib/platform/api";
import { toast } from "@/lib/toast";

const PERMISSION_TEXT: Record<AgentPermission, [TranslationKey, TranslationKey]> = {
  "schools.create": ["platformAgents.permCreate", "platformAgents.permCreateHint"],
  "schools.viewAll": ["platformAgents.permViewAll", "platformAgents.permViewAllHint"],
  "subscriptions.assign": ["platformAgents.permAssign", "platformAgents.permAssignHint"],
};

/** Add a user of the console, or change who they are, what they may do and earn. */
export function AgentFormDialog({
  detail,
  onClose,
  onSaved,
}: {
  /** The user being changed; null adds a new one. */
  detail: AgentDetail | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState(detail?.agent.name ?? "");
  const [username, setUsername] = useState(detail?.agent.username ?? "");
  const [phone, setPhone] = useState(detail?.agent.phone ?? "");
  const [password, setPassword] = useState("");
  const [isActive, setIsActive] = useState(detail?.agent.isActive ?? true);
  const [permissions, setPermissions] = useState<AgentPermission[]>(
    detail?.agent.permissions ?? ["schools.create"],
  );
  const [plans, setPlans] = useState<PlatformSubscriptionPlan[]>([]);
  const [rates, setRates] = useState<Record<string, string>>(
    Object.fromEntries((detail?.rates ?? []).map((r) => [r.planId, String(r.amountUsd)])),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchPlatformSubscriptionPlans()
      .then(setPlans)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError(t("platformAgents.needName"));
    if (!detail && !/^[A-Za-z0-9._-]{3,50}$/.test(username.trim())) {
      return setError(t("platformAgents.needUsername"));
    }
    if ((!detail || password) && password.length < 8) {
      return setError(t("platformAgents.needPassword"));
    }
    const list = plans.map((p) => ({
      planId: p.id,
      amountUsd: Math.round(Number(rates[p.id] || 0) * 100) / 100,
    }));
    if (list.some((r) => !Number.isFinite(r.amountUsd) || r.amountUsd < 0)) {
      return setError(t("platformAgents.needRate"));
    }
    setSaving(true);
    try {
      const common = { name: name.trim(), phone: phone.trim(), permissions, rates: list };
      let id = detail?.agent.id;
      if (id) {
        await updateAgent(id, { ...common, isActive, ...(password && { password }) });
      } else {
        id = (await createAgent({ ...common, username: username.trim(), password })).id;
      }
      toast(t("platformAgents.saved"), "success");
      onSaved(id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("platformAgents.failed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t(detail ? "platformAgents.editUser" : "platformAgents.newUser")}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("platformAgents.cancel")}
          </Button>
          <Button type="submit" form="agent-form" disabled={saving}>
            {t(saving ? "platformAgents.saving" : "platformAgents.save")}
          </Button>
        </>
      }
    >
      <form id="agent-form" onSubmit={save} className="space-y-5" autoComplete="off">
        {error && (
          <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-400">
            {error}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="agent-name">{t("platformAgents.name")}</Label>
            <Input id="agent-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="agent-phone">{t("platformAgents.phone")}</Label>
            <Input id="agent-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="agent-username">{t("platformAgents.username")}</Label>
            <Input
              id="agent-username"
              value={username}
              disabled={!!detail}
              autoComplete="off"
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="agent-password">
              {t(detail ? "platformAgents.newPassword" : "platformAgents.password")}
            </Label>
            <PasswordInput
              id="agent-password"
              value={password}
              autoComplete="new-password"
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {t(detail ? "platformAgents.newPasswordHint" : "platformAgents.passwordHint")}
            </p>
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">{t("platformAgents.permissions")}</legend>
          <p className="text-xs text-muted-foreground">{t("platformAgents.permissionsHint")}</p>
          {AGENT_PERMISSIONS.map((p) => (
            <label key={p} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
                checked={permissions.includes(p)}
                onChange={(e) =>
                  setPermissions((cur) =>
                    e.target.checked ? [...cur, p] : cur.filter((x) => x !== p),
                  )
                }
              />
              <span>
                <span className="block text-sm font-medium">{t(PERMISSION_TEXT[p][0])}</span>
                <span className="block text-xs text-muted-foreground">{t(PERMISSION_TEXT[p][1])}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">{t("platformAgents.rates")}</legend>
          <p className="text-xs text-muted-foreground">{t("platformAgents.ratesHint")}</p>
          {plans.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <Label htmlFor={`rate-${p.id}`} className="text-sm">
                {p.name}
                {p.priceUsd != null && (
                  <span className="ms-2 text-xs text-muted-foreground">{usdLabel(p.priceUsd)}</span>
                )}
              </Label>
              <div className="flex items-center gap-1.5">
                <span className="text-sm text-muted-foreground">$</span>
                <Input
                  id={`rate-${p.id}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  className="w-24"
                  placeholder="0"
                  value={rates[p.id] ?? ""}
                  onChange={(e) => setRates((cur) => ({ ...cur, [p.id]: e.target.value }))}
                />
              </div>
            </div>
          ))}
        </fieldset>

        {detail && (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            <span>
              <span className="block text-sm font-medium">{t("platformAgents.accountOpen")}</span>
              <span className="block text-xs text-muted-foreground">{t("platformAgents.accountOpenHint")}</span>
            </span>
          </label>
        )}
      </form>
    </Dialog>
  );
}

const usdLabel = (v: string | number) => `$${Number(v)}`;
