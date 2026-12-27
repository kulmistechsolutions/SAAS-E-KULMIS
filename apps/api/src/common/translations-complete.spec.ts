import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as ts from "typescript";

/**
 * Somali and Arabic must have every key English has.
 *
 * Each language is downloaded on its own, so a key missing from one of them
 * makes the page fetch the whole English dictionary to show a single label —
 * and shows it in English. Seventy had gone missing without anybody noticing.
 */
const DIR = join(__dirname, "../../../web/src/lib/i18n/dictionaries");

type Tree = { [key: string]: string | Tree };

function load(file: string, cache = new Map<string, Record<string, unknown>>()): Record<string, unknown> {
  const seen = cache.get(file);
  if (seen) return seen;
  const mod = { exports: {} as Record<string, unknown> };
  cache.set(file, mod.exports);
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("module", "exports", "require", js)(mod, mod.exports, (id: string) =>
    load(join(dirname(file), `${id}.ts`), cache),
  );
  return mod.exports;
}

function keys(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === "string" ? [prefix + k] : keys(v, `${prefix}${k}.`),
  );
}

const dictionary = (lang: string) => load(join(DIR, `${lang}.ts`))[lang] as Tree;

describe("translations", () => {
  const english = keys(dictionary("en"));

  it("reads the English dictionary", () => {
    expect(english.length).toBeGreaterThan(5000);
  });

  it.each(["so", "ar"])("%s has every key", (lang) => {
    const have = new Set(keys(dictionary(lang)));
    expect(english.filter((k) => !have.has(k))).toEqual([]);
  });
});
