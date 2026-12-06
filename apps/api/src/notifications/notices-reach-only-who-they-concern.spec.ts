import { NotificationsService } from "./notifications.service";

/** A Prisma stand-in that records what was written and what was asked for. */
function fakePrisma() {
  const created: Record<string, unknown>[] = [];
  let lastWhere: unknown = null;
  const tx = {
    notification: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      },
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
        created.push(...data);
        return { count: data.length };
      },
      findMany: async ({ where }: { where: unknown }) => {
        lastWhere = where;
        return [];
      },
    },
    student: {
      findMany: async () => [
        { id: "s1", parent: { userId: "p1" } },
        { id: "s2", parent: { userId: "p1" } }, // siblings: one parent, one notice
        { id: "s3", parent: { userId: "p2" } },
      ],
    },
    teacherAssignment: {
      findMany: async () => [
        { teacher: { userId: "t1", status: "ACTIVE" } },
        { teacher: { userId: "t1", status: "ACTIVE" } },
        { teacher: { userId: "t2", status: "INACTIVE" } },
      ],
    },
  };
  const prisma = {
    school: {
      findUnique: async () => ({ notificationSettings: null, studentPortalEnabled: true }),
    },
    forTenant: async (_s: string, fn: (t: typeof tx) => unknown) => fn(tx),
  };
  return { prisma, created, where: () => lastWhere };
}

describe("notices reach only the people they concern", () => {
  it("a new registration is office news: one unaddressed row, nobody else", async () => {
    const f = fakePrisma();
    const svc = new NotificationsService(f.prisma as never);
    await svc.notifyEvent("sch", "newStudent", { title: "t", body: "b", type: "NEW_STUDENT" });
    expect(f.created).toHaveLength(1);
    expect(f.created[0]).toMatchObject({ userId: null, parentId: null, studentId: null });
  });

  it("published results reach that class's parents, students and active teachers once each", async () => {
    const f = fakePrisma();
    const svc = new NotificationsService(f.prisma as never);
    await svc.notifyEvent(
      "sch",
      "examPublished",
      { title: "t", body: "b", type: "EXAM_PUBLISHED" },
      { classes: [{ classId: "c1" }], parents: true, students: true, teachers: true },
    );
    const addressed = f.created.slice(1);
    expect(addressed.filter((r) => r.userId === "p1")).toHaveLength(1);
    expect(addressed.filter((r) => r.userId === "p2")).toHaveLength(1);
    expect(addressed.filter((r) => r.studentId).map((r) => r.studentId)).toEqual(["s1", "s2", "s3"]);
    expect(addressed.filter((r) => r.userId === "t1")).toHaveLength(1);
    expect(addressed.some((r) => r.userId === "t2")).toBe(false);
  });

  it("a parent's bell leaves out office news but keeps announcements to all", async () => {
    const f = fakePrisma();
    const svc = new NotificationsService(f.prisma as never);
    await svc.list("sch", "p1", undefined, undefined, "PARENT");
    const broadcast = (f.where() as { OR: Record<string, unknown>[] }).OR.find(
      (o) => o.userId === null,
    );
    expect(broadcast).toMatchObject({ type: { notIn: expect.arrayContaining(["NEW_STUDENT"]) } });
  });

  it("the office still sees it", async () => {
    const f = fakePrisma();
    const svc = new NotificationsService(f.prisma as never);
    await svc.list("sch", "a1", undefined, undefined, "ADMINISTRATOR");
    const broadcast = (f.where() as { OR: Record<string, unknown>[] }).OR.find(
      (o) => o.userId === null,
    );
    expect(broadcast).toEqual({ userId: null, parentId: null, studentId: null });
  });
});
