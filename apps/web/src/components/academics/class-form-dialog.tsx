"use client";


import { useT } from "@/lib/i18n/provider";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/lib/toast";
import {
  activeAcademicYear,
  activeDivisionId,
  createClass,
  getAcademicsState,
  updateClass,
} from "@/lib/academics/store";
import { normalizeAcademicName, plainClassName, resolveClassName } from "@ekulmis/shared";
import type { EntityStatus, SchoolClass } from "@/lib/academics/types";

interface Props {
  open: boolean;
  onClose: () => void;
  cls?: SchoolClass | null;
}

export function ClassFormDialog({ open, onClose, cls }: Props) {
  const t = useT();
  const isEdit = !!cls;
  const { academicYears: years, divisions, classes } = getAcademicsState();
  const [name, setName] = useState("");
  const [academicYear, setAcademicYear] = useState<string>(activeAcademicYear());
  const [hasSections, setHasSections] = useState(true);
  const [status, setStatus] = useState<EntityStatus>("ACTIVE");
  const [notes, setNotes] = useState("");
  const [divisionId, setDivisionId] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (cls) {
      setName(plainClassName(cls.name, divisions.find((d) => d.id === cls.divisionId)?.name));
      setAcademicYear(cls.academicYear);
      setHasSections(cls.hasSections);
      setStatus(cls.status);
      setNotes(cls.notes ?? "");
      setDivisionId(cls.divisionId ?? "");
    } else {
      setName("");
      setAcademicYear(activeAcademicYear());
      setHasSections(true);
      setStatus("ACTIVE");
      setNotes("");
      setDivisionId(activeDivisionId() ?? "");
    }
  }, [open, cls]);

  const division = divisions.find((d) => d.id === divisionId) ?? null;
  const kept = resolveClassName({
    name,
    academicYearId: academicYear,
    division,
    // The year's name stands for its id: this list carries only names.
    classes: classes.map((c) => ({ ...c, academicYearId: c.academicYear })),
    editing: cls,
  });
  const fill = (text: string) =>
    text.replaceAll("{division}", division?.name ?? "").replaceAll("{class}", kept.name);
  const takenMessage = division ? fill(t("divisions.classTaken")) : t("divisions.classTakenChoose");

  async function submit() {
    setError(null);
    if (!name.trim()) return setError("Class name is required.");
    if (divisions.length > 0 && kept.taken) return setError(takenMessage);
    const input = {
      name,
      academicYear,
      hasSections,
      status,
      notes: notes || null,
      ...(divisions.length > 0 ? { divisionId: divisionId || null } : {}),
    };
    const res =
      isEdit && cls ? await updateClass(cls.id, input) : await createClass(input);
    if (!res.ok) return setError(res.error ?? "Operation failed.");
    toast(isEdit ? "Class renamed." : "Class created.", "success");
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={isEdit ? "Rename Class" : "Add Class"}
      description={
        isEdit
          ? "Update the display name for this grade. The class record stays the same — no duplicate is created."
          : divisions.length > 0
            ? t("divisions.classFormHint")
            : "Class names must be unique within an academic year."
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("academicsClassFormDialog.cancel")}
          </Button>
          <Button onClick={submit}>
            {isEdit ? "Save Name" : "Create Class"}
          </Button>
        </>
      }
    >
      {error && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {divisions.length > 0 && (
          <div className="sm:col-span-2">
            <Label>{t("divisions.division")}</Label>
            <Select value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
              <option value="">{t("divisions.none")}</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-xs text-muted-foreground">{t("divisions.classHint")}</p>
          </div>
        )}
        <div>
          <Label required>{t("academicsClassFormDialog.className")}</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("academicsClassFormDialog.eGGrade7")}
          />
          {division && name.trim() && !kept.taken && kept.name !== normalizeAcademicName(name) && (
            <p className="mt-1 text-xs text-primary">{fill(t("divisions.classKeptAs"))}</p>
          )}
        </div>
        <div>
          <Label required>{t("academicsClassFormDialog.academicYear")}</Label>
          <Select
            value={academicYear}
            onChange={(e) => setAcademicYear(e.target.value)}
            disabled={isEdit}
          >
            {years.map((y) => (
              <option key={y.id} value={y.name}>
                {y.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label required>{t("academicsClassFormDialog.hasSections")}</Label>
          <Select
            value={hasSections ? "yes" : "no"}
            onChange={(e) => setHasSections(e.target.value === "yes")}
          >
            <option value="yes">{t("academicsClassFormDialog.yes")}</option>
            <option value="no">{t("academicsClassFormDialog.no")}</option>
          </Select>
        </div>
        <div>
          <Label required>{t("academicsClassFormDialog.status")}</Label>
          <Select value={status} onChange={(e) => setStatus(e.target.value as EntityStatus)}>
            <option value="ACTIVE">{t("academicsClassFormDialog.active")}</option>
            <option value="INACTIVE">{t("academicsClassFormDialog.inactive")}</option>
          </Select>
        </div>
        <div className="sm:col-span-2">
          <Label>{t("academicsClassFormDialog.notes")}</Label>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
    </Dialog>
  );
}
