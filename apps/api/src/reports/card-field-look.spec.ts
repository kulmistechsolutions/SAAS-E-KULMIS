import { readFileSync } from "fs";
import { join } from "path";
import { transpileModule, ModuleKind, ScriptTarget } from "typescript";
import { saveCardDesignSchema } from "./card-designs.service";

/**
 * Darul-Furqan's exam card reads "Grade: (8)", as its Section does. A field
 * could only print the class's whole name, so the brackets were typed as text
 * beside it and never met the number.
 */
type El = Record<string, unknown>;
const elements = (() => {
  const file = join(__dirname, "../../../web/src/lib/id-cards/elements.ts");
  const js = transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const m = { exports: {} as Record<string, (...a: unknown[]) => string> };
  new Function("require", "module", "exports", js)(
    (p: string) => (p === "@ekulmis/shared" ? require("@ekulmis/shared") : { darken: (c: string) => c }),
    m,
    m.exports,
  );
  return m.exports;
})();
const card = { className: "Grade 8", section: "A", divisionName: "", studentName: "Hodan" };
const text = (el: El, c: El = card) => elements.fieldText!({ type: "field", ...el }, c);

describe("how a field is written on a card", () => {
  it("prints as before when no look was chosen", () => {
    expect(text({ field: "className" })).toBe("Grade 8");
    expect(text({ field: "section" })).toBe("A");
  });
  it("prints the number alone, or in brackets", () => {
    expect(text({ field: "className", short: true })).toBe("8");
    expect(text({ field: "className", short: true, before: "Grade: (", after: ")" })).toBe("Grade: (8)");
    expect(text({ field: "section", before: "(", after: ")" })).toBe("(A)");
  });
  it("shortens names that are not a number, and a division's own class", () => {
    expect(text({ field: "className", short: true }, { ...card, className: "Grade KG" })).toBe("KG");
    expect(text({ field: "className", short: true }, { ...card, className: "KG" })).toBe("KG");
    expect(text({ field: "className", short: true }, { ...card, className: "Grade 1 (TQ)", divisionName: "TQ" })).toBe("1");
  });
  it("leaves room between empty brackets to write in", () => {
    expect(text({ field: "section", before: "(", after: ")" }, { ...card, section: "" })).toBe("(\u00a0\u00a0\u00a0)");
    expect(text({ field: "section" }, { ...card, section: "" })).toBe("");
  });
  it("shortens the class only", () => {
    expect(text({ field: "studentName", short: true }, { ...card, studentName: "Hodan Cali" })).toBe("Hodan Cali");
  });
  it("is kept when the design is saved", () => {
    const el = { id: "g", type: "field", x: 1, y: 1, w: 20, h: 5, field: "className", short: true, before: "Grade: (", after: ")" };
    const r = saveCardDesignSchema.parse({
      designKey: "exam-entry|LANDSCAPE|86x54", styleId: "exam-entry", orientation: "LANDSCAPE",
      accent: "#1d7fc4", width: 86, height: 54, elements: [el],
    });
    expect(r.elements[0]).toEqual(el);
  });
});
