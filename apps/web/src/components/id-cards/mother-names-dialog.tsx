"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n/provider";
import { saveMotherNames } from "@/lib/students/store";
import type { Student } from "@/lib/students/types";
import { toast } from "@/lib/toast";

/**
 * Fill in the mother's name for many students at once.
 *
 * The parent a child was registered under may be either parent, so their name
 * is offered per child and never copied across the whole list: doing that
 * would put fathers on record as mothers.
 */
export function MotherNamesDialog({
  open,
  onClose,
  students,
  guardians,
}: {
  open: boolean;
  onClose: () => void;
  students: Student[];
  guardians: Map<string, { name: string; phone: string }>;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setDraft({});
  }, [open]);

  const missing = useMemo(() => students.filter((s) => !s.motherName?.trim()), [students]);
  const entries = missing
    .map((s) => ({ id: s.id, motherName: (draft[s.id] ?? "").trim() }))
    .filter((e) => e.motherName);

  async function save() {
    setSaving(true);
    const { saved, failed } = await saveMotherNames(entries);
    setSaving(false);
    if (failed > 0) {
      toast(`${saved} / ${saved + failed} — ${t("idCards.motherSaveFailed")}`, "error");
      return;
    }
    toast(`${saved} ${t("idCards.motherSaved")}`, "success");
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose()}
      title={t("idCards.motherNames")}
      description={t("idCards.motherNamesHint")}
      className="sm:max-w-3xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("idCards.cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={saving || entries.length === 0}>
            {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {t("idCards.save")} ({entries.length})
          </Button>
        </>
      }
    >
      <ul className="divide-y">
        {missing.map((s) => {
          const parent = guardians.get(s.id)?.name ?? "";
          return (
            <li key={s.id} className="grid items-center gap-2 py-2 sm:grid-cols-[1fr_1fr_1.2fr]">
              <div className="min-w-0 text-sm">
                <p className="truncate font-medium">{s.fullName}</p>
                <p className="text-xs text-muted-foreground">
                  {s.code} · {s.className} {s.section}
                </p>
              </div>
              {parent ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setDraft((d) => ({ ...d, [s.id]: parent }))}
                  title={t("idCards.parentIsMother")}
                  className="truncate rounded-lg border px-2 py-1.5 text-start text-xs hover:border-primary/50 hover:bg-primary/5"
                >
                  <span className="text-muted-foreground">{t("idCards.registeredParent")}: </span>
                  {parent}
                </button>
              ) : (
                <span />
              )}
              <Input
                aria-label={`${t("idCards.motherNames")} — ${s.fullName}`}
                value={draft[s.id] ?? ""}
                disabled={saving}
                onChange={(e) => setDraft((d) => ({ ...d, [s.id]: e.target.value }))}
              />
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
