"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import {
  DEFAULT_LANG,
  LANG_COOKIE,
  LANG_COOKIE_MAX_AGE,
  dirOf,
  toLang,
  type Lang,
} from "./config";
import type { Dictionary, PartialDictionary } from "./dictionaries/en";
import { dictionaryOf, loadLanguage } from "./registry";

/**
 * One language each, in a file of its own. Whichever the page starts in is
 * rendered on the server and named in the HTML, so the browser fetches it
 * alongside everything else, and hydration waits for it: no key and no word
 * in the wrong language is ever on screen.
 *
 * No `loading` option on purpose — with one, Next wraps the whole app in a
 * Suspense boundary, and a missing page would be answered 200 instead of 404.
 */
const GATES: Record<Lang, ComponentType<{ children: ReactNode }>> = {
  en: dynamic(() => import("./gates/en")),
  so: dynamic(() => import("./gates/so")),
  ar: dynamic(() => import("./gates/ar")),
};

/**
 * Every key in the dictionary, as a dotted path — "common.save",
 * "nav.students". Typing them this way means a misspelled key is a build
 * error, not a school reading "nav.studnts" on screen.
 */
type Paths<T> = {
  [K in keyof T & string]: T[K] extends Record<string, unknown>
    ? `${K}.${Paths<T[K]>}`
    : K;
}[keyof T & string];

export type TranslationKey = Paths<Dictionary>;

export type Translate = (
  key: TranslationKey,
  vars?: Record<string, string | number>,
) => string;

interface I18nValue {
  lang: Lang;
  dir: "ltr" | "rtl";
  setLang: (lang: Lang) => void;
  t: Translate;
}

const I18nContext = createContext<I18nValue | null>(null);

function lookup(dict: PartialDictionary | undefined, key: string): string | undefined {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

/**
 * The text in this language, or in English where it has none. Somali and
 * Arabic are kept complete by a test, so English is rarely needed and is not
 * downloaded for them until it is.
 */
function textOf(lang: Lang, key: string): string | undefined {
  return lookup(dictionaryOf(lang), key) ?? lookup(dictionaryOf(DEFAULT_LANG), key);
}

/** Replaces {name} placeholders — "{count} selected" → "3 selected". */
function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/**
 * Reads the language cookie directly, for code that builds HTML outside
 * React — the print/receipt generators open a new window and write markup
 * by hand, so they have no component tree to pull useT() from.
 */
export function getStoredLang(): Lang {
  if (typeof document === "undefined") return DEFAULT_LANG;
  const match = document.cookie.match(new RegExp(`(?:^|; )${LANG_COOKIE}=([^;]+)`));
  return toLang(match?.[1]);
}

/** translate()'s non-hook twin, for the same print/receipt generators. */
export function translateIn(
  lang: Lang,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  return fill(textOf(lang, key) ?? key, vars);
}

export function I18nProvider({
  initialLang,
  children,
}: {
  initialLang: Lang;
  children: ReactNode;
}) {
  // Seeded from the cookie the server already read, so the first client render
  // matches the HTML it is hydrating and no text flips after load.
  const [lang, setLangState] = useState<Lang>(initialLang);
  // Fixed for the life of the page. Swapping the gate with the language would
  // remount every screen under it and lose whatever was being typed.
  const [Gate] = useState(() => GATES[initialLang]);
  // Counts up when English arrives to fill a gap, so the text is drawn again.
  const [english, setEnglish] = useState(0);

  // If the server had no cookie to read, it resolved initialLang from the
  // school's own preferred language instead (see RootLayout). Persist that
  // now so the choice sticks — otherwise every subsequent anonymous page load
  // repeats the same server-side lookup instead of just reading the cookie.
  // Never overwrites a cookie that's already there.
  useEffect(() => {
    if (!document.cookie.split("; ").some((c) => c.startsWith(`${LANG_COOKIE}=`))) {
      document.cookie = `${LANG_COOKIE}=${initialLang}; path=/; max-age=${LANG_COOKIE_MAX_AGE}; samesite=lax`;
    }
    // Only ever needs to run once per mount — re-running on `lang` changes
    // would fight setLang's own cookie write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLang = useCallback((next: Lang) => {
    void loadLanguage(next).then(
      () => {
        setLangState(next);
        document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=${LANG_COOKIE_MAX_AGE}; samesite=lax`;
        // The <html> attributes drive direction and font selection, and React
        // does not own them here — the root layout rendered them on the server.
        document.documentElement.lang = next;
        document.documentElement.dir = dirOf(next);
      },
      // Offline: stay in the language that is already here and readable.
      () => {},
    );
  }, []);

  const t = useCallback<Translate>(
    (key, vars) => {
      const text = textOf(lang, key);
      if (text === undefined && !dictionaryOf(DEFAULT_LANG)) {
        // A key not translated yet: English backs every language, so that it
        // shows real words rather than a dotted path.
        void loadLanguage(DEFAULT_LANG).then(
          () => setEnglish((n) => n + 1),
          () => {},
        );
      }
      return fill(text ?? key, vars);
    },
    // `english` is not read, but text looked up before it arrived is stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lang, english],
  );

  const value = useMemo<I18nValue>(
    () => ({ lang, dir: dirOf(lang), setLang, t }),
    [lang, setLang, t],
  );

  return (
    <I18nContext.Provider value={value}>
      <Gate>{children}</Gate>
    </I18nContext.Provider>
  );
}

/**
 * Usable outside the provider — portals and standalone pages render their own
 * trees — where it falls back to the reader's stored language, not throwing.
 */
export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  const fallback = useMemo<I18nValue>(
    () => ({
      lang: DEFAULT_LANG,
      dir: dirOf(DEFAULT_LANG),
      setLang: () => {},
      t: (key, vars) => translateIn(getStoredLang(), key, vars),
    }),
    [],
  );
  return ctx ?? fallback;
}

/** The common case: `const t = useT();` then `t("nav.students")`. */
export function useT(): Translate {
  return useI18n().t;
}
