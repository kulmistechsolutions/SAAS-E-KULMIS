import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { LANG_COOKIE, dirOf, toLang } from "@/lib/i18n/config";
import { BRAND } from "@/lib/brand";
import { tenantBrand } from "@/lib/settings/server-branding";
import { PwaInstaller } from "@/components/pwa/pwa-installer";
import { Providers } from "./providers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const brand = await tenantBrand();
  // On a school's own address everything here is the school's.
  const name = brand?.name ?? BRAND.name;
  const icons = brand ? "/brand-icon" : "/icons";
  return {
    title: brand ? name : BRAND.pageTitle,
    description: brand ? name : BRAND.description,
    applicationName: name,
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: name, statusBarStyle: "default" },
    icons: {
      icon: [
        { url: `${icons}/icon-192.png`, sizes: "192x192", type: "image/png" },
        { url: `${icons}/icon-512.png`, sizes: "512x512", type: "image/png" },
      ],
      apple: [
        { url: brand ? "/brand-icon/apple.png" : "/icons/apple-touch-icon.png", sizes: "180x180" },
      ],
    },
  };
}

export async function generateViewport(): Promise<Viewport> {
  return {
    themeColor: (await tenantBrand())?.primaryColor ?? "#4f46e5",
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
  };
}

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Read on the server so lang and dir are right in the first response.
  // Deciding this on the client instead would render Arabic left-to-right
  // until hydration and then jump.
  const cookieLang = (await cookies()).get(LANG_COOKIE)?.value;
  const brand = await tenantBrand();
  // No cookie yet: the language the school set for itself, so its staff do not
  // meet an English login page first. An explicit choice always wins.
  const lang = toLang(cookieLang || brand?.language);

  return (
    <html lang={lang} dir={dirOf(lang)} suppressHydrationWarning>
      <body suppressHydrationWarning>
        <Providers lang={lang} tenantName={brand?.name ?? null}>{children}</Providers>
        <PwaInstaller />
      </body>
    </html>
  );
}
