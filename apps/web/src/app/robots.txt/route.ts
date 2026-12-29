import { SITE_URL, isProductHost } from "@/lib/search-engines";

/**
 * Nothing is forbidden here, on purpose. A page a crawler may not open is one
 * it can never read "noindex" on, and it goes on listing the bare address.
 * Every page but the front one answers with that header (see middleware.ts).
 */
export function GET(req: Request) {
  const lines = ["User-agent: *", "Allow: /"];
  if (isProductHost(req.headers.get("host") ?? "")) lines.push("", `Sitemap: ${SITE_URL}/sitemap.xml`);
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
