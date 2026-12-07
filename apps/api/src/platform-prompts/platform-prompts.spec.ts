import { PlatformPromptsService, promptTargets } from "./platform-prompts.service";

const base = {
  id: "p1",
  kind: "QUESTION",
  tone: "INFO",
  display: "MODAL",
  title: "t",
  body: "b",
  choices: ["Yes", "No"],
  allowText: true,
  ctaLabel: null,
  ctaUrl: null,
  pages: [],
  roles: ["ADMINISTRATOR"],
  schoolIds: [] as string[],
  maxViews: 3,
  dismissible: true,
  status: "ACTIVE",
  startsAt: new Date(Date.now() - 1000),
  endsAt: null as Date | null,
};

describe("who a platform message is for", () => {
  it("reaches a school's administrator and its owner, not its teachers", () => {
    expect(promptTargets(base, "s1", "ADMINISTRATOR")).toBe(true);
    expect(promptTargets(base, "s1", "SUPER_ADMINISTRATOR")).toBe(true);
    expect(promptTargets(base, "s1", "TEACHER")).toBe(false);
  });

  it("stays with the schools it was aimed at", () => {
    const p = { ...base, schoolIds: ["s1"] };
    expect(promptTargets(p, "s1", "ADMINISTRATOR")).toBe(true);
    expect(promptTargets(p, "s2", "ADMINISTRATOR")).toBe(false);
  });

  it("is quiet when paused, not yet started or over", () => {
    expect(promptTargets({ ...base, status: "PAUSED" }, "s1", "ADMINISTRATOR")).toBe(false);
    expect(promptTargets({ ...base, startsAt: new Date(Date.now() + 60_000) }, "s1", "ADMINISTRATOR")).toBe(false);
    expect(promptTargets({ ...base, endsAt: new Date(Date.now() - 1) }, "s1", "ADMINISTRATOR")).toBe(false);
  });
});

describe("what a person is still shown", () => {
  function svc(view: Record<string, unknown> | null, answered = false) {
    const tx = {
      platformPromptView: { findMany: async () => (view ? [{ promptId: "p1", ...view }] : []) },
      platformPromptResponse: { findMany: async () => (answered ? [{ promptId: "p1" }] : []) },
    };
    const prisma = {
      platformPrompt: { findMany: async () => [base] },
      forTenant: async (_s: string, fn: (t: typeof tx) => unknown) => fn(tx),
    };
    return new PlatformPromptsService(prisma as never);
  }
  const me = { userId: "u1", schoolId: "s1", role: "ADMINISTRATOR", username: "a", permissionRole: "ADMINISTRATOR" } as never;

  it("shows it until it has been seen as many times as allowed", async () => {
    expect(await svc({ views: 2 }).activeFor(me)).toHaveLength(1);
    expect(await svc({ views: 3 }).activeFor(me)).toHaveLength(0);
  });

  it("stops once closed or answered", async () => {
    expect(await svc({ views: 1, dismissedAt: new Date() }).activeFor(me)).toHaveLength(0);
    expect(await svc(null, true).activeFor(me)).toHaveLength(0);
  });

  it("shows nothing to a platform support session", async () => {
    expect(await svc(null).activeFor({ ...(me as object), impersonatedBy: "owner" } as never)).toHaveLength(0);
  });
});
