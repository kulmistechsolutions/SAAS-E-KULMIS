import { NextResponse } from "next/server";
import { BRAND } from "@/lib/brand";
import { tenantBrand } from "@/lib/settings/server-branding";

/**
 * Per-tenant web app manifest: each school, college or university installs an
 * app with its own name, logo and colour, and nothing of the product's. The
 * name is used exactly as entered — not every tenant is a "school".
 */
export const dynamic = "force-dynamic";

/** What fits under a phone icon, cut between words. */
function shortName(name: string): string {
  let out = "";
  for (const word of name.split(" ")) {
    const next = out ? `${out} ${word}` : word;
    if (out && next.length > 20) break;
    out = next;
  }
  return out.replace(/[\s\-–—&,]+$/, "");
}

export async function GET() {
  const brand = await tenantBrand();
  const name = brand?.name ?? BRAND.name;
  const dir = brand ? "/brand-icon" : "/icons";
  const icon = (file: string, size: number, purpose: "any" | "maskable") => ({
    src: `${dir}/${file}-${size}.png`,
    sizes: `${size}x${size}`,
    type: "image/png",
    purpose,
  });

  const manifest = {
    name,
    short_name: shortName(name),
    description: brand ? name : `${name} · ${BRAND.tagline}`,
    id: "/",
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: brand?.primaryColor ?? "#4f46e5",
    icons: [
      icon("icon", 192, "any"),
      icon("icon", 512, "any"),
      icon("maskable", 192, "maskable"),
      icon("maskable", 512, "maskable"),
    ],
  };

  return NextResponse.json(manifest, {
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "public, max-age=300",
    },
  });
}
