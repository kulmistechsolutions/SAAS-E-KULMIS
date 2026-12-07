import { api } from "@/lib/api";

/** A message or question from the platform owner, as a school user meets it. */
export interface SchoolPrompt {
  id: string;
  kind: "ANNOUNCEMENT" | "QUESTION";
  tone: "INFO" | "OFFER" | "UPDATE" | "WARNING";
  display: "MODAL" | "BANNER";
  title: string;
  body: string;
  choices: string[];
  allowText: boolean;
  ctaLabel: string | null;
  ctaUrl: string | null;
  pages: string[];
  dismissible: boolean;
}

export const fetchActivePrompts = () => api<SchoolPrompt[]>("/prompts/active");
export const markPromptSeen = (id: string) =>
  api<{ ok: true }>(`/prompts/${id}/seen`, { method: "POST" });
export const dismissPrompt = (id: string) =>
  api<{ ok: true }>(`/prompts/${id}/dismiss`, { method: "POST" });
export const answerPrompt = (id: string, body: { choice?: string; text?: string }) =>
  api<{ ok: true }>(`/prompts/${id}/respond`, { method: "POST", body });

/** Whether a prompt belongs on this page: no pages listed means every page. */
export function promptOnPage(p: Pick<SchoolPrompt, "pages">, pathname: string): boolean {
  if (!p.pages.length) return true;
  return p.pages.some((pre) => pathname === pre || pathname.startsWith(`${pre}/`));
}
