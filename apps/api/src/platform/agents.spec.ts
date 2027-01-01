import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { agentCreateSchoolSchema, createAgentSchema, updateAgentSchema } from "@ekulmis/shared";
import { AgentPortalController } from "./agent-portal.controller";
import { AgentCommissionsService, commissionFor } from "./agent-commissions.service";
import { PlatformGuard } from "./platform.guard";
import { SchoolsController } from "./schools.controller";

const jwt = new JwtService({ secret: "test-only" });
const agentRow = { role: "AGENT", isActive: true, permissions: ["schools.create"] };

async function enter(controller: unknown, handler: unknown, payload: object, row: object | null = agentRow) {
  const req: Record<string, unknown> = { headers: { authorization: `Bearer ${jwt.sign(payload)}` } };
  const prisma = { platformAdmin: { findUnique: async () => row } };
  await new PlatformGuard(jwt, new Reflector(), prisma as never).canActivate({
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => req }),
  } as never);
  return req.platformAdmin as { role: string; permissions?: string[] };
}

const agent = { sub: "a1", platform: true, username: "axmed", role: "AGENT" };
const portal = AgentPortalController.prototype;
const schools = SchoolsController.prototype;

describe("an agent in the platform console", () => {
  it("is refused every route of the Super Admin's", async () => {
    for (const handler of [schools.findAll, schools.remove, schools.create]) {
      await expect(enter(SchoolsController, handler, agent)).rejects.toThrow(/Super Admin only/);
    }
  });

  it("opens their own page, and registers schools when allowed", async () => {
    expect((await enter(AgentPortalController, portal.overview, agent)).role).toBe("AGENT");
    await expect(enter(AgentPortalController, portal.createSchool, agent)).resolves.toBeTruthy();
    await expect(enter(AgentPortalController, portal.assignPlan, agent)).rejects.toThrow(/not allowed/);
  });

  it("is stopped at once when the account is closed, whatever the token says", async () => {
    await expect(
      enter(AgentPortalController, portal.overview, agent, { ...agentRow, isActive: false }),
    ).rejects.toThrow(/closed/);
    await expect(enter(AgentPortalController, portal.overview, agent, null)).rejects.toThrow(/closed/);
  });

  it("and a role nobody defined is not taken for the Super Admin", async () => {
    await expect(
      enter(SchoolsController, schools.findAll, { ...agent, role: "SOMETHING" }),
    ).rejects.toThrow(/Not a platform token/);
    expect((await enter(SchoolsController, schools.findAll, { ...agent, role: "SUPER_ADMIN" })).role).toBe("SUPER_ADMIN");
  });

  it("is let in nowhere but their own controller and /me", () => {
    const src = join(__dirname, "..");
    const open = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".controller.ts"))
      .filter((f) => readFileSync(join(src, f), "utf8").includes("@AgentRoute("))
      .map((f) => f.replace(/\\/g, "/"))
      .sort();
    expect(open).toEqual(["platform/agent-portal.controller.ts", "platform/platform-auth.controller.ts"]);
  });
});

describe("what an agent may be given", () => {
  it("only known permissions, and never a role", () => {
    const base = { name: "Axmed Cali", username: "axmed", password: "12345678" };
    expect(createAgentSchema.safeParse({ ...base, permissions: ["schools.delete"] }).success).toBe(false);
    expect(createAgentSchema.parse({ ...base, role: "SUPER_ADMIN" })).not.toHaveProperty("role");
    expect(updateAgentSchema.parse({ role: "SUPER_ADMIN" })).not.toHaveProperty("role");
  });

  it("a week of trial at most for a school they register", () => {
    const school = { name: "X", subdomain: "xx", adminUsername: "admin", adminPassword: "12345678" };
    expect(agentCreateSchoolSchema.safeParse({ ...school, trialDays: 7 }).success).toBe(true);
    expect(agentCreateSchoolSchema.safeParse({ ...school, trialDays: 30 }).success).toBe(false);
  });
});

describe("a commission", () => {
  it("is the agreed amount for each month paid, never more than was paid", () => {
    expect(commissionFor(2, 1, 5)).toBe(2);
    expect(commissionFor(2, 12, 60)).toBe(24);
    expect(commissionFor(2, 1, 0.1)).toBe(0.1);
    expect(commissionFor(0.1, 3, 5)).toBe(0.3);
  });

  it("comes only from payments that arrived since the school was theirs, at the agreed rate", async () => {
    const since = new Date("2027-01-01");
    let where: unknown;
    let written: { orderId: string; amountUsd: number }[] = [];
    const order = (id: string, planId = "basic", billingCycle = "MONTHLY", amount = 5) => ({
      id, schoolId: "s1", planId, amount, billingCycle, paidAt: since, plan: { name: planId },
    });
    const prisma = {
      school: { findMany: async () => [{ id: "s1", name: "S", agentId: "a1", agentSince: since }] },
      subscriptionPaymentOrder: {
        findMany: async (q: { where: unknown }) => {
          where = q.where;
          return [order("o1"), order("o2"), order("o3", "basic", "YEARLY", 60), order("o4", "pro")];
        },
      },
      agentRate: { findMany: async () => [{ agentId: "a1", planId: "basic", amountUsd: 2 }] },
      agentCommission: {
        findMany: async () => [{ orderId: "o1" }],
        createMany: async (q: { data: typeof written; skipDuplicates: boolean }) => {
          expect(q.skipDuplicates).toBe(true);
          written = q.data;
        },
      },
    };
    await new AgentCommissionsService(prisma as never).sync("a1");
    expect(where).toEqual({ status: "SUCCESS", OR: [{ schoolId: "s1", paidAt: { gte: since } }] });
    // o1 was counted before, and nothing is agreed for the other plan.
    expect(written.map((w) => [w.orderId, w.amountUsd])).toEqual([["o2", 2], ["o3", 24]]);
  });
});

describe("the agents' tables", () => {
  const sql = readFileSync(
    join(__dirname, "../../prisma/migrations/20270101180000_platform_agents/migration.sql"),
    "utf8",
  );
  it("are closed to every school's session, and a payment earns once", () => {
    expect(sql).toContain("REVOKE ALL ON %I FROM app_user");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain('CREATE UNIQUE INDEX "agent_commissions_orderId_key"');
  });
});
