/**
 * Early versions filled a school's login title and footer with the product's
 * own defaults, and saving the Settings page stored them. Read as not set, so
 * the school's name is used instead.
 */
export function withoutProductName<
  T extends { brandLoginTitle?: string | null; brandFooterText?: string | null },
>(school: T): T {
  const own = (v?: string | null) => (v && /\bekulmis\b/i.test(v) ? null : v);
  return {
    ...school,
    brandLoginTitle: own(school.brandLoginTitle),
    brandFooterText: own(school.brandFooterText),
  };
}
