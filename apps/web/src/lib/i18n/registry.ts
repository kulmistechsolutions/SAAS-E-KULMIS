import type { Lang } from "./config";
import type { PartialDictionary } from "./dictionaries/en";

/**
 * The dictionaries that have been downloaded.
 *
 * All three languages used to travel together, on every page, to everybody:
 * more than half of what a parent's phone fetched to show a login form was
 * text in languages it was never going to display. Each language is its own
 * file now, and registers itself here when it arrives.
 */
const loaded: Partial<Record<Lang, PartialDictionary>> = {};

export function registerDictionary(lang: Lang, dictionary: PartialDictionary): void {
  loaded[lang] = dictionary;
}

export function dictionaryOf(lang: Lang): PartialDictionary | undefined {
  return loaded[lang];
}

/** Fetches a language once; asking again is free. */
export async function loadLanguage(lang: Lang): Promise<void> {
  if (loaded[lang]) return;
  if (lang === "so") await import("./gates/so");
  else if (lang === "ar") await import("./gates/ar");
  else await import("./gates/en");
}
