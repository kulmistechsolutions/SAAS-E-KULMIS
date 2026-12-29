import { NextRequest, NextResponse } from "next/server";
import { HIDE_FROM_SEARCH, maySearchEnginesList } from "@/lib/search-engines";

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_APP_ROOT_DOMAIN ?? "ekulmis.local";

/**
 * Resolves the tenant subdomain from the Host header and forwards it as
 * `x-tenant-subdomain` so server components and API calls can scope to the
 * tenant. Per-tenant branding is loaded from this subdomain (Phase 1 Settings).
 */
export function middleware(req: NextRequest) {
  const res = route(req);
  if (!maySearchEnginesList(req.headers.get("host") ?? "", req.nextUrl.pathname)) {
    res.headers.set("X-Robots-Tag", HIDE_FROM_SEARCH);
  }
  return res;
}

function route(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;
  const host = (req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  const subdomain = extractSubdomain(host);

  // "/" on a school subdomain goes straight to that school's login (or the
  // dashboard in preview mode). "/" on the bare root domain (no subdomain)
  // has no tenant to log in to — let it fall through and render the public
  // marketing page instead of some fallback tenant's login screen.
  if (pathname === "/" && subdomain) {
    const preview = process.env.NEXT_PUBLIC_PREVIEW_AUTH === "true";
    return NextResponse.redirect(new URL(preview ? "/dashboard" : "/login", req.url));
  }

  const headers = new Headers(req.headers);
  if (subdomain) {
    headers.set("x-tenant-subdomain", subdomain);
  }
  // Tells the root layout this is the public front page, whose visitors are
  // met in Somali until they choose a language.
  if (pathname === "/") headers.set("x-front-page", "1");
  else headers.delete("x-front-page");
  return NextResponse.next({ request: { headers } });
}

function extractSubdomain(host: string): string | null {
  if (!host || host === ROOT_DOMAIN || host === `www.${ROOT_DOMAIN}`) {
    return null;
  }
  if (host.endsWith(`.${ROOT_DOMAIN}`)) {
    return host.slice(0, host.length - ROOT_DOMAIN.length - 1);
  }
  // localhost / preview hosts: no subdomain
  return null;
}

export const config = {
  // Run on everything except Next internals and static files.
  matcher: ["/((?!_next/static|_next/image|schools-logos/|favicon.ico).*)"],
};
