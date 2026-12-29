import { readFileSync } from "node:fs";
import { join } from "node:path";

type Group = { key: string; classId: string; sectionId: string | null };
// Required, not imported: an import from outside `src` fails the API's build.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { splitMonthSetup } = require("../../../web/src/lib/fees/month-setup") as {
  splitMonthSetup: (
    classIds: string[],
    groups: Group[],
    excluded: ReadonlySet<string>,
  ) => { wholeClasses: string[]; sections: Group[]; withoutSection: Group[] };
};

const g = (classId: string, sectionId: string | null = null) => ({
  key: `${classId}:${sectionId ?? ""}`,
  classId,
  sectionId,
});

describe("setting up the next month", () => {
  it("bills every class the school has, even one whose students had not loaded", () => {
    const r = splitMonthSetup(["g1", "g2", "g3"], [g("g1", "a"), g("g1", "b")], new Set());
    expect(r).toEqual({ wholeClasses: ["g1", "g2", "g3"], sections: [], withoutSection: [] });
  });

  it("leaves out an unticked class", () => {
    const r = splitMonthSetup(["g1", "g2"], [g("g1"), g("g2")], new Set(["g2:"]));
    expect(r.wholeClasses).toEqual(["g1"]);
    expect(r.sections).toEqual([]);
  });

  it("bills one section when the other is on a break", () => {
    const r = splitMonthSetup(["g1"], [g("g1", "a"), g("g1", "b")], new Set(["g1:b"]));
    expect(r.wholeClasses).toEqual([]);
    expect(r.sections.map((s) => s.sectionId)).toEqual(["a"]);
  });

  it("never bills an unticked section through students who have none", () => {
    const r = splitMonthSetup(["g1"], [g("g1"), g("g1", "b")], new Set(["g1:b"]));
    expect(r.wholeClasses).toEqual([]);
    expect(r.sections).toEqual([]);
    expect(r.withoutSection).toHaveLength(1);
  });
});

describe("the school year of the fee screens", () => {
  const store = readFileSync(join(__dirname, "../../../web/src/lib/fees/store.ts"), "utf8");

  it("is read after the fees have loaded, and filled in when it comes later", () => {
    const refresh = store.slice(store.indexOf("export async function refreshFees"));
    expect(refresh.indexOf("await Promise.all")).toBeLessThan(
      refresh.indexOf("const academicYear = activeAcademicYear()"),
    );
    expect(store).toContain("subscribeAcademics(fillInYear)");
  });
});
