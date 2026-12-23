import { headers } from "next/headers";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** Hosts that belong to the product; the API keeps the same list. */
const RESERVED = new Set(["api", "www", "admin", "platform", "app", "static", "cdn", "mail"]);

export interface TenantBrand {
  subdomain: string;
  /** The school's own name. Its subdomain if the API cannot be reached. */
  name: string;
  primaryColor: string | null;
  language: string | null;
}

/**
 * Whose site this request is for, or null on the product's own pages.
 *
 * On a school's address the product's name must not appear anywhere, so this
 * never falls back to it.
 */
export async function tenantBrand(): Promise<TenantBrand | null> {
  const subdomain = (await headers()).get("x-tenant-subdomain")?.toLowerCase();
  if (!subdomain || RESERVED.has(subdomain)) return null;
  const unknown = { subdomain, name: subdomain, primaryColor: null, language: null };
  try {
    const res = await fetch(`${API_URL}/api/settings/branding`, {
      headers: { "x-tenant-subdomain": subdomain },
      // Short-lived, so a rename shows up without asking the API every time.
      next: { revalidate: 300 },
    });
    if (!res.ok) return unknown;
    const b = (await res.json()) as { name?: unknown; primaryColor?: unknown; language?: unknown };
    const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      subdomain,
      name: text(b.name)?.replace(/\s+/g, " ") ?? subdomain,
      primaryColor: /^#[0-9a-fA-F]{6}$/.test(text(b.primaryColor) ?? "") ? text(b.primaryColor) : null,
      language: text(b.language),
    };
  } catch {
    return unknown;
  }
}
