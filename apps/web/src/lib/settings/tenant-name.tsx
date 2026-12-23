"use client";

import { createContext, useContext, type ReactNode } from "react";
import { setTenantName } from "@/lib/brand";

const TenantName = createContext<string | null>(null);

/**
 * Carries the school's name from the server into the first paint, so a school
 * never sees the product's name while its own branding is loading.
 */
export function TenantNameProvider({ name, children }: { name: string | null; children: ReactNode }) {
  // Browser only: on the server this module is shared by every school's requests.
  if (typeof window !== "undefined") setTenantName(name);
  return <TenantName.Provider value={name}>{children}</TenantName.Provider>;
}

export const useTenantName = () => useContext(TenantName);
