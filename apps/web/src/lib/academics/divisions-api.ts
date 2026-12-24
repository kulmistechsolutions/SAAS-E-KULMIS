"use client";

import { api } from "@/lib/api";
import type { EntityStatus } from "./types";

/** One named part ("waax") of a school that runs as several. */
export interface ApiDivision {
  id: string;
  name: string;
  orderIndex: number;
  status: EntityStatus;
}

export const apiListDivisions = () => api<ApiDivision[]>("/divisions");

export const apiCreateDivision = (body: { name: string; orderIndex?: number }) =>
  api<ApiDivision>("/divisions", { method: "POST", body });

export const apiUpdateDivision = (
  id: string,
  body: { name?: string; orderIndex?: number; status?: EntityStatus },
) => api<ApiDivision>(`/divisions/${id}`, { method: "PATCH", body });

export const apiDeleteDivision = (id: string) =>
  api<{ success: boolean }>(`/divisions/${id}`, { method: "DELETE" });

/** Null takes the classes out of whichever division they are in. */
export const apiAssignDivision = (classIds: string[], divisionId: string | null) =>
  api<{ success: boolean; classes: number }>("/divisions/assign", {
    method: "POST",
    body: { classIds, divisionId },
  });
