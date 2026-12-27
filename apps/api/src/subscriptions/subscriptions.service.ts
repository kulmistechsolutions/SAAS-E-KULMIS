import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import type {
  AssignSchoolSubscriptionInput,
  CreateSubscriptionPlanInput,
  CustomDurationInput,
  PreviewSubscriptionExtendInput,
  PurchaseSubscriptionExtendInput,
  PurchaseSubscriptionPlanInput,
  SubscriptionExtendResource,
  UpdateSubscriptionPlanInput,
} from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import {
  normalizeWaafiAccount,
  waafiApiPurchase,
  waafiFriendlyFailureMessage,
  waafiGetTranInfo,
  waafiHppPurchase,
  type WaafiCredentials,
  type WaafiPurchaseResult,
} from "../sms/waafi.client";
import {
  ALREADY_WAITING,
  ANSWER_NOW_MS,
  NO_ANSWER,
  NO_ANSWER_BEFORE,
  NOT_KNOWN_YET,
  STILL_ON_PHONE_MS,
  answerWithin,
  isUnanswered,
  keepTrying,
} from "../sms/waafi-wait";
import { termStartsFrom } from "./renewal-term";

const ORDER_TTL_MS = 15 * 60 * 1000; // 15 minutes

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * Calendar months, not a 30-day multiple: the 15th plus 3 months is the 15th,
 * whatever those months' lengths are. `setMonth` itself already rolls a short
 * target month over (Jan 31 + 1 month → Mar 3), which would silently hand out
 * an extra day or two every time it happens — clamp to the target month's
 * last day instead, the way a human reading "3 months from the 31st" would.
 */
function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const targetMonth = d.getMonth() + months;
  d.setMonth(targetMonth, 1); // park on day 1 so overflow can't skip a month
  const lastDayOfTargetMonth = new Date(
    d.getFullYear(),
    d.getMonth() + 1,
    0,
  ).getDate();
  d.setDate(Math.min(date.getDate(), lastDayOfTargetMonth));
  return d;
}

/** endDate for an assignment: the plan's own term, or a one-off override. */
function resolveEndDate(
  startDate: Date,
  planDurationDays: number,
  customDuration?: CustomDurationInput,
): Date {
  if (!customDuration) return addDays(startDate, planDurationDays);
  return customDuration.unit === "MONTHS"
    ? addMonths(startDate, customDuration.value)
    : addDays(startDate, customDuration.value);
}

/**
 * A plan's monthly price: pricePerStudentUsd (when set) times the school's
 * actual student count, so growing past the plan's nominal maxStudents just
 * costs more instead of silently exceeding a limit nobody was watching.
 * Falls back to the flat priceUsd for plans that don't use per-student
 * pricing. Null means "no price set" — same meaning as the old flat check.
 */
function planMonthlyAmount(
  plan: { priceUsd: Prisma.Decimal | null; pricePerStudentUsd: Prisma.Decimal | null },
  studentCount: number,
): number | null {
  if (plan.pricePerStudentUsd != null) {
    return Number(plan.pricePerStudentUsd) * Math.max(studentCount, 1);
  }
  return plan.priceUsd != null ? Number(plan.priceUsd) : null;
}

function planAmountForCycle(
  plan: { priceUsd: Prisma.Decimal | null; pricePerStudentUsd: Prisma.Decimal | null },
  cycle: "MONTHLY" | "YEARLY",
  studentCount: number,
): number | null {
  const monthly = planMonthlyAmount(plan, studentCount);
  if (monthly == null) return null;
  const amount = cycle === "YEARLY" ? monthly * 12 : monthly;
  return Math.round(amount * 100) / 100;
}

/** Adds computedMonthlyPriceUsd/computedYearlyPriceUsd for display — the
 * actual charge (see planAmountForCycle) is recomputed fresh at purchase
 * time, never trusted from a stale client-shown number. */
function withPricePreview<
  T extends { priceUsd: Prisma.Decimal | null; pricePerStudentUsd: Prisma.Decimal | null; maxStudents: number | null },
>(plan: T, studentCountForPreview: number) {
  const count = studentCountForPreview > 0 ? studentCountForPreview : (plan.maxStudents ?? 1);
  return {
    ...plan,
    computedMonthlyPriceUsd: planAmountForCycle(plan, "MONTHLY", count),
    computedYearlyPriceUsd: planAmountForCycle(plan, "YEARLY", count),
  };
}

function startOfUtcDay(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function daysUntil(end: Date, from = new Date()): number {
  const ms = startOfUtcDay(end).getTime() - startOfUtcDay(from).getTime();
  return Math.ceil(ms / 86_400_000);
}

function isSameMonth(a: Date, b: Date): boolean {
  return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth();
}

/**
 * Cost of extending capacity mid-cycle: the plan's per-unit extend price is a
 * full-cycle rate, charged only for the days left in the CURRENT cycle
 * (monthly plan → days left in the month; yearly plan → days left in the
 * year), never the full rate. `cycleTotalDays` is the span between the
 * subscription's own startDate/endDate, so a monthly vs yearly plan is
 * distinguished automatically without a separate branch.
 */
function prorateExtendAmount(
  unitPriceUsd: number,
  quantity: number,
  cycleTotalDays: number,
  cycleRemainingDays: number,
): number {
  const remaining = Math.max(0, Math.min(cycleRemainingDays, cycleTotalDays));
  const fraction = cycleTotalDays > 0 ? remaining / cycleTotalDays : 0;
  const amount = unitPriceUsd * quantity * fraction;
  return Math.round(amount * 100) / 100;
}

const EXTEND_RESOURCE_FIELD: Record<
  SubscriptionExtendResource,
  { plan: "extendPricePerStudentUsd" | "extendPricePerTeacherUsd" | "extendPricePerAiCreditUsd"; extra: "extraStudents" | "extraTeachers" | "extraAiGradingQuota" }
> = {
  STUDENT: { plan: "extendPricePerStudentUsd", extra: "extraStudents" },
  TEACHER: { plan: "extendPricePerTeacherUsd", extra: "extraTeachers" },
  AI_GRADING: { plan: "extendPricePerAiCreditUsd", extra: "extraAiGradingQuota" },
};

const MSG_EXPIRED =
  "Your school subscription has expired. Please contact Platform Administrator.";
const MSG_TRIAL_ENDED =
  "Your free trial has ended. Please contact the Platform Administrator to upgrade and continue.";
const MSG_NO_SUBSCRIPTION =
  "No subscription assigned. Please contact Platform Administrator.";
const MSG_STUDENT_LIMIT = "Maximum student limit reached.";
const MSG_TEACHER_LIMIT = "Maximum teacher limit reached.";
const MSG_AI_LIMIT = "Monthly AI grading quota exhausted.";

export type PlatformAdminActor = { adminId: string; username: string };

/**
 * School subscription plans + per-school assignment (Super Admin managed —
 * no self-service billing yet). Enforcement is per-feature: exceeding a
 * plan's student cap blocks new student registration, exceeding the AI
 * grading quota just falls back that answer to manual review. A school with
 * no subscription assigned, or an expired one, is treated as over-limit for
 * both gated actions until the Super Admin assigns/renews a plan.
 */
/** The students a plan is measured and priced on: graduates have left. */
const onRoll = (schoolId: string) => ({
  schoolId,
  status: { not: "GRADUATED" as const },
});

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── Super Admin: plan catalog ────────────────────────────────────────

  async listPlans() {
    const plans = await this.prisma.subscriptionPlan.findMany({
      orderBy: { createdAt: "asc" },
    });
    // No single school in this context — preview at the plan's own nominal
    // capacity, same number an admin already sees as "Max Students".
    return plans.map((p) => withPricePreview(p, 0));
  }

  async createPlan(dto: CreateSubscriptionPlanInput, admin: PlatformAdminActor) {
    try {
      const plan = await this.prisma.subscriptionPlan.create({
        data: {
          name: dto.name,
          maxStudents: dto.maxStudents,
          // maxTeachers was previously dropped here, so a teacher limit set on
          // a plan was silently ignored by assertCanAddTeacher.
          maxTeachers: dto.maxTeachers ?? null,
          durationDays: dto.durationDays,
          aiGradingMonthlyQuota: dto.aiGradingMonthlyQuota,
          libraryStorageMb: dto.libraryStorageMb ?? null,
          priceUsd: dto.priceUsd ?? null,
          pricePerStudentUsd: dto.pricePerStudentUsd ?? null,
          extendPricePerStudentUsd: dto.extendPricePerStudentUsd ?? null,
          extendPricePerTeacherUsd: dto.extendPricePerTeacherUsd ?? null,
          extendPricePerAiCreditUsd: dto.extendPricePerAiCreditUsd ?? null,
          isActive: dto.isActive ?? true,
        },
      });
      await this.audit(admin, "CREATE_PLAN", null, plan, null);
      return plan;
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      ) {
        throw new ConflictException("A plan with that name already exists.");
      }
      throw e;
    }
  }

  async updatePlan(
    id: string,
    dto: UpdateSubscriptionPlanInput,
    admin: PlatformAdminActor,
  ) {
    const existing = await this.prisma.subscriptionPlan.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException("Plan not found");
    try {
      const plan = await this.prisma.subscriptionPlan.update({
        where: { id },
        data: {
          name: dto.name,
          maxStudents: dto.maxStudents,
          maxTeachers: dto.maxTeachers,
          durationDays: dto.durationDays,
          aiGradingMonthlyQuota: dto.aiGradingMonthlyQuota,
          libraryStorageMb: dto.libraryStorageMb,
          priceUsd: dto.priceUsd,
          pricePerStudentUsd: dto.pricePerStudentUsd,
          extendPricePerStudentUsd: dto.extendPricePerStudentUsd,
          extendPricePerTeacherUsd: dto.extendPricePerTeacherUsd,
          extendPricePerAiCreditUsd: dto.extendPricePerAiCreditUsd,
          isActive: dto.isActive,
        },
      });
      await this.audit(admin, "UPDATE_PLAN", existing, plan, null);
      return plan;
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      ) {
        throw new ConflictException("A plan with that name already exists.");
      }
      throw e;
    }
  }

  async deletePlan(id: string, admin: PlatformAdminActor) {
    const existing = await this.prisma.subscriptionPlan.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException("Plan not found");
    const inUse = await this.prisma.schoolSubscription.findFirst({
      where: { planId: id },
    });
    if (inUse) {
      throw new ConflictException(
        "This plan is assigned to at least one school — reassign those schools first.",
      );
    }
    await this.prisma.subscriptionPlan.delete({ where: { id } });
    await this.audit(admin, "DELETE_PLAN", existing, null, null);
    return { success: true };
  }

  // ── Super Admin: dashboard + roster ──────────────────────────────────

  async getDashboard() {
    const [schools, subs, studentGroups] = await Promise.all([
      this.prisma.school.findMany({
        select: { id: true, status: true },
      }),
      this.prisma.schoolSubscription.findMany({
        include: { plan: true },
      }),
      this.prisma.student.groupBy({
        by: ["schoolId"],
        where: { status: { not: "GRADUATED" } },
        _count: { _all: true },
      }),
    ]);

    const countBySchool = new Map(
      studentGroups.map((r) => [r.schoolId, r._count._all]),
    );

    let activeSchools = 0;
    let expiredSchools = 0;
    let cancelledSchools = 0;
    let unassignedSchools = 0;
    let expiringSoon = 0;
    let totalAiUsed = 0;
    let totalAiQuota = 0;
    let totalStudentsUsed = 0;
    let totalStudentCap = 0;

    const byId = new Map(subs.map((s) => [s.schoolId, s]));
    for (const school of schools) {
      const sub = byId.get(school.id);
      const students = countBySchool.get(school.id) ?? 0;
      totalStudentsUsed += students;
      if (!sub) {
        unassignedSchools++;
        continue;
      }
      const status = this.effectiveStatus(sub);
      const aiUsed = isSameMonth(sub.aiGradingResetAt, new Date())
        ? sub.aiGradingUsed
        : 0;
      totalAiUsed += aiUsed;
      if (sub.plan.aiGradingMonthlyQuota != null) {
        totalAiQuota += sub.plan.aiGradingMonthlyQuota;
      }
      if (sub.plan.maxStudents != null) {
        totalStudentCap += sub.plan.maxStudents;
      }
      if (status === "ACTIVE") {
        activeSchools++;
        const remaining = daysUntil(sub.endDate);
        if (remaining >= 0 && remaining <= 7) expiringSoon++;
      } else if (status === "EXPIRED") expiredSchools++;
      else cancelledSchools++;
    }

    return {
      totalSchools: schools.length,
      activeSchools,
      expiredSchools,
      cancelledSchools,
      unassignedSchools,
      expiringSoon,
      totalAiUsage: totalAiUsed,
      totalAiQuota: totalAiQuota || null,
      studentUsage: totalStudentsUsed,
      studentCap: totalStudentCap || null,
      subscriptionStatus: {
        ACTIVE: activeSchools,
        EXPIRED: expiredSchools,
        CANCELLED: cancelledSchools,
        UNASSIGNED: unassignedSchools,
      },
    };
  }

  /** Every school with its current subscription (if any) and live usage. */
  async listSchoolSubscriptions() {
    const schools = await this.prisma.school.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
      },
    });
    const subs = await this.prisma.schoolSubscription.findMany({
      include: { plan: true },
    });
    const byId = new Map(subs.map((s) => [s.schoolId, s]));
    const studentCounts = await this.prisma.student.groupBy({
      by: ["schoolId"],
      where: { status: { not: "GRADUATED" } },
      _count: { _all: true },
    });
    const countBySchool = new Map(
      studentCounts.map((r) => [r.schoolId, r._count._all]),
    );

    return schools.map((school) => {
      const sub = byId.get(school.id);
      const studentCount = countBySchool.get(school.id) ?? 0;
      const aiUsed =
        sub && isSameMonth(sub.aiGradingResetAt, new Date())
          ? sub.aiGradingUsed
          : sub
            ? 0
            : 0;
      return {
        school: {
          id: school.id,
          name: school.name,
          subdomain: school.subdomain,
          status: school.status,
        },
        studentCount,
        subscription: sub
          ? {
              id: sub.id,
              status: this.effectiveStatus(sub),
              startDate: sub.startDate,
              endDate: sub.endDate,
              aiGradingUsed: aiUsed,
              assignedByAdminId: sub.assignedByAdminId,
              assignedByUsername: sub.assignedByUsername,
              daysRemaining: daysUntil(sub.endDate),
              plan: sub.plan,
            }
          : null,
      };
    });
  }

  async getSchoolSubscriptionDetail(schoolId: string) {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        createdAt: true,
      },
    });
    if (!school) throw new NotFoundException("School not found");

    const sub = await this.prisma.schoolSubscription.findUnique({
      where: { schoolId },
      include: { plan: true },
    });
    const studentCount = await this.prisma.student.count({ where: onRoll(schoolId) });
    const teacherCount = await this.prisma.teacher.count({ where: { schoolId } });

    if (!sub) {
      return {
        school,
        studentCount,
        teacherCount,
        subscription: null,
      };
    }

    const status = this.effectiveStatus(sub);
    const maxStudents = sub.plan.maxStudents;
    const maxTeachers = sub.plan.maxTeachers;
    const aiQuota = sub.plan.aiGradingMonthlyQuota;
    const aiUsed = isSameMonth(sub.aiGradingResetAt, new Date())
      ? sub.aiGradingUsed
      : 0;

    return {
      school,
      studentCount,
      teacherCount,
      subscription: {
        id: sub.id,
        status,
        startDate: sub.startDate,
        endDate: sub.endDate,
        daysRemaining: daysUntil(sub.endDate),
        assignedByAdminId: sub.assignedByAdminId,
        assignedByUsername: sub.assignedByUsername,
        assignedAt: sub.createdAt,
        studentLimit: maxStudents,
        studentsUsed: studentCount,
        studentsRemaining:
          maxStudents == null ? null : Math.max(0, maxStudents - studentCount),
        teacherLimit: maxTeachers,
        teachersUsed: teacherCount,
        teachersRemaining:
          maxTeachers == null ? null : Math.max(0, maxTeachers - teacherCount),
        aiLimit: aiQuota,
        aiUsed,
        aiRemaining: aiQuota == null ? null : Math.max(0, aiQuota - aiUsed),
        plan: sub.plan,
      },
    };
  }

  private effectiveStatus(sub: {
    status: string;
    endDate: Date;
  }): "ACTIVE" | "EXPIRED" | "CANCELLED" {
    if (sub.status === "CANCELLED") return "CANCELLED";
    if (sub.endDate.getTime() < Date.now()) return "EXPIRED";
    return "ACTIVE";
  }

  /** Assign or renew a school's subscription to a plan. */
  async assignSubscription(
    schoolId: string,
    dto: AssignSchoolSubscriptionInput,
    admin: PlatformAdminActor,
  ) {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
    });
    if (!school) throw new NotFoundException("School not found");

    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: dto.planId },
    });
    if (!plan) throw new NotFoundException("Plan not found");
    if (!plan.isActive) {
      throw new ConflictException("Cannot assign an inactive plan.");
    }

    const previous = await this.prisma.schoolSubscription.findUnique({
      where: { schoolId },
      include: { plan: true },
    });

    const startDate = dto.startDate ? new Date(dto.startDate) : new Date();
    const endDate = resolveEndDate(startDate, plan.durationDays, dto.customDuration);
    const action = previous ? "RENEW" : "ASSIGN";

    const sub = await this.prisma.schoolSubscription.upsert({
      where: { schoolId },
      create: {
        schoolId,
        planId: plan.id,
        status: "ACTIVE",
        startDate,
        endDate,
        aiGradingUsed: 0,
        aiGradingResetAt: startDate,
        assignedByAdminId: admin.adminId,
        assignedByUsername: admin.username,
        lastExpiryNoticeDays: null,
        extraStudents: 0,
        extraTeachers: 0,
        extraAiGradingQuota: 0,
      },
      update: {
        planId: plan.id,
        status: "ACTIVE",
        startDate,
        endDate,
        aiGradingUsed: 0,
        aiGradingResetAt: startDate,
        assignedByAdminId: admin.adminId,
        assignedByUsername: admin.username,
        lastExpiryNoticeDays: null,
        // Extend top-ups are scoped to one billing cycle — a renewal/reassign
        // resets capacity back to the plan's base limits.
        extraStudents: 0,
        extraTeachers: 0,
        extraAiGradingQuota: 0,
      },
      include: { plan: true },
    });

    await this.recordHistory({
      schoolId,
      planId: plan.id,
      planName: plan.name,
      status: "ACTIVE",
      startDate,
      endDate,
      assignedByAdminId: admin.adminId,
      assignedByUsername: admin.username,
      action,
    });
    await this.audit(admin, action === "RENEW" ? "RENEW_SUBSCRIPTION" : "ASSIGN_SUBSCRIPTION", previous, sub, schoolId);

    return sub;
  }

  async cancelSubscription(schoolId: string, admin: PlatformAdminActor) {
    const sub = await this.prisma.schoolSubscription.findUnique({
      where: { schoolId },
      include: { plan: true },
    });
    if (!sub) throw new NotFoundException("This school has no subscription.");

    const updated = await this.prisma.schoolSubscription.update({
      where: { schoolId },
      data: { status: "CANCELLED" },
      include: { plan: true },
    });

    await this.recordHistory({
      schoolId,
      planId: sub.planId,
      planName: sub.plan.name,
      status: "CANCELLED",
      startDate: sub.startDate,
      endDate: sub.endDate,
      assignedByAdminId: admin.adminId,
      assignedByUsername: admin.username,
      action: "CANCEL",
    });
    await this.audit(admin, "CANCEL_SUBSCRIPTION", sub, updated, schoolId);

    return updated;
  }

  /**
   * Platform admin: grant a capacity top-up directly, free of charge — no
   * WaafiPay order, the school admin does nothing. Writes to the same
   * extraStudents/extraTeachers/extraAiGradingQuota columns as self-service
   * Extend, so it enforces identically and still resets on the next
   * renewal/reassign.
   */
  async grantExtension(
    schoolId: string,
    resource: SubscriptionExtendResource,
    quantity: number,
    admin: PlatformAdminActor,
  ) {
    const sub = await this.prisma.schoolSubscription.findUnique({
      where: { schoolId },
      include: { plan: true },
    });
    if (!sub) throw new NotFoundException("This school has no subscription.");

    const field = EXTEND_RESOURCE_FIELD[resource];
    const updated = await this.prisma.schoolSubscription.update({
      where: { schoolId },
      data: { [field.extra]: { increment: quantity } },
      include: { plan: true },
    });

    await this.audit(admin, "GRANT_EXTENSION", sub, updated, schoolId);

    return updated;
  }

  async listHistory(opts: {
    search?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
    const where: Prisma.SubscriptionHistoryWhereInput = {};
    if (opts.status && ["ACTIVE", "EXPIRED", "CANCELLED"].includes(opts.status)) {
      where.status = opts.status as "ACTIVE" | "EXPIRED" | "CANCELLED";
    }
    if (opts.search?.trim()) {
      const q = opts.search.trim();
      const schools = await this.prisma.school.findMany({
        where: {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { subdomain: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true },
      });
      const schoolIds = schools.map((s) => s.id);
      where.OR = [
        { planName: { contains: q, mode: "insensitive" } },
        { assignedByUsername: { contains: q, mode: "insensitive" } },
        ...(schoolIds.length ? [{ schoolId: { in: schoolIds } }] : []),
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.subscriptionHistory.count({ where }),
      this.prisma.subscriptionHistory.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const schoolIds = [...new Set(rows.map((r) => r.schoolId))];
    const schools = await this.prisma.school.findMany({
      where: { id: { in: schoolIds } },
      select: { id: true, name: true, subdomain: true },
    });
    const schoolById = new Map(schools.map((s) => [s.id, s]));

    return {
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      rows: rows.map((r) => ({
        id: r.id,
        school: schoolById.get(r.schoolId) ?? {
          id: r.schoolId,
          name: "Unknown",
          subdomain: "—",
        },
        plan: r.planName,
        planId: r.planId,
        assignedBy: r.assignedByUsername ?? "System",
        assignedDate: r.startDate,
        expiredDate: r.endDate,
        status: r.status,
        action: r.action,
        createdAt: r.createdAt,
      })),
    };
  }

  async listExpiringAlerts() {
    const subs = await this.prisma.schoolSubscription.findMany({
      where: { status: "ACTIVE" },
      include: { plan: true },
    });
    const schoolIds = subs.map((s) => s.schoolId);
    const schools = await this.prisma.school.findMany({
      where: { id: { in: schoolIds } },
      select: { id: true, name: true, subdomain: true },
    });
    const byId = new Map(schools.map((s) => [s.id, s]));

    return subs
      .map((sub) => {
        const remaining = daysUntil(sub.endDate);
        return {
          school: byId.get(sub.schoolId)!,
          planName: sub.plan.name,
          endDate: sub.endDate,
          daysRemaining: remaining,
          status: this.effectiveStatus(sub),
        };
      })
      .filter(
        (r) =>
          r.school &&
          (r.status === "EXPIRED" ||
            (r.status === "ACTIVE" && r.daysRemaining >= 0 && r.daysRemaining <= 7)),
      )
      .sort((a, b) => a.daysRemaining - b.daysRemaining);
  }

  // ── Daily cron: expire + notify ──────────────────────────────────────

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async runDailyMaintenance() {
    this.logger.log("Running daily subscription expiry + notifications…");
    const expired = await this.expireDueSubscriptions();
    const notices = await this.sendExpiryNotices();
    this.logger.log(
      `Daily subscription job done — expired=${expired}, notices=${notices}`,
    );
  }

  /** Mark ACTIVE subscriptions past endDate as EXPIRED. */
  async expireDueSubscriptions(): Promise<number> {
    const due = await this.prisma.schoolSubscription.findMany({
      where: {
        status: "ACTIVE",
        endDate: { lt: startOfUtcDay() },
      },
      include: { plan: true },
    });
    for (const sub of due) {
      await this.prisma.schoolSubscription.update({
        where: { id: sub.id },
        data: { status: "EXPIRED" },
      });
      await this.recordHistory({
        schoolId: sub.schoolId,
        planId: sub.planId,
        planName: sub.plan.name,
        status: "EXPIRED",
        startDate: sub.startDate,
        endDate: sub.endDate,
        assignedByAdminId: sub.assignedByAdminId,
        assignedByUsername: sub.assignedByUsername,
        action: "EXPIRE",
      });
      try {
        await this.notifications.create(sub.schoolId, {
          title: "Subscription expired",
          body: MSG_EXPIRED,
          type: "SUBSCRIPTION_EXPIRED",
        });
      } catch (e) {
        this.logger.warn(
          `Failed to notify school ${sub.schoolId} of expiry: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }
    return due.length;
  }

  /** Warn schools at 7 / 3 / 1 days remaining (once per threshold). */
  async sendExpiryNotices(): Promise<number> {
    const thresholds = [7, 3, 1] as const;
    const active = await this.prisma.schoolSubscription.findMany({
      where: { status: "ACTIVE", endDate: { gte: startOfUtcDay() } },
      include: { plan: true },
    });
    let sent = 0;
    for (const sub of active) {
      const remaining = daysUntil(sub.endDate);
      const hit = thresholds.find((t) => remaining === t);
      if (!hit) continue;
      if (sub.lastExpiryNoticeDays === hit) continue;

      const body =
        hit === 1
          ? "Your subscription expires in 1 day. Please contact Platform Administrator to renew."
          : `Your subscription expires in ${hit} days. Please contact Platform Administrator to renew.`;

      try {
        await this.notifications.create(sub.schoolId, {
          title: "Subscription expiring soon",
          body,
          type: "SUBSCRIPTION_EXPIRING",
        });
        await this.prisma.schoolSubscription.update({
          where: { id: sub.id },
          data: { lastExpiryNoticeDays: hit },
        });
        sent++;
      } catch (e) {
        this.logger.warn(
          `Failed expiry notice for ${sub.schoolId}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }
    return sent;
  }

  // ── School-scoped enforcement (called from Students/Quiz services) ───

  /** Fetch (and lazily expire) the school's subscription. Null = unassigned. */
  /**
   * Whether the school may be used at all. A school is allowed in on either an
   * ACTIVE subscription or a free trial that hasn't lapsed. Used by sign-in and
   * by the banner so both agree on the same rule.
   */
  async schoolAccess(schoolId: string): Promise<{
    allowed: boolean;
    reason: "SUBSCRIPTION" | "TRIAL" | "TRIAL_ENDED" | "EXPIRED" | "NONE";
    trialEndsAt: Date | null;
    trialDaysLeft: number | null;
    message: string | null;
  }> {
    const sub = await this.getSubscription(schoolId);
    if (sub && sub.status === "ACTIVE") {
      return {
        allowed: true,
        reason: "SUBSCRIPTION",
        trialEndsAt: null,
        trialDaysLeft: null,
        message: null,
      };
    }

    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { trialEndsAt: true },
    });
    const trialEndsAt = school?.trialEndsAt ?? null;

    if (trialEndsAt && trialEndsAt.getTime() > Date.now()) {
      return {
        allowed: true,
        reason: "TRIAL",
        trialEndsAt,
        trialDaysLeft: daysUntil(trialEndsAt),
        message: null,
      };
    }

    // A lapsed trial and an expired plan are different situations to the
    // school, so they get different wording.
    const reason = trialEndsAt ? "TRIAL_ENDED" : sub ? "EXPIRED" : "NONE";
    const message =
      reason === "TRIAL_ENDED"
        ? MSG_TRIAL_ENDED
        : reason === "EXPIRED"
          ? MSG_EXPIRED
          : MSG_NO_SUBSCRIPTION;
    return {
      allowed: false,
      reason,
      trialEndsAt,
      trialDaysLeft: trialEndsAt ? 0 : null,
      message,
    };
  }

  /** Throws when the school can no longer be used (blocks sign-in). */
  async assertSchoolAccess(schoolId: string): Promise<void> {
    const access = await this.schoolAccess(schoolId);
    if (!access.allowed) {
      throw new ForbiddenException(access.message ?? MSG_EXPIRED);
    }
  }

  private async getSubscription(schoolId: string) {
    const sub = await this.prisma.schoolSubscription.findUnique({
      where: { schoolId },
      include: { plan: true },
    });
    if (!sub) return null;
    if (sub.status === "ACTIVE" && sub.endDate.getTime() < Date.now()) {
      const expired = await this.prisma.schoolSubscription.update({
        where: { schoolId },
        data: { status: "EXPIRED" },
        include: { plan: true },
      });
      await this.recordHistory({
        schoolId,
        planId: sub.planId,
        planName: sub.plan.name,
        status: "EXPIRED",
        startDate: sub.startDate,
        endDate: sub.endDate,
        assignedByAdminId: sub.assignedByAdminId,
        assignedByUsername: sub.assignedByUsername,
        action: "EXPIRE",
      });
      return expired;
    }
    return sub;
  }

  /** Throws if the school cannot register another student under its plan. */
  async assertCanAddStudent(schoolId: string): Promise<void> {
    const sub = await this.getSubscription(schoolId);
    if (!sub || sub.status !== "ACTIVE") {
      throw new ForbiddenException(MSG_EXPIRED);
    }
    if (sub.plan.maxStudents == null) return;
    const limit = sub.plan.maxStudents + sub.extraStudents;
    const count = await this.prisma.student.count({ where: onRoll(schoolId) });
    if (count >= limit) {
      throw new ForbiddenException(MSG_STUDENT_LIMIT);
    }
  }

  /** Throws if the school cannot register another teacher under its plan. */
  async assertCanAddTeacher(schoolId: string): Promise<void> {
    const sub = await this.getSubscription(schoolId);
    if (!sub || sub.status !== "ACTIVE") {
      throw new ForbiddenException(MSG_EXPIRED);
    }
    if (sub.plan.maxTeachers == null) return;
    const limit = sub.plan.maxTeachers + sub.extraTeachers;
    const count = await this.prisma.teacher.count({ where: { schoolId } });
    if (count >= limit) {
      throw new ForbiddenException(MSG_TEACHER_LIMIT);
    }
  }

  /**
   * Throws if storing `incomingBytes` more of library PDFs would take the
   * school past its plan's storage allowance.
   */
  async assertLibraryStorage(
    schoolId: string,
    incomingBytes: number,
  ): Promise<void> {
    const sub = await this.getSubscription(schoolId);
    if (!sub || sub.status !== "ACTIVE") {
      throw new ForbiddenException(MSG_EXPIRED);
    }
    if (sub.plan.libraryStorageMb == null) return;
    const limitBytes = sub.plan.libraryStorageMb * 1024 * 1024;
    const agg = await this.prisma.libraryDocument.aggregate({
      where: { schoolId },
      _sum: { fileSizeBytes: true },
    });
    const used = agg._sum.fileSizeBytes ?? 0;
    if (used + incomingBytes > limitBytes) {
      const remaining = Math.max(0, limitBytes - used);
      throw new ForbiddenException(
        `Library storage limit reached. Your plan allows ${sub.plan.libraryStorageMb} MB and ${(remaining / (1024 * 1024)).toFixed(1)} MB is free. Delete a book or upgrade your plan.`,
      );
    }
  }

  /** Library storage used vs allowed, for the admin library page. */
  async libraryStorageUsage(schoolId: string) {
    const sub = await this.getSubscription(schoolId);
    const agg = await this.prisma.libraryDocument.aggregate({
      where: { schoolId },
      _sum: { fileSizeBytes: true },
    });
    const usedBytes = agg._sum.fileSizeBytes ?? 0;
    const limitMb = sub?.plan.libraryStorageMb ?? null;
    return {
      usedBytes,
      limitMb,
      limitBytes: limitMb == null ? null : limitMb * 1024 * 1024,
    };
  }

  /**
   * Atomically consume one unit of monthly AI grading quota.
   * Uses SELECT … FOR UPDATE so concurrent quiz submissions cannot overshoot.
   */
  async tryConsumeAiGrading(schoolId: string): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          {
            id: string;
            status: string;
            endDate: Date;
            aiGradingUsed: number;
            aiGradingResetAt: Date;
            aiGradingMonthlyQuota: number | null;
            extraAiGradingQuota: number;
          }[]
        >`
          SELECT
            s.id,
            s.status::text AS status,
            s."endDate",
            s."aiGradingUsed",
            s."aiGradingResetAt",
            s."extraAiGradingQuota",
            p."aiGradingMonthlyQuota"
          FROM school_subscriptions s
          INNER JOIN subscription_plans p ON p.id = s."planId"
          WHERE s."schoolId" = ${schoolId}
          FOR UPDATE OF s
        `;

        const sub = rows[0];
        if (!sub) return false;

        const now = new Date();
        if (sub.status === "CANCELLED") return false;
        if (sub.status !== "ACTIVE" || sub.endDate.getTime() < now.getTime()) {
          if (sub.status === "ACTIVE") {
            await tx.schoolSubscription.update({
              where: { schoolId },
              data: { status: "EXPIRED" },
            });
          }
          return false;
        }

        if (sub.aiGradingMonthlyQuota == null) return true;
        const quota = sub.aiGradingMonthlyQuota + sub.extraAiGradingQuota;

        let used = sub.aiGradingUsed;
        let resetAt = sub.aiGradingResetAt;
        if (!isSameMonth(resetAt, now)) {
          used = 0;
          resetAt = now;
        }
        if (used >= quota) return false;

        await tx.schoolSubscription.update({
          where: { schoolId },
          data: { aiGradingUsed: used + 1, aiGradingResetAt: resetAt },
        });
        return true;
      });
    } catch (e) {
      this.logger.warn(
        `AI quota consume failed for ${schoolId}: ${
          e instanceof Error ? e.message : e
        }`,
      );
      return false;
    }
  }

  /** Used by QuizService when quota is exhausted — surfaced to the UI. */
  getAiQuotaExhaustedMessage(): string {
    return MSG_AI_LIMIT;
  }

  /** Usage summary for the school's own settings/dashboard + banner. */
  async getMySubscription(schoolId: string) {
    const sub = await this.getSubscription(schoolId);
    if (!sub) {
      // No plan yet — but a school on a live trial should see its countdown,
      // not a flat "no subscription" error.
      const access = await this.schoolAccess(schoolId);
      const onTrial = access.reason === "TRIAL";
      const left = access.trialDaysLeft ?? 0;
      return {
        status: (onTrial ? "TRIAL" : "UNASSIGNED") as "TRIAL" | "UNASSIGNED",
        isTrial: onTrial,
        trialEndsAt: access.trialEndsAt,
        banner: {
          // Nudge harder as the trial runs out: quiet at first, orange in the
          // last 2 days, red once it has lapsed.
          tone: (onTrial
            ? left <= 2
              ? "orange"
              : "green"
            : "red") as "green" | "orange" | "red",
          // The banner appends the day count itself, so don't repeat it here.
          message: onTrial
            ? "Free trial — upgrade now to keep your access."
            : (access.message ?? MSG_NO_SUBSCRIPTION),
        },
        startDate: null,
        endDate: access.trialEndsAt,
        daysRemaining: onTrial ? left : null,
        studentCount: await this.prisma.student.count({ where: onRoll(schoolId) }),
        studentLimit: null,
        studentsRemaining: null,
        teacherCount: await this.prisma.teacher.count({ where: { schoolId } }),
        teacherLimit: null,
        teachersRemaining: null,
        aiGradingUsed: 0,
        aiLimit: null,
        aiRemaining: null,
        plan: null,
        assignedByUsername: null,
        assignedAt: null,
      };
    }

    const studentCount = await this.prisma.student.count({
      where: onRoll(schoolId),
    });
    const teacherCount = await this.prisma.teacher.count({
      where: { schoolId },
    });
    const status = this.effectiveStatus(sub);
    const remaining = daysUntil(sub.endDate);
    const aiUsed = isSameMonth(sub.aiGradingResetAt, new Date())
      ? sub.aiGradingUsed
      : 0;
    const maxStudents =
      sub.plan.maxStudents == null ? null : sub.plan.maxStudents + sub.extraStudents;
    const maxTeachers =
      sub.plan.maxTeachers == null ? null : sub.plan.maxTeachers + sub.extraTeachers;
    const aiQuota =
      sub.plan.aiGradingMonthlyQuota == null
        ? null
        : sub.plan.aiGradingMonthlyQuota + sub.extraAiGradingQuota;

    let tone: "green" | "orange" | "red" = "green";
    let message = `Your subscription is active until ${sub.endDate.toISOString().slice(0, 10)}.`;
    if (status === "EXPIRED" || status === "CANCELLED") {
      tone = "red";
      message = MSG_EXPIRED;
    } else if (remaining <= 1) {
      tone = "orange";
      message = "Your subscription expires in 1 day.";
    } else if (remaining <= 3) {
      tone = "orange";
      message = `Your subscription expires in ${remaining} days.`;
    } else if (remaining <= 7) {
      tone = "orange";
      message = `Your subscription expires in ${remaining} days.`;
    }

    return {
      status,
      banner: { tone, message },
      startDate: sub.startDate,
      endDate: sub.endDate,
      billingCycle: sub.billingCycle,
      daysRemaining: remaining,
      studentCount,
      studentLimit: maxStudents,
      studentsRemaining:
        maxStudents == null ? null : Math.max(0, maxStudents - studentCount),
      teacherCount,
      teacherLimit: maxTeachers,
      teachersRemaining:
        maxTeachers == null ? null : Math.max(0, maxTeachers - teacherCount),
      aiGradingUsed: aiUsed,
      aiLimit: aiQuota,
      aiRemaining: aiQuota == null ? null : Math.max(0, aiQuota - aiUsed),
      extraStudents: sub.extraStudents,
      extraTeachers: sub.extraTeachers,
      extraAiGradingQuota: sub.extraAiGradingQuota,
      canExtendStudents: sub.plan.extendPricePerStudentUsd != null,
      canExtendTeachers: sub.plan.extendPricePerTeacherUsd != null,
      canExtendAiGrading: sub.plan.extendPricePerAiCreditUsd != null,
      plan: sub.plan,
      assignedByUsername: sub.assignedByUsername,
      assignedAt: sub.createdAt,
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────────

  private async recordHistory(row: {
    schoolId: string;
    planId: string;
    planName: string;
    status: "ACTIVE" | "EXPIRED" | "CANCELLED";
    startDate: Date;
    endDate: Date;
    assignedByAdminId: string | null;
    assignedByUsername: string | null;
    action: string;
  }) {
    await this.prisma.subscriptionHistory.create({ data: row });
  }

  private async audit(
    admin: PlatformAdminActor,
    action: string,
    oldValue: unknown,
    newValue: unknown,
    schoolId: string | null,
  ) {
    try {
      await this.prisma.platformAuditLog.create({
        data: {
          adminId: admin.adminId,
          username: admin.username,
          schoolId,
          action,
          module: "subscriptions",
          oldValue: oldValue
            ? (JSON.parse(JSON.stringify(oldValue)) as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          newValue: newValue
            ? (JSON.parse(JSON.stringify(newValue)) as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        },
      });
    } catch (e) {
      this.logger.warn(
        `Failed to write platform audit log: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  // ── School self-service: browse + purchase a plan via WaafiPay ───────
  // Mirrors SmsPaymentService's flow exactly (same shared WaafiPaymentConfig
  // / merchant account) — just activates a SchoolSubscription instead of
  // SMS credits.

  /**
   * Active plans a school can browse/purchase, with the price it would
   * actually pay right now — computed off its own live student count for
   * plans that bill per-student, so the number on screen is never a guess.
   */
  async listAvailablePlans(schoolId: string) {
    const [plans, studentCount] = await Promise.all([
      this.prisma.subscriptionPlan.findMany({
        where: { isActive: true },
        orderBy: { priceUsd: "asc" },
      }),
      this.prisma.student.count({ where: onRoll(schoolId) }),
    ]);
    return plans.map((p) => withPricePreview(p, studentCount));
  }

  private async ensureWaafiConfig() {
    const existing = await this.prisma.waafiPaymentConfig.findFirst();
    if (existing) return existing;
    return this.prisma.waafiPaymentConfig.create({
      data: {
        baseUrl: process.env.WAAFI_BASE_URL ?? "https://sandbox.waafipay.net/asm",
        merchantUid: process.env.WAAFI_MERCHANT_UID ?? "",
        apiUserId: process.env.WAAFI_API_USER_ID ?? "",
        apiKey: process.env.WAAFI_API_KEY ?? "",
        storeId: process.env.WAAFI_STORE_ID ?? "",
        hppKey: process.env.WAAFI_HPP_KEY ?? "",
        callbackBaseUrl: process.env.WAAFI_CALLBACK_BASE_URL ?? null,
      },
    });
  }

  private toWaafiCreds(row: {
    baseUrl: string;
    merchantUid: string;
    apiUserId: string;
    apiKey: string;
    storeId: string;
    hppKey: string;
  }): WaafiCredentials {
    return {
      baseUrl: row.baseUrl,
      merchantUid: row.merchantUid,
      apiUserId: row.apiUserId,
      apiKey: row.apiKey,
      storeId: row.storeId,
      hppKey: row.hppKey,
    };
  }

  private async requirePaymentsUnlocked() {
    const cfg = await this.ensureWaafiConfig();
    const unlocked = cfg.simulationMode || (cfg.connectionVerified && cfg.enabled);
    if (!unlocked) {
      throw new ConflictException(
        "WaafiPay payments are disabled by Super Admin. Enable them in Platform → Waafi Payments.",
      );
    }
    return cfg;
  }

  private makeSubscriptionReferenceId(): string {
    const ts = Date.now().toString(36).toUpperCase();
    const rnd = randomBytes(4).toString("hex").toUpperCase();
    return `SUB-${ts}-${rnd}`;
  }

  private async nextSubscriptionReceipt(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    // Two schools paying in the same moment counted the same number of receipts,
    // and the second one's activation failed after its money was taken.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('SUBRCP'))`;
    const last = await tx.subscriptionPaymentOrder.findFirst({
      where: { receiptNumber: { startsWith: "SUBRCP" } },
      orderBy: { receiptNumber: "desc" },
      select: { receiptNumber: true },
    });
    const n = Number(last?.receiptNumber?.slice(6) ?? 0);
    return `SUBRCP${String(n + 1).padStart(6, "0")}`;
  }

  private async auditPayment(
    orderId: string,
    schoolId: string,
    action: string,
    success: boolean,
    message: string,
    details?: Record<string, unknown>,
    actorId?: string,
  ) {
    await this.prisma.subscriptionPaymentAuditLog.create({
      data: {
        orderId,
        schoolId,
        action,
        success,
        message,
        details: details ? (details as Prisma.InputJsonValue) : undefined,
        actorId: actorId ?? null,
      },
    });
  }

  /**
   * Extension orders have no dedicated audit-log table (unlike
   * SubscriptionPaymentAuditLog, which has a hard FK to
   * SubscriptionPaymentOrder specifically) — the order row's own
   * request/response/callback/verify payload columns already carry the
   * trail, so this only logs for operational visibility.
   */
  private auditExtension(
    orderId: string,
    schoolId: string,
    action: string,
    success: boolean,
    message: string,
  ) {
    this.logger.log(`[extension ${orderId} school=${schoolId}] ${action}: ${message} (success=${success})`);
  }

  async initiateSubscriptionPurchase(
    schoolId: string,
    userId: string,
    input: PurchaseSubscriptionPlanInput,
  ) {
    const cfg = await this.requirePaymentsUnlocked();
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: input.planId },
    });
    if (!plan || !plan.isActive) {
      throw new NotFoundException("Plan not found or inactive.");
    }

    const billingCycle = input.billingCycle ?? "MONTHLY";
    const studentCount = await this.prisma.student.count({ where: onRoll(schoolId) });
    const amount = planAmountForCycle(plan, billingCycle, studentCount);
    if (amount == null) {
      throw new BadRequestException(
        "This plan has no price set — contact Platform Administrator.",
      );
    }

    const channel =
      input.channel ?? (cfg.defaultMethod as "API_PURCHASE" | "HPP_PURCHASE");
    const paymentMethod = input.paymentMethod ?? "MWALLET_ACCOUNT";

    let payerAccount: string | null = null;
    if (input.payerAccount) {
      payerAccount = normalizeWaafiAccount(input.payerAccount);
      if (!/^\d{9,15}$/.test(payerAccount)) {
        throw new BadRequestException(
          "Invalid payer mobile number. Use international format, e.g. 252611111111.",
        );
      }
    }
    if (channel === "API_PURCHASE" && !payerAccount) {
      throw new BadRequestException(
        "payerAccount (mobile wallet number) is required for direct Waafi payment.",
      );
    }

    await this.expireStaleSubscriptionOrders(schoolId);

    if (channel === "API_PURCHASE") {
      const ringing = await this.prisma.subscriptionPaymentOrder.findFirst({
        where: {
          schoolId,
          channel: "API_PURCHASE",
          status: { in: ["PENDING", "PROCESSING"] },
          createdAt: { gt: new Date(Date.now() - STILL_ON_PHONE_MS) },
        },
        select: { id: true },
      });
      if (ringing) throw new ConflictException(ALREADY_WAITING);
    }

    const referenceId = this.makeSubscriptionReferenceId();
    const expiresAt = new Date(Date.now() + ORDER_TTL_MS);

    const order = await this.prisma.subscriptionPaymentOrder.create({
      data: {
        schoolId,
        planId: plan.id,
        referenceId,
        invoiceId: referenceId,
        amount,
        currency: cfg.currency || "USD",
        billingCycle,
        studentCountAtPurchase: studentCount,
        status: "PENDING",
        paymentMethod,
        channel,
        payerAccount,
        initiatedByUserId: userId,
        expiresAt,
      },
    });

    await this.auditPayment(
      order.id,
      schoolId,
      "CREATED",
      true,
      "Payment order created",
      { planId: plan.id, amount, channel, referenceId, simulation: cfg.simulationMode },
      userId,
    );

    if (cfg.simulationMode) {
      const simTxn = `SIM-${Date.now()}`;
      await this.prisma.subscriptionPaymentOrder.update({
        where: { id: order.id },
        data: {
          status: "PROCESSING",
          channel: "SIMULATION",
          waafiTransactionId: simTxn,
          responsePayload: {
            simulation: true,
            message: "Simulated WaafiPay approval",
            referenceId,
          } as Prisma.InputJsonValue,
        },
      });
      await this.auditPayment(
        order.id,
        schoolId,
        "WAAFI_RESPONSE",
        true,
        "Simulated WaafiPay approval (simulation mode)",
        { transactionId: simTxn },
        userId,
      );
      return this.activateSubscriptionOrder(order.id, {
        transactionId: simTxn,
        responsePayload: { simulation: true, referenceId },
      });
    }

    const creds = this.toWaafiCreds(cfg);
    const description = `Subscription plan: ${plan.name}`;

    if (channel === "HPP_PURCHASE") {
      if (!cfg.storeId || !cfg.hppKey) {
        const reason = "The hosted payment page is not set up. Pay with a mobile wallet number instead.";
        await this.failSubscriptionOrder(order.id, schoolId, reason);
        throw new BadRequestException(reason);
      }
      const callbackBase =
        cfg.callbackBaseUrl?.replace(/\/+$/, "") ||
        process.env.WAAFI_CALLBACK_BASE_URL?.replace(/\/+$/, "");
      if (!callbackBase) {
        await this.failSubscriptionOrder(
          order.id,
          schoolId,
          "Callback base URL is not configured by Super Admin.",
        );
        throw new ConflictException(
          "Payment callbacks are not configured. Contact platform administrator.",
        );
      }

      const result = await waafiHppPurchase(creds, {
        accountNo: payerAccount ?? undefined,
        referenceId,
        amount,
        currency: order.currency,
        description,
        successCallbackUrl: `${callbackBase}/api/subscriptions/payments/waafi/callback/success`,
        failureCallbackUrl: `${callbackBase}/api/subscriptions/payments/waafi/callback/failure`,
      });

      await this.prisma.subscriptionPaymentOrder.update({
        where: { id: order.id },
        data: {
          status: result.ok ? "PROCESSING" : "FAILED",
          waafiRequestId: result.requestId,
          waafiOrderId: result.orderId ?? null,
          hppUrl: result.hppUrl ?? result.directPaymentLink ?? null,
          requestPayload: result.requestBody as Prisma.InputJsonValue,
          responsePayload: result.raw as Prisma.InputJsonValue,
          failureReason: result.ok ? null : result.responseMsg,
        },
      });

      await this.auditPayment(
        order.id,
        schoolId,
        "WAAFI_RESPONSE",
        result.ok,
        result.ok ? "HPP session created" : result.responseMsg,
        { responseCode: result.responseCode, orderId: result.orderId },
        userId,
      );

      if (!result.ok) {
        throw new BadRequestException(waafiFriendlyFailureMessage(result));
      }

      return this.getSubscriptionOrderReceipt(schoolId, order.id);
    }

    // Direct API_PURCHASE: the request is on the payer's phone from here on, so
    // the order says so before the call and a restart cannot lose track of it.
    await this.prisma.subscriptionPaymentOrder.update({
      where: { id: order.id },
      data: { status: "PROCESSING" },
    });
    const work = this.settleSubscriptionPurchase(
      order.id,
      schoolId,
      waafiApiPurchase(creds, {
        accountNo: payerAccount!,
        referenceId,
        invoiceId: referenceId,
        amount,
        currency: order.currency,
        description,
        paymentMethod,
      }),
    );
    const answer = await answerWithin(work, ANSWER_NOW_MS);
    if (!answer) {
      // Still ringing. The work goes on without this request.
      work
        .then(() => this.tellSchoolIfPaid(order.id, schoolId))
        .catch((e) =>
          this.logger.error(`Payment ${referenceId} could not be settled: ${e instanceof Error ? e.message : e}`),
        );
    } else if (answer.value) {
      throw new BadRequestException(answer.value);
    }
    return this.getSubscriptionOrderReceipt(schoolId, order.id);
  }

  /** The browser may be long gone by the time a slow approval arrives. */
  private async tellSchoolIfPaid(orderId: string, schoolId: string) {
    const order = await this.prisma.subscriptionPaymentOrder.findUnique({
      where: { id: orderId },
      select: { status: true, receiptNumber: true },
    });
    if (order?.status !== "SUCCESS") return;
    await this.notifications.create(schoolId, {
      title: "Payment received",
      body: `Your subscription payment went through (receipt ${order.receiptNumber}). Your school is open.`,
      type: "SUBSCRIPTION_PAID",
    });
  }

  /**
   * Hear WaafiPay out and record what it said. Returns the reason to show when
   * the payment was refused, nothing when it went through or is still unknown.
   */
  private async settleSubscriptionPurchase(
    orderId: string,
    schoolId: string,
    call: Promise<WaafiPurchaseResult>,
  ): Promise<string | null> {
    const result = await call;
    const unanswered = isUnanswered(result);
    await keepTrying(() =>
      this.prisma.subscriptionPaymentOrder.update({
        where: { id: orderId },
        data: {
          status: result.ok || unanswered ? "PROCESSING" : "FAILED",
          waafiRequestId: result.requestId,
          waafiTransactionId: result.transactionId ?? null,
          waafiIssuerTxnId: result.issuerTransactionId ?? null,
          requestPayload: result.requestBody as Prisma.InputJsonValue,
          responsePayload: result.raw as Prisma.InputJsonValue,
          failureReason: result.ok ? null : unanswered ? NO_ANSWER : result.responseMsg,
        },
      }),
    );
    await this.auditPayment(orderId, schoolId, "WAAFI_RESPONSE", result.ok, result.ok ? "Waafi purchase approved" : unanswered ? NO_ANSWER : (result.responseMsg || "Waafi purchase failed"), { responseCode: result.responseCode, transactionId: result.transactionId });
    if (unanswered) return null;
    if (!result.ok) return waafiFriendlyFailureMessage(result);

    await keepTrying(() =>
      this.activateSubscriptionOrder(orderId, {
        transactionId: result.transactionId,
        issuerTransactionId: result.issuerTransactionId,
        responsePayload: result.raw,
      }),
    );
    return null;
  }

  async handleSubscriptionCallback(
    kind: "success" | "failure",
    payload: Record<string, unknown>,
  ) {
    const referenceId = String(
      payload.referenceId ?? payload.ReferenceId ?? payload.invoiceId ?? payload.InvoiceId ?? "",
    ).trim();
    if (!referenceId) return { ok: false, message: "Missing referenceId" };

    const order = await this.prisma.subscriptionPaymentOrder.findUnique({
      where: { referenceId },
    });
    if (!order) return { ok: false, message: "Unknown payment reference" };

    if (order.status === "SUCCESS") {
      return { ok: true, message: "Already activated", orderId: order.id };
    }

    await this.prisma.subscriptionPaymentOrder.update({
      where: { id: order.id },
      data: { callbackPayload: payload as Prisma.InputJsonValue },
    });

    await this.auditPayment(
      order.id,
      order.schoolId,
      "CALLBACK",
      kind === "success",
      `Waafi ${kind} callback received`,
      payload,
    );

    if (kind === "failure") {
      await this.failSubscriptionOrder(
        order.id,
        order.schoolId,
        String(payload.responseMsg ?? payload.message ?? "Payment failed"),
      );
      return { ok: false, message: "Payment marked failed", orderId: order.id };
    }

    // Unsigned public callback — its body is a claim, not proof. Only the
    // server-to-server Waafi inquiry may activate a subscription; otherwise
    // anyone holding a referenceId could grant themselves a paid plan.
    return this.verifyAndActivateSubscriptionPayment(order.id);
  }

  async verifyAndActivateSubscriptionPayment(orderId: string, schoolId?: string) {
    const order = await this.prisma.subscriptionPaymentOrder.findUnique({
      where: { id: orderId },
    });
    if (!order) throw new NotFoundException("Payment order not found.");
    if (schoolId && order.schoolId !== schoolId) {
      throw new ForbiddenException("Payment order does not belong to this school.");
    }
    if (order.status === "SUCCESS") {
      return this.getSubscriptionOrderReceipt(order.schoolId, order.id);
    }
    if (order.status === "CANCELLED") {
      throw new ConflictException(`Payment is ${order.status}.`);
    }
    if (order.expiresAt && order.expiresAt < new Date() && order.status === "PENDING") {
      await this.failSubscriptionOrder(order.id, order.schoolId, "Payment order expired.", "EXPIRED");
      throw new BadRequestException("Payment order expired.");
    }

    const cfg = await this.ensureWaafiConfig();
    // WaafiPay answers "was this paid?" only to a merchant with a hosted-page key.
    if (!cfg.storeId || !cfg.hppKey) {
      throw new BadRequestException(order.failureReason === NO_ANSWER || order.status !== "FAILED" ? NOT_KNOWN_YET : (order.failureReason ?? NOT_KNOWN_YET));
    }
    const info = await waafiGetTranInfo(this.toWaafiCreds(cfg), order.referenceId);

    await this.prisma.subscriptionPaymentOrder.update({
      where: { id: order.id },
      data: { verifyPayload: info.raw as Prisma.InputJsonValue },
    });

    await this.auditPayment(
      order.id,
      order.schoolId,
      "VERIFY",
      info.ok,
      info.ok
        ? `Verified with Waafi (${info.status ?? info.tranStatusDesc})`
        : info.raw.responseMsg || "Verification failed",
      info.raw as unknown as Record<string, unknown>,
    );

    if (!info.ok) {
      throw new BadRequestException(
        info.raw.responseMsg
          ? waafiFriendlyFailureMessage(info.raw)
          : "Payment not yet confirmed by WaafiPay. Try again shortly.",
      );
    }

    return this.activateSubscriptionOrder(order.id, {
      transactionId: info.transactionId,
      responsePayload: info.raw,
    });
  }

  private async activateSubscriptionOrder(
    orderId: string,
    opts: {
      transactionId?: string;
      issuerTransactionId?: string;
      responsePayload?: unknown;
    } = {},
  ) {
    if (opts.transactionId) {
      const dup = await this.prisma.subscriptionPaymentOrder.findFirst({
        where: {
          waafiTransactionId: opts.transactionId,
          id: { not: orderId },
          status: "SUCCESS",
        },
      });
      if (dup) {
        throw new ConflictException(
          "This Waafi transaction was already applied to another order.",
        );
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.subscriptionPaymentOrder.findUnique({
        where: { id: orderId },
        include: { plan: true },
      });
      if (!order) throw new NotFoundException("Payment order not found.");

      if (order.status === "SUCCESS") {
        return { order, alreadyActive: true };
      }
      // Only reached once WaafiPay (or the platform owner) says the money
      // arrived, so an order we had given up on is still honoured.
      if (order.status === "CANCELLED") {
        throw new ConflictException(`Cannot activate payment in status ${order.status}.`);
      }
      // One of two callers at the same moment gets the row; the other sees SUCCESS.
      const claimed = await tx.subscriptionPaymentOrder.updateMany({
        where: { id: order.id, status: { not: "SUCCESS" } },
        data: { status: "SUCCESS" },
      });
      if (claimed.count === 0) return { order, alreadyActive: true };

      const receiptNumber = order.receiptNumber ?? (await this.nextSubscriptionReceipt(tx));

      const updated = await tx.subscriptionPaymentOrder.update({
        where: { id: order.id },
        data: {
          status: "SUCCESS",
          receiptNumber,
          waafiTransactionId: opts.transactionId ?? order.waafiTransactionId ?? null,
          waafiIssuerTxnId: opts.issuerTransactionId ?? order.waafiIssuerTxnId ?? null,
          responsePayload:
            opts.responsePayload !== undefined
              ? (opts.responsePayload as Prisma.InputJsonValue)
              : undefined,
          paidAt: new Date(),
          activatedAt: new Date(),
          failureReason: null,
        },
        include: { plan: true },
      });

      // Activate/renew the school's subscription to this plan. Self-purchase
      // always follows the buyer's chosen calendar cycle (1 or 12 months),
      // not the plan's own durationDays — that field is only consulted for
      // admin manual assignment, which has its own custom-duration override.
      const startDate = new Date();
      const current = await tx.schoolSubscription.findUnique({
        where: { schoolId: order.schoolId },
        select: { planId: true, status: true, endDate: true },
      });
      const endDate = addMonths(
        termStartsFrom(startDate, current, order.planId),
        order.billingCycle === "YEARLY" ? 12 : 1,
      );
      await tx.schoolSubscription.upsert({
        where: { schoolId: order.schoolId },
        create: {
          schoolId: order.schoolId,
          planId: order.planId,
          status: "ACTIVE",
          startDate,
          endDate,
          billingCycle: order.billingCycle,
          aiGradingUsed: 0,
          aiGradingResetAt: startDate,
          assignedByAdminId: null,
          assignedByUsername: null,
        },
        update: {
          planId: order.planId,
          status: "ACTIVE",
          startDate,
          endDate,
          billingCycle: order.billingCycle,
          aiGradingUsed: 0,
          aiGradingResetAt: startDate,
          assignedByAdminId: null,
          assignedByUsername: null,
          lastExpiryNoticeDays: null,
        },
      });

      await tx.subscriptionHistory.create({
        data: {
          schoolId: order.schoolId,
          planId: order.planId,
          planName: order.plan.name,
          status: "ACTIVE",
          startDate,
          endDate,
          assignedByAdminId: null,
          assignedByUsername: null,
          action: "SELF_PURCHASE",
        },
      });

      await tx.subscriptionPaymentAuditLog.create({
        data: {
          schoolId: order.schoolId,
          orderId: order.id,
          action: "ACTIVATED",
          success: true,
          message: `Subscription activated — plan "${order.plan.name}"`,
          details: { receiptNumber, transactionId: opts.transactionId } as Prisma.InputJsonValue,
        },
      });

      return { order: updated, alreadyActive: false };
    });

    return this.getSubscriptionOrderReceipt(result.order.schoolId, result.order.id);
  }

  private async failSubscriptionOrder(
    orderId: string,
    schoolId: string,
    reason: string,
    status: "FAILED" | "EXPIRED" | "CANCELLED" = "FAILED",
  ) {
    await this.prisma.subscriptionPaymentOrder.update({
      where: { id: orderId },
      data: { status, failureReason: reason },
    });
    await this.auditPayment(
      orderId,
      schoolId,
      status === "EXPIRED" ? "EXPIRED" : "FAILED",
      false,
      reason,
    );
  }

  async expireStaleSubscriptionOrders(schoolId?: string) {
    const where: Prisma.SubscriptionPaymentOrderWhereInput = {
      status: { in: ["PENDING", "PROCESSING"] },
      expiresAt: { lt: new Date() },
      ...(schoolId ? { schoolId } : {}),
    };
    const stale = await this.prisma.subscriptionPaymentOrder.findMany({ where, take: 100 });
    for (const o of stale) {
      await this.failSubscriptionOrder(o.id, o.schoolId, o.channel === "API_PURCHASE" ? NO_ANSWER : "Payment order timed out.", "EXPIRED");
    }
    return { expired: stale.length };
  }

  /**
   * Payments nobody can vouch for: the request went out and WaafiPay never said
   * how it ended. Only the owner, looking at the merchant account, can tell.
   */
  async listUnansweredPayments() {
    await this.expireStaleSubscriptionOrders();
    const orders = await this.prisma.subscriptionPaymentOrder.findMany({
      where: {
        status: { in: ["PROCESSING", "FAILED", "EXPIRED"] },
        failureReason: { in: [NO_ANSWER, ...NO_ANSWER_BEFORE] },
        createdAt: { gt: addDays(new Date(), -90) },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true, schoolId: true, referenceId: true, amount: true, currency: true,
        payerAccount: true, billingCycle: true, createdAt: true, plan: { select: { name: true } },
      },
    });
    const schoolIds = [...new Set(orders.map((o) => o.schoolId))];
    const [schools, subs, later] = await Promise.all([
      this.prisma.school.findMany({ where: { id: { in: schoolIds } }, select: { id: true, name: true, subdomain: true } }),
      this.prisma.schoolSubscription.findMany({ where: { schoolId: { in: schoolIds } }, select: { schoolId: true, status: true, endDate: true } }),
      this.prisma.subscriptionHistory.findMany({
        where: { schoolId: { in: schoolIds }, action: { in: ["SELF_PURCHASE", "RENEW", "ASSIGN"] } },
        orderBy: { createdAt: "asc" },
        select: { schoolId: true, action: true, createdAt: true, assignedByUsername: true },
      }),
    ]);
    return orders.map((o) => {
      const next = later.find((h) => h.schoolId === o.schoolId && h.createdAt > o.createdAt);
      const sub = subs.find((s) => s.schoolId === o.schoolId);
      return {
        id: o.id,
        referenceId: o.referenceId,
        amount: o.amount,
        currency: o.currency,
        payerAccount: o.payerAccount,
        billingCycle: o.billingCycle,
        createdAt: o.createdAt,
        planName: o.plan.name,
        school: schools.find((s) => s.id === o.schoolId) ?? { id: o.schoolId, name: "—", subdomain: "—" },
        subscription: sub ? { status: this.effectiveStatus(sub), endDate: sub.endDate } : null,
        /** What opened the school afterwards, so the same money is not counted twice. */
        openedAfter: next
          ? { at: next.createdAt, paid: next.action === "SELF_PURCHASE", by: next.assignedByUsername }
          : null,
      };
    });
  }

  /** The owner has looked at the merchant account and says how a payment ended. */
  async settleUnansweredPayment(
    orderId: string,
    outcome: "OPEN" | "RECORD_ONLY" | "NOT_RECEIVED",
    admin: PlatformAdminActor,
  ) {
    const order = await this.prisma.subscriptionPaymentOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException("Payment order not found.");
    if (order.status === "SUCCESS" || order.status === "CANCELLED") {
      throw new ConflictException("This payment has already been settled.");
    }
    if (![NO_ANSWER, ...NO_ANSWER_BEFORE].includes(order.failureReason ?? "")) {
      throw new ConflictException("WaafiPay answered this payment; there is nothing to settle.");
    }

    if (outcome === "OPEN") {
      await this.activateSubscriptionOrder(order.id);
    } else if (outcome === "RECORD_ONLY") {
      await this.prisma.$transaction(async (tx) => {
        const receiptNumber = await this.nextSubscriptionReceipt(tx);
        await tx.subscriptionPaymentOrder.updateMany({
          where: { id: order.id, status: { not: "SUCCESS" } },
          data: { status: "SUCCESS", receiptNumber, paidAt: order.createdAt, failureReason: null },
        });
      });
    } else {
      await this.failSubscriptionOrder(order.id, order.schoolId, "Checked: the money did not arrive.", "CANCELLED");
    }
    await this.auditPayment(order.id, order.schoolId, "SETTLED", outcome !== "NOT_RECEIVED", `Settled by ${admin.username}: ${outcome}`);
    await this.audit(admin, `PAYMENT_${outcome}`, { orderId: order.id, status: order.status }, { referenceId: order.referenceId, amount: order.amount }, order.schoolId);
    return { ok: true };
  }

  async listSchoolSubscriptionOrders(schoolId: string) {
    await this.expireStaleSubscriptionOrders(schoolId);
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.subscriptionPaymentOrder.findMany({
        where: { schoolId },
        include: { plan: { select: { id: true, name: true, priceUsd: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    );
  }

  async getSubscriptionOrderReceipt(schoolId: string, orderId: string) {
    const order = await this.prisma.forTenant(schoolId, (tx) =>
      tx.subscriptionPaymentOrder.findFirst({
        where: { id: orderId, schoolId },
        include: {
          plan: true,
          auditLogs: { orderBy: { createdAt: "asc" }, take: 50 },
        },
      }),
    );
    if (!order) throw new NotFoundException("Payment order not found.");

    return {
      id: order.id,
      referenceId: order.referenceId,
      invoiceId: order.invoiceId,
      receiptNumber: order.receiptNumber,
      status: order.status,
      amount: order.amount,
      currency: order.currency,
      billingCycle: order.billingCycle,
      studentCountAtPurchase: order.studentCountAtPurchase,
      channel: order.channel,
      paymentMethod: order.paymentMethod,
      payerAccount: order.payerAccount,
      hppUrl: order.hppUrl,
      waafiTransactionId: order.waafiTransactionId,
      failureReason: order.failureReason,
      paidAt: order.paidAt,
      activatedAt: order.activatedAt,
      expiresAt: order.expiresAt,
      createdAt: order.createdAt,
      plan: {
        id: order.plan.id,
        name: order.plan.name,
        maxStudents: order.plan.maxStudents,
        maxTeachers: order.plan.maxTeachers,
        durationDays: order.plan.durationDays,
        aiGradingMonthlyQuota: order.plan.aiGradingMonthlyQuota,
      },
      auditLogs: order.auditLogs.map((a) => ({
        id: a.id,
        action: a.action,
        success: a.success,
        message: a.message,
        createdAt: a.createdAt,
      })),
    };
  }

  // ── Extend — self-service mid-cycle capacity top-up ─────────────────

  private makeExtensionReferenceId(): string {
    const ts = Date.now().toString(36).toUpperCase();
    const rnd = randomBytes(4).toString("hex").toUpperCase();
    return `EXT-${ts}-${rnd}`;
  }

  private async nextExtensionReceipt(tx: Prisma.TransactionClient): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('EXTRCP'))`;
    const last = await tx.subscriptionExtensionOrder.findFirst({
      where: { receiptNumber: { startsWith: "EXTRCP" } },
      orderBy: { receiptNumber: "desc" },
      select: { receiptNumber: true },
    });
    const n = Number(last?.receiptNumber?.slice(6) ?? 0);
    return `EXTRCP${String(n + 1).padStart(6, "0")}`;
  }

  /** Loads the school's active subscription + computes the extend quote. Throws if not extendable. */
  private async quoteExtension(schoolId: string, resource: SubscriptionExtendResource, quantity: number) {
    const sub = await this.getSubscription(schoolId);
    if (!sub || sub.status !== "ACTIVE") {
      throw new ForbiddenException(MSG_EXPIRED);
    }
    const field = EXTEND_RESOURCE_FIELD[resource];
    const unitPrice = sub.plan[field.plan];
    if (unitPrice == null) {
      throw new BadRequestException(
        "Your plan does not support extending this resource. Contact Platform Administrator.",
      );
    }

    const cycleTotalDays = Math.max(
      1,
      daysUntil(sub.endDate, sub.startDate),
    );
    const cycleRemainingDays = Math.max(0, daysUntil(sub.endDate));
    const amount = prorateExtendAmount(
      Number(unitPrice),
      quantity,
      cycleTotalDays,
      cycleRemainingDays,
    );

    return { sub, unitPrice: Number(unitPrice), cycleTotalDays, cycleRemainingDays, amount };
  }

  /** School: preview the prorated cost before paying — no order created. */
  async previewSubscriptionExtension(schoolId: string, input: PreviewSubscriptionExtendInput) {
    const quote = await this.quoteExtension(schoolId, input.resource, input.quantity);
    return {
      resource: input.resource,
      quantity: input.quantity,
      unitPriceUsd: quote.unitPrice,
      cycleTotalDays: quote.cycleTotalDays,
      cycleRemainingDays: quote.cycleRemainingDays,
      amount: quote.amount,
      currency: "USD",
    };
  }

  async initiateSubscriptionExtension(
    schoolId: string,
    userId: string,
    input: PurchaseSubscriptionExtendInput,
  ) {
    const cfg = await this.requirePaymentsUnlocked();
    const quote = await this.quoteExtension(schoolId, input.resource, input.quantity);
    if (quote.amount <= 0) {
      throw new BadRequestException(
        "There is no time left in the current billing cycle to extend.",
      );
    }

    const channel =
      input.channel ?? (cfg.defaultMethod as "API_PURCHASE" | "HPP_PURCHASE");
    const paymentMethod = input.paymentMethod ?? "MWALLET_ACCOUNT";

    let payerAccount: string | null = null;
    if (input.payerAccount) {
      payerAccount = normalizeWaafiAccount(input.payerAccount);
      if (!/^\d{9,15}$/.test(payerAccount)) {
        throw new BadRequestException(
          "Invalid payer mobile number. Use international format, e.g. 252611111111.",
        );
      }
    }
    if (channel === "API_PURCHASE" && !payerAccount) {
      throw new BadRequestException(
        "payerAccount (mobile wallet number) is required for direct Waafi payment.",
      );
    }

    await this.expireStaleExtensionOrders(schoolId);

    if (channel === "API_PURCHASE") {
      const ringing = await this.prisma.subscriptionExtensionOrder.findFirst({
        where: {
          schoolId,
          channel: "API_PURCHASE",
          status: { in: ["PENDING", "PROCESSING"] },
          createdAt: { gt: new Date(Date.now() - STILL_ON_PHONE_MS) },
        },
        select: { id: true },
      });
      if (ringing) throw new ConflictException(ALREADY_WAITING);
    }

    const referenceId = this.makeExtensionReferenceId();
    const expiresAt = new Date(Date.now() + ORDER_TTL_MS);

    const order = await this.prisma.subscriptionExtensionOrder.create({
      data: {
        schoolId,
        subscriptionPlanId: quote.sub.planId,
        resource: input.resource,
        quantity: input.quantity,
        unitPriceUsd: quote.unitPrice,
        cycleTotalDays: quote.cycleTotalDays,
        cycleRemainingDays: quote.cycleRemainingDays,
        referenceId,
        invoiceId: referenceId,
        amount: quote.amount,
        currency: cfg.currency || "USD",
        status: "PENDING",
        paymentMethod,
        channel,
        payerAccount,
        initiatedByUserId: userId,
        expiresAt,
      },
    });

    this.auditExtension(order.id, schoolId, "CREATED", true, "Extension order created");

    if (cfg.simulationMode) {
      const simTxn = `SIM-${Date.now()}`;
      await this.prisma.subscriptionExtensionOrder.update({
        where: { id: order.id },
        data: {
          status: "PROCESSING",
          channel: "SIMULATION",
          waafiTransactionId: simTxn,
          responsePayload: {
            simulation: true,
            message: "Simulated WaafiPay approval",
            referenceId,
          } as Prisma.InputJsonValue,
        },
      });
      this.auditExtension(order.id, schoolId, "WAAFI_RESPONSE", true, "Simulated WaafiPay approval (simulation mode)");
      return this.activateExtensionOrder(order.id, {
        transactionId: simTxn,
        responsePayload: { simulation: true, referenceId },
      });
    }

    const creds = this.toWaafiCreds(cfg);
    const description = `Subscription extend: +${input.quantity} ${input.resource.toLowerCase()}`;

    if (channel === "HPP_PURCHASE") {
      if (!cfg.storeId || !cfg.hppKey) {
        const reason = "The hosted payment page is not set up. Pay with a mobile wallet number instead.";
        await this.failExtensionOrder(order.id, schoolId, reason);
        throw new BadRequestException(reason);
      }
      const callbackBase =
        cfg.callbackBaseUrl?.replace(/\/+$/, "") ||
        process.env.WAAFI_CALLBACK_BASE_URL?.replace(/\/+$/, "");
      if (!callbackBase) {
        await this.failExtensionOrder(
          order.id,
          schoolId,
          "Callback base URL is not configured by Super Admin.",
        );
        throw new ConflictException(
          "Payment callbacks are not configured. Contact platform administrator.",
        );
      }

      const result = await waafiHppPurchase(creds, {
        accountNo: payerAccount ?? undefined,
        referenceId,
        amount: quote.amount,
        currency: order.currency,
        description,
        successCallbackUrl: `${callbackBase}/api/subscriptions/extensions/waafi/callback/success`,
        failureCallbackUrl: `${callbackBase}/api/subscriptions/extensions/waafi/callback/failure`,
      });

      await this.prisma.subscriptionExtensionOrder.update({
        where: { id: order.id },
        data: {
          status: result.ok ? "PROCESSING" : "FAILED",
          waafiRequestId: result.requestId,
          waafiOrderId: result.orderId ?? null,
          hppUrl: result.hppUrl ?? result.directPaymentLink ?? null,
          requestPayload: result.requestBody as Prisma.InputJsonValue,
          responsePayload: result.raw as Prisma.InputJsonValue,
          failureReason: result.ok ? null : result.responseMsg,
        },
      });

      this.auditExtension(order.id, schoolId, "WAAFI_RESPONSE", result.ok, result.ok ? "HPP session created" : (result.responseMsg ?? "HPP session failed"));

      if (!result.ok) {
        throw new BadRequestException(waafiFriendlyFailureMessage(result));
      }

      return this.getExtensionOrderReceipt(schoolId, order.id);
    }

    // Direct API_PURCHASE: the request is on the payer's phone from here on, so
    // the order says so before the call and a restart cannot lose track of it.
    await this.prisma.subscriptionExtensionOrder.update({
      where: { id: order.id },
      data: { status: "PROCESSING" },
    });
    const work = this.settleExtensionPurchase(
      order.id,
      schoolId,
      waafiApiPurchase(creds, {
        accountNo: payerAccount!,
        referenceId,
        invoiceId: referenceId,
        amount: quote.amount,
        currency: order.currency,
        description,
        paymentMethod,
      }),
    );
    const answer = await answerWithin(work, ANSWER_NOW_MS);
    if (!answer) {
      // Still ringing. The work goes on without this request.
      work.catch((e) =>
        this.logger.error(`Payment ${referenceId} could not be settled: ${e instanceof Error ? e.message : e}`),
      );
    } else if (answer.value) {
      throw new BadRequestException(answer.value);
    }
    return this.getExtensionOrderReceipt(schoolId, order.id);
  }

  /**
   * Hear WaafiPay out and record what it said. Returns the reason to show when
   * the payment was refused, nothing when it went through or is still unknown.
   */
  private async settleExtensionPurchase(
    orderId: string,
    schoolId: string,
    call: Promise<WaafiPurchaseResult>,
  ): Promise<string | null> {
    const result = await call;
    const unanswered = isUnanswered(result);
    await keepTrying(() =>
      this.prisma.subscriptionExtensionOrder.update({
        where: { id: orderId },
        data: {
          status: result.ok || unanswered ? "PROCESSING" : "FAILED",
          waafiRequestId: result.requestId,
          waafiTransactionId: result.transactionId ?? null,
          waafiIssuerTxnId: result.issuerTransactionId ?? null,
          requestPayload: result.requestBody as Prisma.InputJsonValue,
          responsePayload: result.raw as Prisma.InputJsonValue,
          failureReason: result.ok ? null : unanswered ? NO_ANSWER : result.responseMsg,
        },
      }),
    );
    this.auditExtension(orderId, schoolId, "WAAFI_RESPONSE", result.ok, result.ok ? "Waafi purchase approved" : unanswered ? NO_ANSWER : (result.responseMsg || "Waafi purchase failed"));
    if (unanswered) return null;
    if (!result.ok) return waafiFriendlyFailureMessage(result);

    await keepTrying(() =>
      this.activateExtensionOrder(orderId, {
        transactionId: result.transactionId,
        issuerTransactionId: result.issuerTransactionId,
        responsePayload: result.raw,
      }),
    );
    return null;
  }

  async handleExtensionCallback(kind: "success" | "failure", payload: Record<string, unknown>) {
    const referenceId = String(
      payload.referenceId ?? payload.ReferenceId ?? payload.invoiceId ?? payload.InvoiceId ?? "",
    ).trim();
    if (!referenceId) return { ok: false, message: "Missing referenceId" };

    const order = await this.prisma.subscriptionExtensionOrder.findUnique({
      where: { referenceId },
    });
    if (!order) return { ok: false, message: "Unknown payment reference" };

    if (order.status === "SUCCESS") {
      return { ok: true, message: "Already activated", orderId: order.id };
    }

    await this.prisma.subscriptionExtensionOrder.update({
      where: { id: order.id },
      data: { callbackPayload: payload as Prisma.InputJsonValue },
    });

    this.auditExtension(order.id, order.schoolId, "CALLBACK", kind === "success", `Waafi ${kind} callback received`);

    if (kind === "failure") {
      await this.failExtensionOrder(
        order.id,
        order.schoolId,
        String(payload.responseMsg ?? payload.message ?? "Payment failed"),
      );
      return { ok: false, message: "Payment marked failed", orderId: order.id };
    }

    // Unsigned public callback — never trust its body; see the subscription
    // callback above. Verification with Waafi is the only path to activation.
    return this.verifyAndActivateExtension(order.id);
  }

  async verifyAndActivateExtension(orderId: string, schoolId?: string) {
    const order = await this.prisma.subscriptionExtensionOrder.findUnique({
      where: { id: orderId },
    });
    if (!order) throw new NotFoundException("Payment order not found.");
    if (schoolId && order.schoolId !== schoolId) {
      throw new ForbiddenException("Payment order does not belong to this school.");
    }
    if (order.status === "SUCCESS") {
      return this.getExtensionOrderReceipt(order.schoolId, order.id);
    }
    if (order.status === "CANCELLED") {
      throw new ConflictException(`Payment is ${order.status}.`);
    }
    if (order.expiresAt && order.expiresAt < new Date() && order.status === "PENDING") {
      await this.failExtensionOrder(order.id, order.schoolId, "Payment order expired.", "EXPIRED");
      throw new BadRequestException("Payment order expired.");
    }

    const cfg = await this.ensureWaafiConfig();
    // WaafiPay answers "was this paid?" only to a merchant with a hosted-page key.
    if (!cfg.storeId || !cfg.hppKey) {
      throw new BadRequestException(order.failureReason === NO_ANSWER || order.status !== "FAILED" ? NOT_KNOWN_YET : (order.failureReason ?? NOT_KNOWN_YET));
    }
    const info = await waafiGetTranInfo(this.toWaafiCreds(cfg), order.referenceId);

    await this.prisma.subscriptionExtensionOrder.update({
      where: { id: order.id },
      data: { verifyPayload: info.raw as Prisma.InputJsonValue },
    });

    this.auditExtension(
      order.id,
      order.schoolId,
      "VERIFY",
      info.ok,
      info.ok
        ? `Verified with Waafi (${info.status ?? info.tranStatusDesc})`
        : info.raw.responseMsg || "Verification failed",
    );

    if (!info.ok) {
      throw new BadRequestException(
        info.raw.responseMsg
          ? waafiFriendlyFailureMessage(info.raw)
          : "Payment not yet confirmed by WaafiPay. Try again shortly.",
      );
    }

    return this.activateExtensionOrder(order.id, {
      transactionId: info.transactionId,
      responsePayload: info.raw,
    });
  }

  /**
   * Adds the paid-for capacity to the school's CURRENT subscription only —
   * unlike activateSubscriptionOrder, this never touches planId/startDate/
   * endDate, so the top-up is scoped to this cycle and resets on renewal
   * (see assignSubscription/activateSubscriptionOrder, which zero extra*).
   */
  private async activateExtensionOrder(
    orderId: string,
    opts: { transactionId?: string; issuerTransactionId?: string; responsePayload?: unknown } = {},
  ) {
    if (opts.transactionId) {
      const dup = await this.prisma.subscriptionExtensionOrder.findFirst({
        where: { waafiTransactionId: opts.transactionId, id: { not: orderId }, status: "SUCCESS" },
      });
      if (dup) {
        throw new ConflictException(
          "This Waafi transaction was already applied to another order.",
        );
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.subscriptionExtensionOrder.findUnique({
        where: { id: orderId },
        include: { plan: true },
      });
      if (!order) throw new NotFoundException("Payment order not found.");

      if (order.status === "SUCCESS") {
        return { order, alreadyActive: true };
      }
      // Only reached once WaafiPay (or the platform owner) says the money
      // arrived, so an order we had given up on is still honoured.
      if (order.status === "CANCELLED") {
        throw new ConflictException(`Cannot activate payment in status ${order.status}.`);
      }
      // One of two callers at the same moment gets the row; the other sees SUCCESS.
      const claimed = await tx.subscriptionExtensionOrder.updateMany({
        where: { id: order.id, status: { not: "SUCCESS" } },
        data: { status: "SUCCESS" },
      });
      if (claimed.count === 0) return { order, alreadyActive: true };

      const receiptNumber = order.receiptNumber ?? (await this.nextExtensionReceipt(tx));

      const updated = await tx.subscriptionExtensionOrder.update({
        where: { id: order.id },
        data: {
          status: "SUCCESS",
          receiptNumber,
          waafiTransactionId: opts.transactionId ?? order.waafiTransactionId ?? null,
          waafiIssuerTxnId: opts.issuerTransactionId ?? order.waafiIssuerTxnId ?? null,
          responsePayload:
            opts.responsePayload !== undefined
              ? (opts.responsePayload as Prisma.InputJsonValue)
              : undefined,
          paidAt: new Date(),
          activatedAt: new Date(),
          failureReason: null,
        },
        include: { plan: true },
      });

      const field = EXTEND_RESOURCE_FIELD[order.resource as SubscriptionExtendResource];
      await tx.schoolSubscription.update({
        where: { schoolId: order.schoolId },
        data: { [field.extra]: { increment: order.quantity } },
      });

      return { order: updated, alreadyActive: false };
    });

    if (!result.alreadyActive) {
      this.auditExtension(
        result.order.id,
        result.order.schoolId,
        "ACTIVATED",
        true,
        `Extension activated — +${result.order.quantity} ${result.order.resource.toLowerCase()}`,
      );
    }

    return this.getExtensionOrderReceipt(result.order.schoolId, result.order.id);
  }

  private async failExtensionOrder(
    orderId: string,
    schoolId: string,
    reason: string,
    status: "FAILED" | "EXPIRED" | "CANCELLED" = "FAILED",
  ) {
    await this.prisma.subscriptionExtensionOrder.update({
      where: { id: orderId },
      data: { status, failureReason: reason },
    });
    this.auditExtension(orderId, schoolId, status === "EXPIRED" ? "EXPIRED" : "FAILED", false, reason);
  }

  async expireStaleExtensionOrders(schoolId?: string) {
    const where: Prisma.SubscriptionExtensionOrderWhereInput = {
      status: { in: ["PENDING", "PROCESSING"] },
      expiresAt: { lt: new Date() },
      ...(schoolId ? { schoolId } : {}),
    };
    const stale = await this.prisma.subscriptionExtensionOrder.findMany({ where, take: 100 });
    for (const o of stale) {
      await this.failExtensionOrder(o.id, o.schoolId, o.channel === "API_PURCHASE" ? NO_ANSWER : "Payment order timed out.", "EXPIRED");
    }
    return { expired: stale.length };
  }

  async listSchoolExtensionOrders(schoolId: string) {
    await this.expireStaleExtensionOrders(schoolId);
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.subscriptionExtensionOrder.findMany({
        where: { schoolId },
        include: { plan: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    );
  }

  async getExtensionOrderReceipt(schoolId: string, orderId: string) {
    const order = await this.prisma.forTenant(schoolId, (tx) =>
      tx.subscriptionExtensionOrder.findFirst({
        where: { id: orderId, schoolId },
        include: {
          plan: { select: { id: true, name: true } },
        },
      }),
    );
    if (!order) throw new NotFoundException("Payment order not found.");

    return {
      id: order.id,
      referenceId: order.referenceId,
      invoiceId: order.invoiceId,
      receiptNumber: order.receiptNumber,
      status: order.status,
      resource: order.resource,
      quantity: order.quantity,
      unitPriceUsd: order.unitPriceUsd,
      cycleTotalDays: order.cycleTotalDays,
      cycleRemainingDays: order.cycleRemainingDays,
      amount: order.amount,
      currency: order.currency,
      channel: order.channel,
      paymentMethod: order.paymentMethod,
      payerAccount: order.payerAccount,
      hppUrl: order.hppUrl,
      waafiTransactionId: order.waafiTransactionId,
      failureReason: order.failureReason,
      paidAt: order.paidAt,
      activatedAt: order.activatedAt,
      expiresAt: order.expiresAt,
      createdAt: order.createdAt,
      plan: order.plan,
    };
  }
}
