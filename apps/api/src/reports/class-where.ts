/**
 * The class half of a report's filters, as a Prisma fragment for anything that
 * hangs off a class. A named class and a division narrow together; neither
 * chosen narrows nothing.
 */
export function classWhere(filters: {
  className?: string;
  divisionId?: string;
}): { class?: { name?: string; divisionId?: string } } {
  if (!filters.className && !filters.divisionId) return {};
  return {
    class: {
      ...(filters.className ? { name: filters.className } : {}),
      ...(filters.divisionId ? { divisionId: filters.divisionId } : {}),
    },
  };
}
