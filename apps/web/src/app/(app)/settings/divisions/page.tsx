"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { NamedListManager } from "@/components/settings/named-list-manager";
import {
  apiAssignDivision,
  apiCreateDivision,
  apiDeleteDivision,
  apiListDivisions,
  apiUpdateDivision,
} from "@/lib/academics/divisions-api";
import { activeAcademicYear, refreshAcademics, useAcademicsState } from "@/lib/academics/store";
import type { SchoolClass } from "@/lib/academics/types";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";
import { compareNames } from "@ekulmis/shared";

/**
 * Divisions ("waaxyo"): a school that runs, say, a primary school and a Quran
 * school names both here and says which classes belong to which. Nothing is
 * copied or walled off — it is one school, and each filter can then show one
 * division at a time.
 */
export default function DivisionsSettingsPage() {
  const t = useT();
  return (
    <div className="space-y-8">
      <NamedListManager
        title={t("divisions.title")}
        subtitle={t("divisions.subtitle")}
        namePlaceholder={t("divisions.namePlaceholder")}
        addLabel={t("divisions.add")}
        addFailedMessage={t("divisions.addFailed")}
        renameFailedMessage={t("divisions.renameFailed")}
        reorderFailedMessage={t("divisions.reorderFailed")}
        deleteFailedMessage={t("divisions.deleteFailed")}
        deleteConfirmMessage={t("divisions.deleteConfirm")}
        emptyMessage={t("divisions.noneYet")}
        list={apiListDivisions}
        create={apiCreateDivision}
        update={apiUpdateDivision}
        remove={apiDeleteDivision}
        onChanged={refreshAcademics}
      />
      <AssignClasses />
    </div>
  );
}

function AssignClasses() {
  const t = useT();
  const { classes, divisions } = useAcademicsState();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);

  // One row per class name: a class stays in its division from year to year,
  // so the year only decides which of the same-named classes stands for it.
  const rows = useMemo(() => {
    const year = activeAcademicYear();
    const byName = new Map<string, SchoolClass>();
    for (const c of classes) {
      if (!byName.has(c.name) || c.academicYear === year) byName.set(c.name, c);
    }
    return [...byName.values()].sort(
      (a, b) =>
        Number(b.academicYear === year) - Number(a.academicYear === year) ||
        (a.orderIndex || 0) - (b.orderIndex || 0) ||
        compareNames(a.name, b.name),
    );
  }, [classes]);

  if (divisions.length === 0) return null;

  const nameOf = new Map(divisions.map((d) => [d.id, d.name]));
  const unassigned = rows.filter((c) => !c.divisionId);
  const allPicked = rows.length > 0 && rows.every((c) => picked.has(c.id));

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function assign() {
    const ids = rows.filter((c) => picked.has(c.id)).map((c) => c.id);
    if (ids.length === 0 || !target) return;
    setSaving(true);
    try {
      await apiAssignDivision(ids, target === "none" ? null : target);
      await refreshAcademics();
      setPicked(new Set());
      toast(t("divisions.assigned"), "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : t("divisions.assignFailed"), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h2 className="text-lg font-semibold">{t("divisions.classesTitle")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("divisions.classesHint")}</p>

      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        {divisions.map((d) => (
          <span key={d.id} className="rounded-full bg-primary/10 px-3 py-1 font-medium text-primary">
            {d.name}: {rows.filter((c) => c.divisionId === d.id).length}
          </span>
        ))}
        {unassigned.length > 0 && (
          <button
            type="button"
            onClick={() => setPicked(new Set(unassigned.map((c) => c.id)))}
            className="rounded-full bg-amber-500/15 px-3 py-1 font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
          >
            {t("divisions.none")}: {unassigned.length}
          </button>
        )}
      </div>

      <div className="mt-3 rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-3 border-b p-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((c) => c.id)))}
            />
            {t("divisions.selectAll")} ({picked.size})
          </label>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <Select
              aria-label={t("divisions.division")}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="h-9 min-w-[11rem]"
            >
              <option value="">{t("divisions.choose")}</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
              <option value="none">{t("divisions.none")}</option>
            </Select>
            <Button
              className="h-9"
              disabled={saving || !target || picked.size === 0}
              onClick={() => void assign()}
            >
              {t("divisions.assign")}
            </Button>
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">{t("divisions.noClasses")}</p>
        ) : (
          <ul className="grid gap-px sm:grid-cols-2">
            {rows.map((c) => (
              <li key={c.id}>
                <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm hover:bg-secondary/50">
                  <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
                  <span className="min-w-0 flex-1 truncate">
                    {c.name}
                    {c.academicYear !== activeAcademicYear() && (
                      <span className="ms-2 text-xs text-muted-foreground">{c.academicYear}</span>
                    )}
                  </span>
                  <span
                    className={
                      c.divisionId ? "text-xs font-medium text-primary" : "text-xs text-muted-foreground"
                    }
                  >
                    {(c.divisionId && nameOf.get(c.divisionId)) || t("divisions.none")}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
