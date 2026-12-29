import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { LandingPage } from "@/components/landing/landing-page";
import { BRAND } from "@/lib/brand";
import { SITE_URL } from "@/lib/search-engines";

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_APP_ROOT_DOMAIN ?? "ekulmis.local";

/** What a search for the product shows: its own name and what it does. */
const TITLE = `${BRAND.name} | Nidaamka maamulka dugsiyada`;
const DESCRIPTION =
  "eKulmis waa nidaam lagu maamulo dugsiga: ardayda, macallimiinta, xaadirinta, lacagaha, imtixaannada iyo la xiriirka waalidiinta, dhammaantood hal meel.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/` },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/`,
    siteName: BRAND.name,
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: `${SITE_URL}/icons/icon-512.png`, width: 512, height: 512 }],
  },
};

/** Tells a search engine that this site and its logo are the product's. */
const ABOUT = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", name: BRAND.name, url: `${SITE_URL}/` },
    {
      "@type": "Organization",
      name: BRAND.name,
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/icons/icon-512.png`,
      description: DESCRIPTION,
    },
  ],
};

function hasTenantSubdomain(host: string): boolean {
  const bare = host.split(":")[0].toLowerCase();
  if (!bare || bare === ROOT_DOMAIN || bare === `www.${ROOT_DOMAIN}`) return false;
  return bare.endsWith(`.${ROOT_DOMAIN}`);
}

/** Root path: schools land on their own subdomain's login; the bare root
 *  domain has no tenant, so it shows the public overview page instead. */
export default async function Home() {
  const host = (await headers()).get("host") ?? "";
  if (hasTenantSubdomain(host)) {
    const preview = process.env.NEXT_PUBLIC_PREVIEW_AUTH === "true";
    redirect(preview ? "/dashboard" : "/login");
  }

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ABOUT) }} />
      <LandingPage rootDomain={ROOT_DOMAIN} />
    </>
  );
}
