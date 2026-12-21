import { addClassSubjects, uniqueClassSubjects } from "./class-subject.util";

const slot = (subjectId: string, sectionId: string | null = null) => ({
  academicYearId: "y",
  classId: "g5",
  sectionId,
  subjectId,
});

function fakeTx(existing: ReturnType<typeof slot>[]) {
  const written: unknown[] = [];
  return {
    written,
    tx: {
      classSubject: {
        findMany: () => Promise.resolve(existing),
        createMany: (a: { data: unknown[] }) => {
          written.push(...a.data);
          return Promise.resolve({ count: a.data.length });
        },
      },
    } as never,
  };
}

describe("a class's subject list", () => {
  it("does not gain a second copy when a second teacher takes the subject", async () => {
    const { tx, written } = fakeTx([slot("social")]);
    await addClassSubjects(tx, "s", [slot("social")]);
    expect(written).toEqual([]);
  });

  it("gains only what is missing, once", async () => {
    const { tx, written } = fakeTx([slot("social")]);
    await addClassSubjects(tx, "s", [slot("social"), slot("math"), slot("math")]);
    expect(written).toEqual([{ schoolId: "s", ...slot("math") }]);
  });

  it("keeps a section's own row apart from the whole class's", async () => {
    const { tx, written } = fakeTx([slot("social")]);
    await addClassSubjects(tx, "s", [slot("social", "a")]);
    expect(written).toHaveLength(1);
  });

  it("shows copies already stored only once", () => {
    const rows = [slot("social"), slot("social"), slot("social", "a"), slot("math")];
    expect(uniqueClassSubjects(rows)).toEqual([rows[0], rows[2], rows[3]]);
  });
});
