/** Default grade ladder provisioned once per academic year (12 grades). */
export const DEFAULT_GRADE_COUNT = 12;

export const DEFAULT_GRADE_NAMES = [
  "Grade 1",
  "Grade 2",
  "Grade 3",
  "Grade 4",
  "Grade 5",
  "Grade 6",
  "Grade 7",
  "Grade 8",
  "Grade 9",
  "Grade 10",
  "Grade 11",
  "Grade 12",
] as const;

/** Trim and collapse internal whitespace for stable class/section names. */
export function normalizeAcademicName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** Case-insensitive comparison key for duplicate detection. */
export function academicNameKey(name: string): string {
  return normalizeAcademicName(name).toLowerCase();
}

/** "Grade 1" as the TQ division's own class: "Grade 1 (TQ)". */
export function classNameInDivision(name: string, divisionName: string): string {
  const plain = normalizeAcademicName(name);
  const suffix = ` (${normalizeAcademicName(divisionName)})`;
  return plain.toLowerCase().endsWith(suffix.toLowerCase()) ? plain : `${plain}${suffix}`;
}

/** The name without its division: "Grade 1 (TQ)" in TQ is "Grade 1". */
export function plainClassName(name: string, divisionName?: string | null): string {
  if (!divisionName) return name;
  const suffix = ` (${normalizeAcademicName(divisionName)})`.toLowerCase();
  return name.toLowerCase().endsWith(suffix) && name.length > suffix.length
    ? name.slice(0, -suffix.length)
    : name;
}

export interface NamedClass {
  id: string;
  name: string;
  academicYearId: string;
  divisionId?: string | null;
}

/**
 * What a class typed as `name` is kept as.
 *
 * Every division may have its own Grade 1. A class name is what marks, fees
 * and promotions are read by, so two classes sharing one exactly would run
 * two divisions' students together; the second one therefore carries its
 * division: "Grade 1 (TQ)". A name belongs to one division in every year, so
 * another year's class counts as well.
 *
 * `taken` means there is already such a class where this one would go.
 */
export function resolveClassName(input: {
  name: string;
  academicYearId: string;
  division: { id: string; name: string } | null;
  classes: NamedClass[];
  /** The class being edited; it and its other years never stand in its way. */
  editing?: { id: string; name: string } | null;
}): { name: string; taken: boolean } {
  const { academicYearId, division, editing } = input;
  const name = normalizeAcademicName(input.name);
  const own = editing ? academicNameKey(editing.name) : null;
  const others = input.classes.filter(
    (c) => c.id !== editing?.id && academicNameKey(c.name) !== own,
  );
  const named = (n: string) =>
    others.filter((c) => academicNameKey(c.name) === academicNameKey(n));
  const thisYear = (list: NamedClass[]) =>
    list.filter((c) => c.academicYearId === academicYearId);

  const same = named(name);
  if (!division) return { name, taken: thisYear(same).length > 0 };
  if (thisYear(same).some((c) => c.divisionId === division.id)) {
    return { name, taken: true };
  }
  const elsewhere =
    thisYear(same).length > 0 ||
    same.some((c) => c.divisionId && c.divisionId !== division.id);
  if (!elsewhere) return { name, taken: false };

  // Spelt as the other one is: "GRADE 1" beside "Grade 1" is the same grade.
  const full = classNameInDivision(same[0]!.name, division.name);
  return { name: full, taken: thisYear(named(full)).length > 0 };
}
