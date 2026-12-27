/**
 * When a paid term begins to count.
 *
 * Paying before the current term is over used to start the new one that same
 * day, so a school that renewed early lost the days it had already bought.
 * They are now carried over. Moving to a different plan still starts at once.
 */
export function termStartsFrom(
  now: Date,
  current: { planId: string; status: string; endDate: Date } | null,
  planId: string,
): Date {
  const running =
    current?.status === "ACTIVE" && current.planId === planId && current.endDate > now;
  return running ? current.endDate : now;
}
