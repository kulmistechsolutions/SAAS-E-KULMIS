import { SITE_URL, isProductHost } from "@/lib/search-engines";

/** The front page is the whole public site. A school's address has no map. */
export function GET(req: Request) {
  if (!isProductHost(req.headers.get("host") ?? "")) return new Response("Not found", { status: 404 });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE_URL}/</loc></url>
</urlset>
`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
