import type { Prisma } from "@prisma/client";

/**
 * One subject belongs once on a class's list.
 *
 * The table's unique index cannot promise that by itself: a whole-class row
 * has a NULL sectionId, and Postgres never treats two NULLs as equal, so
 * neither the index nor `skipDuplicates` stops a second copy. Every second
 * teacher given a subject added one, and 42 schools ended up with subjects
 * listed twice or more.
 */
type Slot = {
  academicYearId: string;
  classId: string;
  sectionId: string | null;
  subjectId: string;
};

const slotKey = (r: Slot): string =>
  `${r.academicYearId}|${r.classId}|${r.sectionId ?? ""}|${r.subjectId}`;

/** The first row of each slot, in the order given. */
export function uniqueClassSubjects<T extends Slot>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const key = slotKey(r);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Put subjects on class lists, leaving alone the ones already there. */
export async function addClassSubjects(
  tx: Prisma.TransactionClient,
  schoolId: string,
  slots: Slot[],
): Promise<void> {
  const wanted = uniqueClassSubjects(slots);
  if (wanted.length === 0) return;
  const existing = await tx.classSubject.findMany({
    where: {
      classId: { in: [...new Set(wanted.map((s) => s.classId))] },
      subjectId: { in: [...new Set(wanted.map((s) => s.subjectId))] },
    },
    select: { academicYearId: true, classId: true, sectionId: true, subjectId: true },
  });
  const have = new Set(existing.map(slotKey));
  const missing = wanted.filter((s) => !have.has(slotKey(s)));
  if (missing.length === 0) return;
  // skipDuplicates still covers two requests racing on a section's own row. A
  // caught error must not be used here: it would abort the caller's
  // transaction and silently roll the teacher's assignment back.
  await tx.classSubject.createMany({
    data: missing.map((s) => ({
      schoolId,
      academicYearId: s.academicYearId,
      classId: s.classId,
      sectionId: s.sectionId,
      subjectId: s.subjectId,
    })),
    skipDuplicates: true,
  });
}
