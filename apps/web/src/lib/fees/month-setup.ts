/** One line of the setup checklist: a class, or one section of it. */
export interface SetupGroup {
  key: string;
  classId: string;
  sectionId: string | null;
}

/**
 * How to bill a month: the classes to set up whole, and the single sections of
 * a class that has another part on a break.
 *
 * A class whose every line is unticked is left out. One with no line at all
 * (it has no students yet) is set up, so a student who joins it is billed.
 */
export function splitMonthSetup<G extends SetupGroup>(
  classIds: string[],
  groups: G[],
  excluded: ReadonlySet<string>,
): { wholeClasses: string[]; sections: G[]; withoutSection: G[] } {
  const wholeClasses: string[] = [];
  const sections: G[] = [];
  const withoutSection: G[] = [];
  for (const id of new Set([...classIds, ...groups.map((g) => g.classId)])) {
    const lines = groups.filter((g) => g.classId === id);
    const ticked = lines.filter((g) => !excluded.has(g.key));
    if (ticked.length === lines.length) {
      wholeClasses.push(id);
      continue;
    }
    // Students with no section can only be asked for as "the class", which
    // would bill the section on a break along with them.
    for (const g of ticked) (g.sectionId ? sections : withoutSection).push(g);
  }
  return { wholeClasses, sections, withoutSection };
}
