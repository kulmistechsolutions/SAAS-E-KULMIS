import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AgentCashInput, PayAgentInput } from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import type { PlatformAdminCtx } from "./platform.types";

const cents = (n: number) => Math.round(n * 100) / 100;

/** What one payment earns: the agreed amount a month, never more than was paid. */
export function commissionFor(rateUsd: number, months: number, paidUsd: number): number {
  return cents(Math.min(rateUsd * months, paidUsd));
}

/**
 * What agents earn.
 *
 * A commission follows money that arrived, and nothing else: a trial, a plan
 * the Super Admin gave away or a payment WaafiPay refused earns nothing. It is
 * worked out here from the payments that succeeded rather than written at the
 * moment of payment, so a fault in this file can never stop a school's payment
 * from opening its school — the next look at the balance catches up.
 */
@Injectable()
export class AgentCommissionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Bring earnings up to date with the payments. Safe to run at any time. */
  async sync(agentId?: string): Promise<void> {
    const schools = await this.prisma.school.findMany({
      where: { agentId: agentId ?? { not: null }, agentSince: { not: null } },
      select: { id: true, name: true, agentId: true, agentSince: true },
    });
    if (schools.length === 0) return;

    const [orders, rates] = await Promise.all([
      this.prisma.subscriptionPaymentOrder.findMany({
        where: {
          status: "SUCCESS",
          OR: schools.map((s) => ({ schoolId: s.id, paidAt: { gte: s.agentSince! } })),
        },
        select: {
          id: true,
          schoolId: true,
          planId: true,
          amount: true,
          billingCycle: true,
          paidAt: true,
          plan: { select: { name: true } },
        },
      }),
      this.prisma.agentRate.findMany({ where: agentId ? { agentId } : {} }),
    ]);
    if (orders.length === 0) return;

    const done = new Set(
      (
        await this.prisma.agentCommission.findMany({
          where: { orderId: { in: orders.map((o) => o.id) } },
          select: { orderId: true },
        })
      ).map((c) => c.orderId),
    );
    const schoolOf = new Map(schools.map((s) => [s.id, s]));
    const rateOf = new Map(rates.map((r) => [`${r.agentId}|${r.planId}`, Number(r.amountUsd)]));

    const data: Prisma.AgentCommissionCreateManyInput[] = [];
    for (const o of orders) {
      const school = schoolOf.get(o.schoolId)!;
      const rate = rateOf.get(`${school.agentId}|${o.planId}`);
      // Nothing agreed for this plan yet. The payment waits and is counted
      // once the two of them agree, rather than being settled at zero.
      if (!rate || done.has(o.id) || !o.paidAt) continue;
      const months = o.billingCycle === "YEARLY" ? 12 : 1;
      data.push({
        agentId: school.agentId!,
        schoolId: school.id,
        schoolName: school.name,
        planName: o.plan.name,
        orderId: o.id,
        months,
        paidUsd: o.amount,
        rateUsd: rate,
        amountUsd: commissionFor(rate, months, Number(o.amount)),
        paidAt: o.paidAt,
      });
    }
    if (data.length > 0) {
      await this.prisma.agentCommission.createMany({ data, skipDuplicates: true });
    }
  }

  /** What is owed now, this month's earnings, and everything so far. */
  async totals(agentIds: string[]) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const where = { agentId: { in: agentIds } };
    const [open, month, all] = await Promise.all([
      this.prisma.agentCommission.groupBy({
        by: ["agentId"],
        where: { ...where, payoutId: null },
        _sum: { amountUsd: true },
        _count: { _all: true },
      }),
      this.prisma.agentCommission.groupBy({
        by: ["agentId"],
        where: { ...where, paidAt: { gte: monthStart } },
        _sum: { amountUsd: true },
      }),
      this.prisma.agentCommission.groupBy({
        by: ["agentId"],
        where,
        _sum: { amountUsd: true },
      }),
    ]);
    const sum = (rows: { agentId: string; _sum: { amountUsd: Prisma.Decimal | null } }[], id: string) =>
      Number(rows.find((r) => r.agentId === id)?._sum.amountUsd ?? 0);
    return new Map(
      agentIds.map((id) => {
        const balance = sum(open, id);
        const earned = sum(all, id);
        return [
          id,
          {
            balance,
            payments: open.find((r) => r.agentId === id)?._count._all ?? 0,
            thisMonth: sum(month, id),
            earned,
            paidOut: cents(earned - balance),
          },
        ];
      }),
    );
  }

  /** Earnings and payouts, newest first, as the agent and the owner both read them. */
  async statement(agentId: string) {
    const [commissions, payouts] = await Promise.all([
      this.prisma.agentCommission.findMany({
        where: { agentId },
        orderBy: [{ paidAt: "desc" }, { id: "desc" }],
        take: 500,
      }),
      this.prisma.agentPayout.findMany({
        where: { agentId },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
    ]);
    return {
      commissions: commissions.map((c) => ({
        id: c.id,
        schoolName: c.schoolName,
        planName: c.planName,
        months: c.months,
        paidUsd: Number(c.paidUsd),
        rateUsd: Number(c.rateUsd),
        amountUsd: Number(c.amountUsd),
        paidAt: c.paidAt,
        note: c.note,
        byHand: c.orderId === null,
        settled: c.payoutId !== null,
      })),
      payouts: payouts.map((p) => ({
        id: p.id,
        amountUsd: Number(p.amountUsd),
        payments: p.payments,
        method: p.method,
        note: p.note,
        paidBy: p.paidByUsername,
        createdAt: p.createdAt,
      })),
    };
  }

  /**
   * The agent has been given their money: settle everything open.
   *
   * The rows are claimed first and added up after, so two clicks cannot pay
   * the same earnings twice; and the sum has to be the one the Super Admin
   * was looking at, or nothing is settled and they are told to look again.
   */
  async pay(agentId: string, dto: PayAgentInput, admin: PlatformAdminCtx) {
    return this.prisma.$transaction(async (tx) => {
      const payout = await tx.agentPayout.create({
        data: {
          agentId,
          amountUsd: 0,
          payments: 0,
          method: dto.method || null,
          note: dto.note || null,
          paidByAdminId: admin.adminId,
          paidByUsername: admin.username,
        },
      });
      const claimed = await tx.agentCommission.updateMany({
        where: { agentId, payoutId: null },
        data: { payoutId: payout.id },
      });
      const { _sum } = await tx.agentCommission.aggregate({
        where: { payoutId: payout.id },
        _sum: { amountUsd: true },
      });
      const amount = Number(_sum.amountUsd ?? 0);
      if (claimed.count === 0 || amount <= 0) {
        throw new BadRequestException("There is no commission to pay.");
      }
      if (cents(amount) !== cents(dto.amountUsd)) {
        throw new ConflictException(
          `The balance is now $${amount.toFixed(2)}. Check it and pay again.`,
        );
      }
      return tx.agentPayout.update({
        where: { id: payout.id },
        data: { amountUsd: amount, payments: claimed.count },
      });
    });
  }

  /** A school paid in cash: the Super Admin writes it down so it earns too. */
  async recordCash(agentId: string, dto: AgentCashInput) {
    const [school, rate] = await Promise.all([
      this.prisma.school.findFirst({
        where: { id: dto.schoolId, agentId },
        select: { id: true, name: true },
      }),
      this.prisma.agentRate.findUnique({
        where: { agentId_planId: { agentId, planId: dto.planId } },
        include: { plan: { select: { name: true } } },
      }),
    ]);
    if (!school) throw new NotFoundException("This school is not one of theirs.");
    if (!rate) throw new BadRequestException("Agree a commission for this plan first.");
    return this.prisma.agentCommission.create({
      data: {
        agentId,
        schoolId: school.id,
        schoolName: school.name,
        planName: rate.plan.name,
        months: dto.months,
        paidUsd: dto.paidUsd,
        rateUsd: rate.amountUsd,
        amountUsd: commissionFor(Number(rate.amountUsd), dto.months, dto.paidUsd),
        paidAt: new Date(),
        note: dto.note || null,
      },
    });
  }

  /** Undo a cash entry made by mistake, while it has not been paid out. */
  async removeCash(agentId: string, id: string) {
    const gone = await this.prisma.agentCommission.deleteMany({
      where: { id, agentId, orderId: null, payoutId: null },
    });
    if (gone.count === 0) {
      throw new ConflictException("Only a cash entry that has not been paid out can be removed.");
    }
    return { success: true };
  }
}
