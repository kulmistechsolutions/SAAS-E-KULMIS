import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import type { PlatformPrompt } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import type { AuthUser } from "../auth/auth.types";
import type { PlatformAdminCtx } from "../platform/platform.types";

/**
 * Messages and questions from the platform owner to school staff.
 *
 * The platform writes a prompt once; each school's people meet it on the
 * pages it was aimed at, a limited number of times, and may close it or
 * answer it. The platform then sees, school by school, who saw it, who
 * answered and who has not yet.
 */

export const PROMPT_PAGES = [
  "/dashboard",
  "/students",
  "/teachers",
  "/attendance",
  "/finance",
  "/salary",
  "/expenses",
  "/examinations",
  "/reports",
  "/sms",
  "/settings",
] as const;

const promptSchema = z
  .object({
    kind: z.enum(["ANNOUNCEMENT", "QUESTION"]),
    tone: z.enum(["INFO", "OFFER", "UPDATE", "WARNING"]).default("INFO"),
    display: z.enum(["MODAL", "BANNER"]).default("MODAL"),
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(4000),
    choices: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
    allowText: z.boolean().default(true),
    ctaLabel: z.string().trim().max(60).nullish(),
    ctaUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => !v || v.startsWith("/") || /^https:\/\//i.test(v), {
        message: "Link must start with / or https://",
      })
      .nullish(),
    pages: z.array(z.enum(PROMPT_PAGES)).default([]),
    roles: z.array(z.string().min(1).max(40)).max(20).default(["ADMINISTRATOR", "SUPER_ADMINISTRATOR"]),
    schoolIds: z.array(z.string().min(1).max(40)).max(5000).default([]),
    maxViews: z.number().int().min(0).max(100).default(3),
    dismissible: z.boolean().default(true),
    status: z.enum(["ACTIVE", "PAUSED", "ENDED"]).default("ACTIVE"),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().nullish(),
  })
  .refine((p) => p.kind === "QUESTION" || p.choices.length === 0, {
    message: "Only a question has answer choices",
    path: ["choices"],
  })
  .refine((p) => p.kind !== "QUESTION" || p.allowText || p.choices.length > 0, {
    message: "A question needs answer choices or a text box",
    path: ["allowText"],
  });

const answerSchema = z
  .object({
    choice: z.string().trim().max(80).nullish(),
    text: z.string().trim().max(4000).nullish(),
  })
  .refine((a) => !!a.choice || !!a.text, { message: "Write an answer first" });

/** Whether a prompt is meant for this person right now (dates, school, role). */
export function promptTargets(
  p: Pick<PlatformPrompt, "status" | "startsAt" | "endsAt" | "schoolIds" | "roles">,
  schoolId: string,
  role: string,
  now = new Date(),
): boolean {
  if (p.status !== "ACTIVE") return false;
  if (p.startsAt > now) return false;
  if (p.endsAt && p.endsAt <= now) return false;
  if (p.schoolIds.length && !p.schoolIds.includes(schoolId)) return false;
  // A school's SUPER_ADMINISTRATOR is its owner: whatever reaches the
  // administrator reaches them too.
  const roles = p.roles.includes("ADMINISTRATOR") ? [...p.roles, "SUPER_ADMINISTRATOR"] : p.roles;
  if (roles.length && !roles.includes(role)) return false;
  return true;
}

@Injectable()
export class PlatformPromptsService {
  constructor(private readonly prisma: PrismaService) {}

  // ── Platform side ──────────────────────────────────────────────────────

  parse(body: unknown) {
    const parsed = promptSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const p = parsed.data;
    return {
      ...p,
      ctaLabel: p.ctaLabel || null,
      ctaUrl: p.ctaUrl || null,
      endsAt: p.endsAt ?? null,
      // A plain announcement has nothing to answer.
      allowText: p.kind === "QUESTION" ? p.allowText : false,
    };
  }

  async create(admin: PlatformAdminCtx, body: unknown) {
    const data = this.parse(body);
    const prompt = await this.prisma.platformPrompt.create({
      data: { ...data, createdBy: admin.username },
    });
    await this.audit(admin, "PROMPT_CREATED", { id: prompt.id, title: prompt.title });
    return prompt;
  }

  async update(admin: PlatformAdminCtx, id: string, body: unknown) {
    await this.mustExist(id);
    const data = this.parse(body);
    const prompt = await this.prisma.platformPrompt.update({ where: { id }, data });
    await this.audit(admin, "PROMPT_UPDATED", { id, title: prompt.title, status: prompt.status });
    return prompt;
  }

  async setStatus(admin: PlatformAdminCtx, id: string, status: unknown) {
    const s = z.enum(["ACTIVE", "PAUSED", "ENDED"]).safeParse(status);
    if (!s.success) throw new BadRequestException("Unknown status");
    await this.mustExist(id);
    const prompt = await this.prisma.platformPrompt.update({ where: { id }, data: { status: s.data } });
    await this.audit(admin, "PROMPT_STATUS", { id, status: s.data });
    return prompt;
  }

  /** Every prompt with its headline numbers, newest first. */
  async list() {
    const [prompts, schools] = await Promise.all([
      this.prisma.platformPrompt.findMany({ orderBy: { createdAt: "desc" }, take: 200 }),
      this.prisma.school.findMany({ where: { status: "ACTIVE" }, select: { id: true } }),
    ]);
    if (!prompts.length) return [];
    const ids = prompts.map((p) => p.id);
    const [views, responses] = await Promise.all([
      this.prisma.platformPromptView.findMany({
        where: { promptId: { in: ids } },
        select: { promptId: true, schoolId: true, views: true, dismissedAt: true },
      }),
      this.prisma.platformPromptResponse.findMany({
        where: { promptId: { in: ids } },
        select: { promptId: true, schoolId: true },
      }),
    ]);
    const activeSchoolIds = schools.map((s) => s.id);
    return prompts.map((p) => {
      const v = views.filter((x) => x.promptId === p.id);
      const r = responses.filter((x) => x.promptId === p.id);
      const targeted = p.schoolIds.length
        ? p.schoolIds.filter((id) => activeSchoolIds.includes(id)).length
        : activeSchoolIds.length;
      const answeredSchools = new Set(r.map((x) => x.schoolId)).size;
      return {
        ...p,
        stats: {
          targetedSchools: targeted,
          seenSchools: new Set(v.map((x) => x.schoolId)).size,
          seenPeople: v.length,
          totalViews: v.reduce((a, x) => a + x.views, 0),
          closed: v.filter((x) => x.dismissedAt).length,
          responses: r.length,
          answeredSchools,
          pendingSchools: Math.max(0, targeted - answeredSchools),
        },
      };
    });
  }

  /** One prompt, school by school: who saw it, who answered, who has not. */
  async detail(id: string) {
    const prompt = await this.mustExist(id);
    const [schools, views, responses] = await Promise.all([
      this.prisma.school.findMany({
        where: prompt.schoolIds.length
          ? { id: { in: prompt.schoolIds } }
          : { status: "ACTIVE" },
        select: { id: true, name: true, subdomain: true },
        orderBy: { name: "asc" },
      }),
      this.prisma.platformPromptView.findMany({ where: { promptId: id } }),
      this.prisma.platformPromptResponse.findMany({
        where: { promptId: id },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const byId = new Map(schools.map((s) => [s.id, s]));
    const rows = schools.map((s) => {
      const v = views.filter((x) => x.schoolId === s.id);
      const r = responses.filter((x) => x.schoolId === s.id);
      return {
        schoolId: s.id,
        name: s.name,
        subdomain: s.subdomain,
        seenPeople: v.length,
        totalViews: v.reduce((a, x) => a + x.views, 0),
        lastSeenAt: v.reduce<Date | null>((a, x) => (!a || x.lastSeenAt > a ? x.lastSeenAt : a), null),
        closed: v.filter((x) => x.dismissedAt).length,
        responses: r.length,
        state: r.length ? "ANSWERED" : v.length ? "SEEN" : "NOT_SEEN",
      };
    });
    const choiceCounts: Record<string, number> = {};
    for (const r of responses) if (r.choice) choiceCounts[r.choice] = (choiceCounts[r.choice] ?? 0) + 1;
    return {
      prompt,
      schools: rows,
      choiceCounts,
      responses: responses.map((r) => ({
        id: r.id,
        schoolId: r.schoolId,
        schoolName: byId.get(r.schoolId)?.name ?? r.schoolId,
        subdomain: byId.get(r.schoolId)?.subdomain ?? "",
        username: r.username,
        choice: r.choice,
        text: r.text,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
    };
  }

  // ── School side ────────────────────────────────────────────────────────

  /**
   * What this person should still be shown. A support session from the
   * platform sees nothing and leaves no trace: it is not the school.
   */
  async activeFor(me: AuthUser) {
    if (me.impersonatedBy || me.scope === "BILLING") return [];
    const now = new Date();
    const prompts = await this.prisma.platformPrompt.findMany({
      where: {
        status: "ACTIVE",
        startsAt: { lte: now },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }],
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    const mine = prompts.filter((p) => promptTargets(p, me.schoolId, me.role, now));
    if (!mine.length) return [];
    const ids = mine.map((p) => p.id);
    const [views, answers] = await this.prisma.forTenant(me.schoolId, (tx) =>
      Promise.all([
        tx.platformPromptView.findMany({ where: { userId: me.userId, promptId: { in: ids } } }),
        tx.platformPromptResponse.findMany({
          where: { userId: me.userId, promptId: { in: ids } },
          select: { promptId: true },
        }),
      ]),
    );
    const answered = new Set(answers.map((a) => a.promptId));
    return mine
      .filter((p) => {
        if (answered.has(p.id)) return false;
        const v = views.find((x) => x.promptId === p.id);
        if (v?.dismissedAt) return false;
        if (p.maxViews > 0 && (v?.views ?? 0) >= p.maxViews) return false;
        return true;
      })
      .map((p) => ({
        id: p.id,
        kind: p.kind,
        tone: p.tone,
        display: p.display,
        title: p.title,
        body: p.body,
        choices: p.choices,
        allowText: p.allowText,
        ctaLabel: p.ctaLabel,
        ctaUrl: p.ctaUrl,
        pages: p.pages,
        dismissible: p.dismissible,
      }));
  }

  /** Count one showing. The page calls this once per prompt per visit. */
  async seen(me: AuthUser, id: string) {
    if (me.impersonatedBy) return { ok: true };
    await this.mustTarget(me, id);
    const now = new Date();
    await this.prisma.forTenant(me.schoolId, (tx) =>
      tx.platformPromptView.upsert({
        where: { promptId_userId: { promptId: id, userId: me.userId } },
        create: { promptId: id, schoolId: me.schoolId, userId: me.userId, views: 1 },
        update: { views: { increment: 1 }, lastSeenAt: now },
      }),
    );
    return { ok: true };
  }

  async dismiss(me: AuthUser, id: string) {
    if (me.impersonatedBy) return { ok: true };
    const p = await this.mustTarget(me, id);
    if (!p.dismissible) throw new BadRequestException("This message asks for an answer");
    const now = new Date();
    await this.prisma.forTenant(me.schoolId, (tx) =>
      tx.platformPromptView.upsert({
        where: { promptId_userId: { promptId: id, userId: me.userId } },
        create: { promptId: id, schoolId: me.schoolId, userId: me.userId, views: 1, dismissedAt: now },
        update: { dismissedAt: now, lastSeenAt: now },
      }),
    );
    return { ok: true };
  }

  async respond(me: AuthUser, id: string, body: unknown) {
    if (me.impersonatedBy) throw new BadRequestException("A support session cannot answer for the school");
    const p = await this.mustTarget(me, id);
    if (p.kind !== "QUESTION") throw new BadRequestException("This message is not a question");
    const parsed = answerSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const choice = parsed.data.choice || null;
    const text = parsed.data.text || null;
    if (choice && !p.choices.includes(choice)) throw new BadRequestException("Unknown choice");
    if (text && !p.allowText) throw new BadRequestException("This question takes a choice only");
    const now = new Date();
    await this.prisma.forTenant(me.schoolId, async (tx) => {
      await tx.platformPromptResponse.upsert({
        where: { promptId_userId: { promptId: id, userId: me.userId } },
        create: { promptId: id, schoolId: me.schoolId, userId: me.userId, username: me.username, choice, text },
        update: { choice, text, username: me.username },
      });
      await tx.platformPromptView.upsert({
        where: { promptId_userId: { promptId: id, userId: me.userId } },
        create: { promptId: id, schoolId: me.schoolId, userId: me.userId, views: 1 },
        update: { lastSeenAt: now },
      });
    });
    return { ok: true };
  }

  // ── helpers ────────────────────────────────────────────────────────────

  private async mustExist(id: string) {
    const p = await this.prisma.platformPrompt.findUnique({ where: { id } });
    if (!p) throw new NotFoundException("Message not found");
    return p;
  }

  /** A school may only touch a prompt that is aimed at it. */
  private async mustTarget(me: AuthUser, id: string) {
    const p = await this.prisma.platformPrompt.findUnique({ where: { id } });
    if (!p || !promptTargets(p, me.schoolId, me.role)) throw new NotFoundException("Message not found");
    return p;
  }

  private async audit(admin: PlatformAdminCtx, action: string, value: Record<string, unknown>) {
    await this.prisma.platformAuditLog
      .create({
        data: {
          adminId: admin.adminId,
          username: admin.username,
          action,
          module: "prompts",
          newValue: JSON.parse(JSON.stringify(value)),
        },
      })
      .catch(() => undefined);
  }
}
