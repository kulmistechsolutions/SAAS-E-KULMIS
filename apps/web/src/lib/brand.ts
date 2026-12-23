/** Global product branding shown across the UI, login, sidebar, and print layouts. */
export const BRAND = {
  /** Primary title shown in sidebar, login, and headers */
  name: "eKulmis",
  tagline: "School Management ERP",
  pageTitle: "eKulmis — School Management ERP",
  description: "School Management ERP",
} as const;

let tenantName: string | null = null;

/** Set in the browser from the address the page was opened on. */
export function setTenantName(name: string | null): void {
  tenantName = name;
}

/** The school's name on a school's site, the product's name on the product's own. */
export function defaultName(): string {
  return tenantName ?? BRAND.name;
}
