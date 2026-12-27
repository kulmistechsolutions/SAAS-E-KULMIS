import { readFileSync } from "fs";
import { join } from "path";
import { transpileModule, ModuleKind, ScriptTarget } from "typescript";
import { saveCardDesignSchema } from "./card-designs.service";

/**
 * The ready-made card templates. A school may open any of them, change it and
 * save it, so what they are drawn with has to pass the server's own checks.
 */
interface El { type: string; field?: string; x: number; y: number; w: number; h: number; src?: string }
interface Style { id: string; name: string; cardType: string; group: string; shape?: "PORTRAIT" | "LANDSCAPE" }
const lib = join(__dirname, "../../../web/src/lib/id-cards");
const load = (name: string, seen: Record<string, unknown> = {}): Record<string, unknown> => {
  const js = transpileModule(readFileSync(join(lib, `${name}.ts`), "utf8"), {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const m = { exports: seen };
  new Function("require", "module", "exports", js)(
    (p: string) => (p.startsWith("./") ? load(p.slice(2)) : require(p)), m, m.exports,
  );
  return m.exports;
};
const presets = load("presets") as unknown as {
  CARD_STYLES: Style[];
  presetDesign: (id: string, o: string, w: number, h: number) => { width: number; height: number; accent: string; elements: El[] };
};
const { renderDesign } = load("elements") as unknown as { renderDesign: (d: unknown, c: unknown) => string };
const drawn = presets.CARD_STYLES.filter((s) => s.shape);
const size = (s: Style): [number, number] => (s.shape === "PORTRAIT" ? [54, 86] : [86, 54]);

describe("the card template gallery", () => {
  it("offers 17 templates beside the ones schools already use, each with its own id", () => {
    expect(drawn).toHaveLength(17);
    expect(new Set(presets.CARD_STYLES.map((s) => s.id)).size).toBe(presets.CARD_STYLES.length);
  });

  it.each(drawn.map((s) => [s.id, s] as const))("%s fits its card and can be saved", (_id, s) => {
    const [w, h] = size(s);
    const d = presets.presetDesign(s.id, s.shape!, w, h);
    for (const e of d.elements) {
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.y).toBeGreaterThanOrEqual(0);
      expect(e.x + e.w).toBeLessThanOrEqual(w + 0.01);
      expect(e.y + e.h).toBeLessThanOrEqual(h + 0.01);
    }
    // An exam's date reaches the card as 2027-01-10; people here write 10/01/2027.
    expect(d.elements.some((e) => e.field === "examDate")).toBe(false);
    const saved = saveCardDesignSchema.parse({
      ...d, designKey: `${s.id}|${s.shape}|${w}x${h}`, styleId: s.id, orientation: s.shape,
    });
    expect(saved.elements).toEqual(JSON.parse(JSON.stringify(d.elements)));
  });

  it("recolours the picture with the card, and never leaves a placeholder in it", () => {
    for (const s of drawn) {
      const [w, h] = size(s);
      const html = renderDesign(presets.presetDesign(s.id, s.shape!, w, h), { schoolName: "Test", accent: "#123456" });
      expect(html).not.toMatch(/ACCENTHEX|DARKHEX/);
    }
  });
});
