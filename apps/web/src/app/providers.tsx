"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { AuthProvider } from "@/lib/auth";
import { I18nProvider } from "@/lib/i18n/provider";
import type { Lang } from "@/lib/i18n/config";
import { TenantNameProvider } from "@/lib/settings/tenant-name";
import { SettingsBrandingEffect } from "@/components/settings/branding-effect";
import { ChunkErrorReloader } from "@/components/layout/chunk-error-reloader";
import { NotificationsSocket } from "@/components/layout/notifications-socket";
import { ResponsiveTables } from "@/components/layout/responsive-tables";
import { PwaInstaller } from "@/components/pwa/pwa-installer";
import { Toaster } from "@/lib/toast";

/** Global client-side providers (language + TanStack Query + auth session). */
export function Providers({
  lang,
  tenantName,
  children,
}: {
  lang: Lang;
  /** The school whose address this is; null on the product's own pages. */
  tenantName: string | null;
  children: ReactNode;
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, refetchOnWindowFocus: false },
        },
      }),
  );

  return (
    <TenantNameProvider name={tenantName}>
    <I18nProvider initialLang={lang}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SettingsBrandingEffect />
          <ChunkErrorReloader />
          <NotificationsSocket />
          <Toaster />
          {children}
          <PwaInstaller />
          <ResponsiveTables />
        </AuthProvider>
      </QueryClientProvider>
    </I18nProvider>
    </TenantNameProvider>
  );
}
