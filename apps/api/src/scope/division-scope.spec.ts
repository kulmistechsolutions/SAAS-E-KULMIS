import { planPromotions } from "@ekulmis/shared";
import type { PrismaService } from "../prisma/prisma.service";
import { classWhere } from "../reports/class-where";
import { ScopeService } from "./scope.service";

/**
 * A school run as several divisions ("waaxyo"), seen one at a time.
 *
 * The mistake worth guarding against is the same one scope.spec.ts guards:
 * a division with no classes must show nothing. Read as "no filter", it would
 * show the whole school under that division's name — and on the SMS page, text
 * every parent in it.
 */
const CLASSES = [
  { id: "g1", divisionId: "school" },
  { id: "g2", divisionId: "school" },
  { id: "q1", divisionId: "quran" },
  { id: "x1", divisionId: null },
];

const service = new ScopeService({
  forTenant: (_schoolId: string, fn: (tx: unknown) => unknown) =>
    Promise.resolve(
      fn({
        class: {
          findMany: ({ where }: { where: { divisionId: string } }) =>
            Promise.resolve(CLASSES.filter((c) => c.divisionId === where.divisionId)),
        },
      }),
    ),
} as unknown as PrismaService);

describe("one division of a school", () => {
  it("is not a limit when none was chosen", async () => {
    await expect(service.divisionClassIds("sch", undefined)).resolves.toBeNull();
    await expect(service.divisionClassIds("sch", "")).resolves.toBeNull();
  });

  it("is its own classes and no other", async () => {
    await expect(service.divisionClassIds("sch", "school")).resolves.toEqual(["g1", "g2"]);
  });

  it("shows nothing when it has no classes, never the whole school", async () => {
    await expect(service.divisionClassIds("sch", "another-schools")).resolves.toEqual([]);
  });

  it("never widens what a person was already allowed to see", () => {
    expect(service.bothScopes(["g1", "q1"], ["g1", "g2"])).toEqual(["g1"]);
    expect(service.bothScopes([], ["g1"])).toEqual([]);
    expect(service.bothScopes(["g1"], [])).toEqual([]);
    expect(service.bothScopes(null, ["q1"])).toEqual(["q1"]);
    expect(service.bothScopes(["g1"], null)).toEqual(["g1"]);
    expect(service.bothScopes(null, null)).toBeNull();
  });

  it("narrows a report together with the class chosen", () => {
    expect(classWhere({})).toEqual({});
    expect(classWhere({ className: "Grade 1", divisionId: "school" })).toEqual({
      class: { name: "Grade 1", divisionId: "school" },
    });
  });
});

describe("promoting a school with two ladders", () => {
  const school = ["Grade 1", "Grade 2"];
  const quran = ["Quraan 1", "Quraan 2"];
  const plan = planPromotions({
    students: [
      { id: "a", className: "Grade 1", eligible: true },
      { id: "b", className: "Grade 2", eligible: true },
      { id: "c", className: "Quraan 1", eligible: true },
    ],
    orderedClasses: [...school, ...quran],
    ladderFor: (name) => (quran.includes(name) ? quran : school),
  });

  it("keeps each student inside their own division", () => {
    expect(plan.actions).toEqual([
      { studentId: "a", action: "PROMOTE", toClassName: "Grade 2" },
      // The top of the primary school, not the way into Quraan 1.
      { studentId: "b", action: "GRADUATE" },
      { studentId: "c", action: "PROMOTE", toClassName: "Quraan 2" },
    ]);
  });
});
