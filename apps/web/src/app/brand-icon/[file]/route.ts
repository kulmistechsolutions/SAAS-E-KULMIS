import { tenantBrand } from "@/lib/settings/server-branding";

/**
 * The school's logo as an app icon, on the school's own address: a manifest's
 * icons are fetched without the header that tells the API which school it is.
 */
const FILES: Record<string, string> = {
  "apple.png": "size=180",
  "icon-192.png": "size=192",
  "icon-512.png": "size=512",
  "maskable-192.png": "size=192&maskable=1",
  "maskable-512.png": "size=512&maskable=1",
};

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const query = FILES[(await params).file];
  const brand = await tenantBrand();
  if (!query || !brand) return new Response(null, { status: 404 });
  const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  const res = await fetch(`${api}/api/settings/icon?${query}`, {
    headers: { "x-tenant-subdomain": brand.subdomain },
    next: { revalidate: 300 },
  }).catch(() => null);
  if (!res?.ok) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  return new Response(await res.arrayBuffer(), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" },
  });
}
