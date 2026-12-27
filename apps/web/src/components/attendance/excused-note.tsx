"use client";

import { useState } from "react";
import { Loader2, Pencil, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const MAX = 300;
const FIELD =
  "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";

/** Beside a student being marked Excused; saved together with the register. */
export function ExcusedNoteInput({
  value,
  onChange,
  student,
  disabled,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  student: string;
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  return (
    <input
      value={value}
      maxLength={MAX}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      placeholder={t("attendanceHistory.notePlaceholder")}
      aria-label={`${t("attendanceHistory.note")}: ${student}`}
      className={cn(FIELD, className)}
    />
  );
}

/** The note of a day already saved: read it, or add and change it in place. */
export function ExcusedNote({
  note,
  onSave,
}: {
  note: string | null;
  /** Missing for somebody who may only read. */
  onSave?: (note: string | null) => Promise<void>;
}) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (draft === null || !onSave) return;
    setSaving(true);
    try {
      await onSave(draft.trim() || null);
      setDraft(null);
      toast(t("attendanceHistory.noteSaved"), "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : t("attendanceHistory.noteFailed"), "error");
    } finally {
      setSaving(false);
    }
  }

  if (draft !== null) {
    return (
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          autoFocus
          value={draft}
          maxLength={MAX}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            // Leaves the note, not the whole window it is in.
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setDraft(null);
          }}
          placeholder={t("attendanceHistory.notePlaceholder")}
          aria-label={t("attendanceHistory.note")}
          className={cn(FIELD, "min-w-[180px] flex-1")}
        />
        <Button type="submit" className="h-9" disabled={saving}>
          {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
          {t("attendanceHistory.noteSave")}
        </Button>
        <Button type="button" variant="outline" className="h-9" disabled={saving} onClick={() => setDraft(null)}>
          {t("attendanceHistory.noteCancel")}
        </Button>
      </form>
    );
  }
  if (!note && !onSave) return null;
  return (
    <div className="flex items-start gap-2 text-sm">
      {note && (
        <>
          <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" aria-hidden />
          <span className="min-w-0 break-words">{note}</span>
        </>
      )}
      {onSave && (
        <button
          type="button"
          onClick={() => setDraft(note ?? "")}
          className="inline-flex shrink-0 items-center gap-1 rounded text-xs font-medium text-primary underline-offset-2 hover:underline"
        >
          <Pencil className="h-3.5 w-3.5" />
          {t(note ? "attendanceHistory.noteEdit" : "attendanceHistory.noteAdd")}
        </button>
      )}
    </div>
  );
}
