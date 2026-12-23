"use client";

import type { Student, Parent } from "@/lib/students/types";
import type { CardBatchDetail, CardBatchSettings } from "./api";
import { buildCardContexts } from "./data";
import type { CardDesign } from "./elements";
import { resolveGrid } from "./layout";
import { presetById, presetDesign } from "./presets";
import type { PrintRequest } from "./print";
import { CARD_TYPES, DEFAULT_LAYOUT, DEFAULT_TITLES, type CardType } from "./types";

const round = (n: number) => Math.round(n * 10) / 10;

export function guardiansByStudent(
  students: Student[],
  parents: Pick<Parent, "id" | "name" | "phone">[],
): Map<string, { name: string; phone: string }> {
  const byParent = new Map(parents.map((p) => [p.id, p]));
  const out = new Map<string, { name: string; phone: string }>();
  for (const s of students) {
    const p = byParent.get(s.parentId);
    if (p) out.set(s.id, { name: p.name, phone: p.phone });
  }
  return out;
}

/**
 * How to draw a set made before its settings were kept: the school's current
 * design for that style. The exam name and date of the day are not on record.
 */
function settingsFor(
  batch: Pick<CardBatchDetail, "cardType" | "styleId" | "orientation" | "createdAt">,
  designs: Record<string, CardDesign>,
): CardBatchSettings {
  const orientation = batch.orientation === "LANDSCAPE" ? "LANDSCAPE" : "PORTRAIT";
  const layout = { ...DEFAULT_LAYOUT, orientation } as const;
  const grid = resolveGrid(layout);
  const design =
    designs[`${batch.styleId}|${orientation}|${round(grid.cardWidth)}x${round(grid.cardHeight)}`] ??
    presetDesign(batch.styleId, orientation, grid.cardWidth, grid.cardHeight);
  const type = (CARD_TYPES.find((c) => c.id === batch.cardType)?.id ?? "STUDENT_ID") as CardType;
  return {
    design,
    layout,
    accent: design.accent,
    labels: {
      cardTitle: DEFAULT_TITLES[type],
      idLabel: type === "EXAM_CARD" ? "Exam ID" : "Student ID",
      footerText: "",
    },
    issueDate: new Date(batch.createdAt).toLocaleDateString(),
    exam: { examName: "", examDate: "", examSession: "", examOffice: "" },
    custom: { line1: "", line2: "" },
    clearanceStatus: "",
  };
}

/**
 * Draw a generated set again, ready to view, print or export.
 *
 * The look, class and year are those of the day; names and photos are read from
 * the register, so a spelling corrected since then comes out corrected.
 */
export async function reopenBatch(
  batch: CardBatchDetail,
  register: { students: Student[]; parents: Pick<Parent, "id" | "name" | "phone">[] },
  designs: Record<string, CardDesign>,
  only?: { className?: string | null; studentId?: string },
): Promise<PrintRequest> {
  const settings = batch.settings ?? settingsFor(batch, designs);
  const issued = new Map(
    batch.students
      .filter(
        (s) =>
          (only?.className === undefined || s.className === only.className) &&
          (!only?.studentId || s.studentId === only.studentId),
      )
      .map((s) => [s.studentId, s]),
  );
  // In register order, which is the order they were generated in.
  const students = register.students
    .filter((s) => issued.has(s.id))
    .map((s) => {
      const then = issued.get(s.id)!;
      return {
        ...s,
        className: then.className ?? s.className,
        section: then.section ?? s.section,
        academicYear: then.academicYear ?? s.academicYear,
      };
    });
  const contexts = await buildCardContexts(students, {
    template: presetById(batch.styleId) ?? { accent: settings.accent },
    labels: settings.labels,
    accent: settings.accent,
    includePhotos: true,
    includeQr: true,
    issueDate: settings.issueDate,
    exam: settings.exam,
    clearance: { status: settings.clearanceStatus },
    clearanceByStudent: new Map(Object.entries(settings.clearance ?? {})),
    custom: settings.custom,
    guardians: guardiansByStudent(students, register.parents),
  });
  return {
    contexts,
    design: settings.design,
    grid: resolveGrid(settings.layout),
    cutLines: settings.layout.showCutLines,
  };
}
