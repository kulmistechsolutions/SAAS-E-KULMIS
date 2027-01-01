import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type {
  AgentCashInput,
  CreateAgentInput,
  CreateSchoolInput,
  PayAgentInput,
  UpdateAgentInput,
} from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { hashPassword, verifyPassword } from "../auth/password.util";
import { SubscriptionsService } from "../subscriptions/subscriptions.service";
import { SchoolsService } from "./schools.service";
import { AgentCommissionsService } from "./agent-commissions.service";
import type { PlatformAdminCtx } from "./platform.types";

type SchoolState = "ACTIVE" | "TRIAL" | "EXPIRED" | "SUSPENDED";

/** Users of the console who register schools, what they may do and see. */
@Injectable()
export class AgentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schools: SchoolsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly commissions: AgentCommissionsService,
  ) {}

  // ── For the Super Admin ─────────────────────────────────────────────────

  async list() {
    await this.commissions.sync();
    const agents = await this.prisma.platformAdmin.findMany({
      where: { role: "AGENT" },
      orderBy: { name: "asc" },
      select: { id: true, username: true, name: true, phone: true, isActive: true, createdAt: true },
    });
    const ids = agents.map((a) => a.id);
    const [totals, schools] = await Promise.all([
      this.commissions.totals(ids),
      this.schoolRows({ agentId: { in: ids } }),
    ]);
    return agents.map((a) => {
      const own = schools.filter((s) => s.agentId === a.id);
      return {
        ...a,
        schools: own.length,
        activeSchools: own.filter((s) => s.state === "ACTIVE").length,
        ...totals.get(a.id)!,
      };
    });
  }

  async detail(id: string) {
    const agent = await this.mustBeAgent(id);
    await this.commissions.sync(id);
    const [rates, schools, totals, statement] = await Promise.all([
      this.prisma.agentRate.findMany({ where: { agentId: id } }),
      this.schoolRows({ agentId: id }),
      this.commissions.totals([id]),
      this.commissions.statement(id),
    ]);
    return {
      agent,
      rates: rates.map((r) => ({ planId: r.planId, amountUsd: Number(r.amountUsd) })),
      schools,
      totals: totals.get(id)!,
      ...statement,
    };
  }

  async create(dto: CreateAgentInput, admin: PlatformAdminCtx) {
    const passwordHash = await hashPassword(dto.password);
    try {
      const agent = await this.prisma.platformAdmin.create({
        data: {
          username: dto.username,
          name: dto.name,
          phone: dto.phone || null,
          passwordHash,
          role: "AGENT",
          permissions: dto.permissions,
          rates: { create: dto.rates.filter((r) => r.amountUsd > 0) },
        },
        select: { id: true, username: true, name: true },
      });
      await this.audit(admin, "AGENT_CREATED", {
        agent: agent.username,
        permissions: dto.permissions,
        rates: dto.rates,
      });
      return agent;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new ConflictException("That username is already taken.");
      }
      throw e;
    }
  }

  async update(id: string, dto: UpdateAgentInput, admin: PlatformAdminCtx) {
    const before = await this.mustBeAgent(id);
    // What was already paid keeps the amount agreed when it was paid.
    if (dto.rates) await this.commissions.sync(id);
    const passwordHash = dto.password ? await hashPassword(dto.password) : undefined;
    await this.prisma.$transaction(async (tx) => {
      await tx.platformAdmin.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.phone !== undefined && { phone: dto.phone || null }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
          ...(dto.permissions !== undefined && { permissions: dto.permissions }),
          ...(passwordHash && { passwordHash }),
        },
      });
      for (const r of dto.rates ?? []) {
        if (r.amountUsd > 0) {
          await tx.agentRate.upsert({
            where: { agentId_planId: { agentId: id, planId: r.planId } },
            create: { agentId: id, ...r },
            update: { amountUsd: r.amountUsd },
          });
        } else {
          await tx.agentRate.deleteMany({ where: { agentId: id, planId: r.planId } });
        }
      }
      if (passwordHash || dto.isActive === false) await this.signOut(tx, id);
    });
    const { password, ...shown } = dto;
    await this.audit(admin, "AGENT_UPDATED", {
      agent: before.username,
      ...shown,
      ...(password && { passwordChanged: true }),
    });
    return this.mustBeAgent(id);
  }

  /** Schools with nobody, and whose each of the others is — to hand one over. */
  async assignableSchools() {
    const rows = await this.prisma.school.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        subdomain: true,
        agent: { select: { id: true, name: true } },
      },
    });
    return rows;
  }

  /** Give an agent a school, or take it back with null. Counts from now on. */
  async setSchoolAgent(schoolId: string, agentId: string | null, admin: PlatformAdminCtx) {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { id: true, name: true, agentId: true },
    });
    if (!school) throw new NotFoundException("School not found");
    if (agentId) await this.mustBeAgent(agentId);
    if (school.agentId === agentId) return { success: true };
    // Whoever had it keeps what it has earned them until this moment.
    if (school.agentId) await this.commissions.sync(school.agentId);
    await this.prisma.school.update({
      where: { id: schoolId },
      data: { agentId, agentSince: agentId ? new Date() : null },
    });
    await this.audit(admin, "AGENT_SCHOOL", { school: school.name, from: school.agentId, to: agentId }, schoolId);
    return { success: true };
  }

  async pay(id: string, dto: PayAgentInput, admin: PlatformAdminCtx) {
    const agent = await this.mustBeAgent(id);
    await this.commissions.sync(id);
    const payout = await this.commissions.pay(id, dto, admin);
    await this.audit(admin, "AGENT_PAID", { agent: agent.username, amountUsd: Number(payout.amountUsd) });
    return { id: payout.id, amountUsd: Number(payout.amountUsd), payments: payout.payments };
  }

  async recordCash(id: string, dto: AgentCashInput, admin: PlatformAdminCtx) {
    const agent = await this.mustBeAgent(id);
    const row = await this.commissions.recordCash(id, dto);
    await this.audit(admin, "AGENT_CASH", { agent: agent.username, ...dto }, dto.schoolId);
    return { id: row.id, amountUsd: Number(row.amountUsd) };
  }

  async removeCash(id: string, commissionId: string, admin: PlatformAdminCtx) {
    const agent = await this.mustBeAgent(id);
    const res = await this.commissions.removeCash(id, commissionId);
    await this.audit(admin, "AGENT_CASH_REMOVED", { agent: agent.username, commissionId });
    return res;
  }

  // ── For the agent ───────────────────────────────────────────────────────

  /** Everything on the agent's own pages. */
  async overview(me: PlatformAdminCtx) {
    await this.commissions.sync(me.adminId);
    const viewAll = !!me.permissions?.includes("schools.viewAll");
    const [schools, totals, statement, rates, plans] = await Promise.all([
      this.schoolRows(viewAll ? {} : { agentId: me.adminId }),
      this.commissions.totals([me.adminId]),
      this.commissions.statement(me.adminId),
      this.prisma.agentRate.findMany({ where: { agentId: me.adminId } }),
      this.prisma.subscriptionPlan.findMany({
        where: { isActive: true },
        orderBy: { priceUsd: "asc" },
        select: { id: true, name: true, priceUsd: true, maxStudents: true, durationDays: true },
      }),
    ]);
    const rateOf = new Map(rates.map((r) => [r.planId, Number(r.amountUsd)]));
    return {
      permissions: me.permissions ?? [],
      totals: totals.get(me.adminId)!,
      // Another agent's name is not this one's business.
      schools: schools.map(({ agentId, ...s }) => ({ ...s, mine: agentId === me.adminId })),
      plans: plans.map((p) => ({
        ...p,
        priceUsd: p.priceUsd === null ? null : Number(p.priceUsd),
        commissionUsd: rateOf.get(p.id) ?? 0,
      })),
      ...statement,
    };
  }

  async createSchool(me: PlatformAdminCtx, dto: CreateSchoolInput) {
    const res = await this.schools.create(dto, me.adminId);
    await this.audit(me, "AGENT_SCHOOL_CREATED", { school: res.school.name, subdomain: res.school.subdomain }, res.school.id);
    return res;
  }

  /**
   * Open a plan for a school of their own.
   *
   * For the plan's usual term only, and only when none is running: giving a
   * plan starts its days again from today, which would take away days a
   * school has already paid for. No money arrives, so it earns nothing.
   */
  async assignPlan(me: PlatformAdminCtx, schoolId: string, planId: string) {
    const school = await this.prisma.school.findFirst({
      where: { id: schoolId, agentId: me.adminId },
      select: { id: true },
    });
    if (!school) throw new ForbiddenException("This school is not one of yours.");
    const current = await this.prisma.schoolSubscription.findUnique({ where: { schoolId } });
    if (current && current.status === "ACTIVE" && current.endDate > new Date()) {
      throw new ConflictException("This school already has a plan that is still running.");
    }
    await this.subscriptions.assignSubscription(schoolId, { planId }, me);
    return { success: true };
  }

  async changePassword(me: PlatformAdminCtx, current: string, next: string) {
    const row = await this.prisma.platformAdmin.findUniqueOrThrow({ where: { id: me.adminId } });
    if (!(await verifyPassword(current, row.passwordHash))) {
      throw new ForbiddenException("The current password is not right.");
    }
    const passwordHash = await hashPassword(next);
    await this.prisma.$transaction(async (tx) => {
      await tx.platformAdmin.update({ where: { id: me.adminId }, data: { passwordHash } });
      await this.signOut(tx, me.adminId);
    });
    await this.audit(me, "AGENT_PASSWORD", {});
    return { success: true };
  }

  // ── Shared ──────────────────────────────────────────────────────────────

  private async schoolRows(where: Prisma.SchoolWhereInput) {
    const schools = await this.prisma.school.findMany({
      where,
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        createdAt: true,
        trialEndsAt: true,
        agentId: true,
      },
    });
    const ids = schools.map((s) => s.id);
    if (ids.length === 0) return [];
    const [subs, students, paid] = await Promise.all([
      this.prisma.schoolSubscription.findMany({
        where: { schoolId: { in: ids } },
        select: { schoolId: true, status: true, endDate: true, plan: { select: { name: true } } },
      }),
      this.prisma.student.groupBy({
        by: ["schoolId"],
        where: { schoolId: { in: ids }, status: "ACTIVE" },
        _count: { _all: true },
      }),
      this.prisma.subscriptionPaymentOrder.groupBy({
        by: ["schoolId"],
        where: { schoolId: { in: ids }, status: "SUCCESS" },
        _max: { paidAt: true },
      }),
    ]);
    const now = new Date();
    return schools.map(({ status, ...s }) => {
      const sub = subs.find((x) => x.schoolId === s.id);
      const running = !!sub && sub.status === "ACTIVE" && sub.endDate > now;
      const state: SchoolState =
        status === "SUSPENDED"
          ? "SUSPENDED"
          : running
            ? "ACTIVE"
            : s.trialEndsAt && s.trialEndsAt > now
              ? "TRIAL"
              : "EXPIRED";
      return {
        ...s,
        state,
        planName: sub?.plan.name ?? null,
        endsAt: state === "TRIAL" ? s.trialEndsAt : (sub?.endDate ?? null),
        students: students.find((x) => x.schoolId === s.id)?._count._all ?? 0,
        lastPaidAt: paid.find((x) => x.schoolId === s.id)?._max.paidAt ?? null,
      };
    });
  }

  private async mustBeAgent(id: string) {
    const agent = await this.prisma.platformAdmin.findFirst({
      where: { id, role: "AGENT" },
      select: {
        id: true,
        username: true,
        name: true,
        phone: true,
        isActive: true,
        permissions: true,
        createdAt: true,
      },
    });
    if (!agent) throw new NotFoundException("User not found");
    return agent;
  }

  private signOut(tx: Prisma.TransactionClient, adminId: string) {
    return tx.platformRefreshToken.updateMany({
      where: { adminId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async audit(admin: PlatformAdminCtx, action: string, newValue: object, schoolId?: string) {
    await this.prisma.platformAuditLog.create({
      data: {
        adminId: admin.adminId,
        username: admin.username,
        module: "agents",
        action,
        schoolId: schoolId ?? null,
        newValue: newValue as Prisma.InputJsonValue,
      },
    });
  }
}
