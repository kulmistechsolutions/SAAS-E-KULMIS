import { whereStudentCode } from "./student-code";

/** Alfurqan went from MDFS0001 to DFS0001 with the old cards still in use. */
const tx = (rows: { id: string; code: string; altCode?: string }[]) =>
  ({
    student: {
      findFirst: async ({ where }: { where: { code?: string; altCode?: string } }) =>
        rows.find((r) => (where.code ? r.code === where.code : r.altCode === where.altCode)) ?? null,
    },
  }) as never;
const rows = [
  { id: "a", code: "DFS0001", altCode: "MDFS0001" },
  { id: "b", code: "DFS0002", altCode: "DFS0001" },
];

describe("finding a student by a typed ID", () => {
  it("takes the ID in use, before anybody's old one", async () => {
    expect(await whereStudentCode(tx(rows), " DFS0001 ")).toEqual({ id: "a" });
  });
  it("still takes the ID on a card printed before the change", async () => {
    expect(await whereStudentCode(tx(rows), "MDFS0001")).toEqual({ id: "a" });
  });
  it("finds nobody for an ID that was never given", async () => {
    expect(await whereStudentCode(tx(rows), "XYZ1")).toEqual({ code: "XYZ1" });
  });
});
