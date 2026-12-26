import { classNameInDivision, plainClassName, resolveClassName } from "@ekulmis/shared";
import { ClassStructureService } from "../academics/class-structure.service";
import { DivisionsService } from "./divisions.service";
import { PromotionsService } from "../promotions/promotions.service";

/**
 * A school whose HQ has a Grade 1 could not give its second division one: "A
 * class with this name already exists". Each division now has its own, kept
 * under a name of its own so the two never read as one class.
 */
const HQ = { id: "hq", name: "HQ" };
const TQ = { id: "tq", name: "TQ" };
const c = (id: string, name: string, divisionId: string | null, academicYearId = "y2") => ({
  id,
  name,
  divisionId,
  academicYearId,
});
const resolve = (name: string, division: typeof HQ | null, classes: ReturnType<typeof c>[], editing?: { id: string; name: string }) =>
  resolveClassName({ name, academicYearId: "y2", division, classes, editing });

describe("a class name in a division", () => {
  const hq = [c("1", "Grade 1", "hq")];

  it("gives the second division its own", () => {
    expect(resolve("GRADE 1", TQ, hq)).toEqual({ name: "Grade 1 (TQ)", taken: false });
  });
  it("still refuses the same class twice in one division", () => {
    expect(resolve("grade 1", HQ, hq).taken).toBe(true);
    expect(resolve("Grade 1", TQ, [...hq, c("2", "Grade 1 (TQ)", "tq")]).taken).toBe(true);
    expect(resolve("Grade 1 (TQ)", TQ, [...hq, c("2", "Grade 1 (TQ)", "tq")]).taken).toBe(true);
  });
  it("leaves a name nobody else has as it was typed", () => {
    expect(resolve("Juz Amma", TQ, hq)).toEqual({ name: "Juz Amma", taken: false });
  });
  it("counts another year's class, whose name is that division's", () => {
    expect(resolve("Grade 1", TQ, [c("1", "Grade 1", "hq", "y1")]).name).toBe("Grade 1 (TQ)");
    expect(resolve("Grade 1", HQ, [c("1", "Grade 1", "hq", "y1")]).name).toBe("Grade 1");
  });
  it("is as before in a school without divisions", () => {
    expect(resolve("Grade 1", null, [c("1", "Grade 1", null)]).taken).toBe(true);
    expect(resolve("Grade 2", null, [c("1", "Grade 1", null)])).toEqual({ name: "Grade 2", taken: false });
  });
  it("saves an edited class back under the name it has", () => {
    const all = [...hq, c("2", "Grade 1 (TQ)", "tq")];
    expect(resolve("Grade 1", TQ, all, all[1])).toEqual({ name: "Grade 1 (TQ)", taken: false });
    expect(resolve("Grade 1", HQ, [...all, c("0", "Grade 1", "hq", "y1")], all[0]).name).toBe("Grade 1");
  });
  it("moves a class between divisions without renaming it for its own past years", () => {
    const own = [c("0", "Grade 1", "hq", "y1"), ...hq];
    expect(resolve("Grade 1", TQ, own, hq[0]).name).toBe("Grade 1");
  });
  it("adds and takes off the division once", () => {
    expect(classNameInDivision("Grade 1 (tq)", "TQ")).toBe("Grade 1 (tq)");
    expect(plainClassName("Grade 1 (Waax 2)", "Waax 2")).toBe("Grade 1");
    expect(plainClassName("Grade 1 (A)", "TQ")).toBe("Grade 1 (A)");
  });
});

const prismaOf = (tx: unknown) => ({ forTenant: (_: string, fn: (t: unknown) => unknown) => Promise.resolve(fn(tx)) });

describe("what follows from it", () => {
  it("never clears away a division's classes for being more than twelve", async () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, orderIndex: i + 1, divisionId: "hq" })),
      { id: "tq1", orderIndex: 1, divisionId: "tq" },
      { id: "spare", orderIndex: 3, divisionId: null },
    ].map((r) => ({ ...r, _count: { students: 0, sections: 0 } }));
    const gone: string[] = [];
    const tx = {
      class: {
        findMany: async () => rows,
        delete: async ({ where }: { where: { id: string } }) => gone.push(where.id),
      },
      section: { deleteMany: async () => ({}) },
    };
    const service = new ClassStructureService(prismaOf(tx) as never);
    await (service as never as { removeExcessClassesInTx: (...a: unknown[]) => Promise<unknown> })
      .removeExcessClassesInTx(tx, "s", "y2");
    expect(gone).toEqual(["spare"]);
  });

  it("promotes up the division's own ladder", async () => {
    const rung = (id: string, divisionId: string | null) => ({ id, divisionId, orderIndex: 0, stageId: null });
    const next = async (rows: unknown[]) => {
      const service = Object.create(PromotionsService.prototype);
      return Object.fromEntries(
        (await service.loadLadder({ class: { findMany: async () => rows } }, "y2")).nextOf,
      );
    };
    expect(await next([rung("h1", "hq"), rung("t1", "tq"), rung("h2", "hq"), rung("t2", "tq")])).toEqual({ h1: "h2", t1: "t2" });
    // One division, or none, climbs as it always did.
    expect(await next([rung("a", null), rung("b", "hq"), rung("c", null)])).toEqual({ a: "b", b: "c" });
  });

  it("renames the classes with their division", async () => {
    const names: Record<string, string> = { "1": "Grade 1 (TQ)", "2": "Juz Amma" };
    const tx = {
      schoolDivision: { findFirst: async () => TQ, update: async () => TQ },
      class: {
        findMany: async () => Object.entries(names).map(([id, name]) => ({ id, name })),
        update: async (a: { where: { id: string }; data: { name: string } }) => { names[a.where.id] = a.data.name; },
      },
    };
    await new DivisionsService(prismaOf(tx) as never).update("s", "tq", { name: "Quran" });
    expect(names).toEqual({ "1": "Grade 1 (Quran)", "2": "Juz Amma" });
  });
});
