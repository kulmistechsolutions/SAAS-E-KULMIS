"use client";

import { useState, type ReactNode } from "react";
import { Copy, Loader2, Lock, LockOpen, Pencil, Save, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/students/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAcademicsState } from "@/lib/academics/store";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n/provider";
import {
  apiCreateSavedDesign,
  apiDeleteSavedDesign,
  apiLockSavedDesign,
  apiUpdateSavedDesign,
  type SavedDesign,
} from "@/lib/id-cards/api";
import { CARD_TYPES } from "@/lib/id-cards/types";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

type Draft = Pick<SavedDesign, "cardType" | "styleId" | "settings">;

/**
 * The cards a school keeps by name. One drawn once can be opened from any
 * division, and a locked one stays exactly as it is until it is unlocked.
 */
export function SavedDesigns({
  designs,
  open,
  dirty,
  current,
  onOpen,
  onClose,
  onChanged,
  onDeleted,
  thumbnail,
}: {
  designs: SavedDesign[];
  open: SavedDesign | null;
  /** The open design has changes that are not saved yet. */
  dirty: boolean;
  /** The card as it is on the page now. */
  current: () => Draft;
  onOpen: (d: SavedDesign) => void;
  onClose: () => void;
  /** `settled`: what was saved is what is on the page. */
  onChanged: (d: SavedDesign, settled: boolean) => void;
  onDeleted: (id: string) => void;
  thumbnail: (d: SavedDesign) => ReactNode;
}) {
  const t = useT();
  const { user } = useAuth();
  const canLock = user?.role === "ADMINISTRATOR" || user?.role === "SUPER_ADMINISTRATOR";
  const canEdit = canLock || user?.role === "EXAM_MANAGER";
  const { divisions } = useAcademicsState();
  const active = divisions.filter((d) => d.status === "ACTIVE");

  const [form, setForm] = useState<"new" | "details" | null>(null);
  const [name, setName] = useState("");
  const [forDivisions, setForDivisions] = useState<string[]>([]);
  const [lockIt, setLockIt] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  const divisionNames = (d: SavedDesign) => {
    const names = active.filter((x) => d.divisionIds.includes(x.id)).map((x) => x.name);
    return d.divisionIds.length === 0 ? t("idCards.savedAllDivisions") : names.join(", ") || "—";
  };

  function openForm(kind: "new" | "details") {
    setName(kind === "details" ? (open?.name ?? "") : "");
    setForDivisions(kind === "details" ? (open?.divisionIds ?? []) : []);
    setLockIt(false);
    setForm(kind);
  }

  async function run(work: () => Promise<void>, done: string) {
    setBusy(true);
    try {
      await work();
      toast(done, "success");
    } catch (e) {
      toast((e instanceof Error && e.message) || t("idCards.savedFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  const submit = () =>
    run(async () => {
      if (form === "details" && open) {
        onChanged(await apiUpdateSavedDesign(open.id, { name: name.trim(), divisionIds: forDivisions }), false);
      } else {
        const made = await apiCreateSavedDesign({ ...current(), name: name.trim(), divisionIds: forDivisions });
        onChanged(made, true);
        if (lockIt) onChanged(await apiLockSavedDesign(made.id, true), false);
      }
      setForm(null);
    }, t("idCards.savedDone"));

  const save = () =>
    open &&
    run(async () => {
      onChanged(await apiUpdateSavedDesign(open.id, { settings: current().settings }), true);
    }, t("idCards.savedDone"));

  const lock = (locked: boolean) =>
    open &&
    run(
      async () => {
        // Locking keeps what is on the page, not an older copy of it.
        if (locked && dirty) onChanged(await apiUpdateSavedDesign(open.id, { settings: current().settings }), true);
        onChanged(await apiLockSavedDesign(open.id, locked), false);
      },
      t(locked ? "idCards.savedLockedDone" : "idCards.savedUnlockedDone"),
    );

  const remove = () =>
    open &&
    run(async () => {
      setDeleting(false);
      await apiDeleteSavedDesign(open.id);
      onDeleted(open.id);
    }, t("idCards.savedDeleted"));

  if (designs.length === 0 && !canEdit) return null;

  return (
    <section className="rounded-2xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t("idCards.savedDesigns")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("idCards.savedHint")}</p>
        </div>
        {canEdit && !open && (
          <Button onClick={() => openForm("new")}>
            <Save className="me-2 h-4 w-4" /> {t("idCards.savedSaveThis")}
          </Button>
        )}
      </div>

      {designs.length > 0 && (
        <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] items-start gap-3">
          {designs.map((d) => (
            <button
              key={d.id}
              type="button"
              aria-pressed={open?.id === d.id}
              onClick={() => open?.id !== d.id && onOpen(d)}
              className={cn(
                "min-w-0 max-w-[11rem] rounded-xl border p-2 text-start transition",
                open?.id === d.id ? "border-primary ring-2 ring-primary/30" : "hover:border-primary/40",
              )}
            >
              {thumbnail(d)}
              <span className="mt-2 flex items-center gap-1.5 text-xs font-semibold">
                {d.locked && <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />}
                <span className="truncate" title={d.name}>
                  <bdi>{d.name}</bdi>
                </span>
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {CARD_TYPES.find((c) => c.id === d.cardType)?.label}
                {active.length > 0 && ` · ${divisionNames(d)}`}
              </span>
            </button>
          ))}
        </div>
      )}

      {open && (
        <div
          className={cn(
            "mt-4 flex flex-wrap items-center gap-2 rounded-xl border p-3",
            open.locked ? "border-amber-500/40 bg-amber-500/10" : "bg-secondary/30",
          )}
        >
          <div className="flex min-w-[200px] flex-1 items-center gap-2 text-sm">
            {open.locked && <Lock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />}
            <div className="min-w-0">
              <p className="truncate font-semibold">
                <bdi>{open.name}</bdi>
              </p>
              <p className="text-xs text-muted-foreground">
                {open.locked
                  ? t("idCards.savedIsLocked")
                  : dirty
                    ? t("idCards.savedUnsaved")
                    : t("idCards.savedUpToDate")}
              </p>
            </div>
          </div>
          {busy && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          {canEdit && !open.locked && (
            <Button disabled={busy || !dirty} onClick={() => void save()}>
              <Save className="me-2 h-4 w-4" /> {t("idCards.savedSaveChanges")}
            </Button>
          )}
          {canLock && (
            <Button variant="outline" disabled={busy} onClick={() => void lock(!open.locked)}>
              {open.locked ? <LockOpen className="me-2 h-4 w-4" /> : <Lock className="me-2 h-4 w-4" />}
              {t(open.locked ? "idCards.savedUnlock" : "idCards.savedLock")}
            </Button>
          )}
          {canEdit && (
            <>
              {!open.locked && (
                <Button variant="outline" disabled={busy} onClick={() => openForm("details")}>
                  <Pencil className="me-2 h-4 w-4" />
                  {t(active.length > 0 ? "idCards.savedDetails" : "idCards.savedRename")}
                </Button>
              )}
              <Button variant="outline" disabled={busy} onClick={() => openForm("new")}>
                <Copy className="me-2 h-4 w-4" /> {t("idCards.savedSaveCopy")}
              </Button>
              {!open.locked && (
                <Button
                  variant="outline"
                  disabled={busy}
                  aria-label={t("idCards.savedDelete")}
                  title={t("idCards.savedDelete")}
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              )}
            </>
          )}
          <Button
            variant="outline"
            aria-label={t("idCards.savedClose")}
            title={t("idCards.savedClose")}
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      <Dialog
        open={form !== null}
        onClose={() => setForm(null)}
        title={t(form === "details" ? "idCards.savedDetails" : "idCards.savedSaveThis")}
        className="max-w-md"
        footer={
          <>
            <Button variant="outline" onClick={() => setForm(null)}>
              {t("studentsConfirmDialog.cancel")}
            </Button>
            <Button disabled={busy || !name.trim()} onClick={() => void submit()}>
              {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t("idCards.savedSave")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <Label htmlFor="saved-design-name">{t("idCards.savedName")}</Label>
            <Input
              id="saved-design-name"
              autoFocus
              maxLength={60}
              value={name}
              placeholder={t("idCards.savedNameExample")}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && name.trim() && !busy && void submit()}
            />
          </div>
          {active.length > 0 && (
            <div>
              <Label>{t("idCards.savedOpensIn")}</Label>
              <div className="mt-1 space-y-2 rounded-xl border p-3 text-sm">
                <Tick
                  label={t("idCards.savedAllDivisions")}
                  checked={forDivisions.length === 0}
                  onChange={() => setForDivisions([])}
                />
                {active.map((d) => (
                  <Tick
                    key={d.id}
                    label={d.name}
                    checked={forDivisions.includes(d.id)}
                    onChange={() =>
                      setForDivisions((ids) =>
                        ids.includes(d.id) ? ids.filter((x) => x !== d.id) : [...ids, d.id],
                      )
                    }
                  />
                ))}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t("idCards.savedOpensHint")}</p>
            </div>
          )}
          {form === "new" && canLock && (
            <div className="text-sm">
              <Tick label={t("idCards.savedLockNow")} checked={lockIt} onChange={() => setLockIt((v) => !v)} />
            </div>
          )}
        </div>
      </Dialog>

      <ConfirmDialog
        open={deleting}
        title={t("idCards.savedDelete")}
        message={t("idCards.savedDeleteAsk").replace("{name}", open?.name ?? "")}
        confirmLabel={t("idCards.savedDelete")}
        onConfirm={() => void remove()}
        onClose={() => setDeleting(false)}
      />
    </section>
  );
}

function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="h-4 w-4 shrink-0 rounded border-input accent-primary"
      />
      {label}
    </label>
  );
}
