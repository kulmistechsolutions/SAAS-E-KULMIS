import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { cardBatchSettingsSchema } from "./card-designs.service";

/** They are all sent to the page at once, pictures included. */
const MAX_SAVED = 40;

/** The whole card, less what belongs to one print run: the date and the exam. */
export const savedDesignSettingsSchema = cardBatchSettingsSchema
  .pick({ design: true, layout: true, accent: true, labels: true, custom: true })
  .extend({ examOffice: z.string().max(300) });

const name = z.string().trim().min(1).max(60);
const divisionIds = z.array(z.string().min(1).max(40)).max(50);

export const createSavedDesignSchema = z.object({
  name,
  cardType: z.enum(["STUDENT_ID", "EXAM_CARD", "CLEARANCE_CARD", "CUSTOM_CARD"]),
  styleId: z.string().min(1).max(60),
  settings: savedDesignSettingsSchema,
  divisionIds: divisionIds.default([]),
});
export type CreateSavedDesignInput = z.infer<typeof createSavedDesignSchema>;

export const updateSavedDesignSchema = z
  .object({ name, divisionIds, settings: savedDesignSettingsSchema })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");
export type UpdateSavedDesignInput = z.infer<typeof updateSavedDesignSchema>;

const LOCKED = "This design is locked. Unlock it first to change it.";

/**
 * ID card designs a school keeps by name, for every division to use.
 *
 * The lock is held here, not only on the page: a locked design refuses every
 * change until it is unlocked, whoever asks and from whatever screen.
 */
@Injectable()
export class SavedCardDesignsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(schoolId: string) {
    const rows = await this.prisma.forTenant(schoolId, (tx) =>
      tx.savedCardDesign.findMany({ where: { schoolId }, orderBy: { name: "asc" } }),
    );
    return rows.map(present);
  }

  async create(schoolId: string, userId: string, input: CreateSavedDesignInput) {
    return this.oneName(() =>
      this.prisma.forTenant(schoolId, async (tx) => {
        if ((await tx.savedCardDesign.count({ where: { schoolId } })) >= MAX_SAVED) {
          throw new BadRequestException(`A school can keep up to ${MAX_SAVED} designs. Delete one you no longer use.`);
        }
        return present(await tx.savedCardDesign.create({ data: { schoolId, updatedByUserId: userId, ...input } }));
      }),
    );
  }

  async update(schoolId: string, userId: string, id: string, input: UpdateSavedDesignInput) {
    return this.oneName(() => this.change(schoolId, id, { ...input, updatedByUserId: userId }, { lockedAt: null }));
  }

  async setLocked(schoolId: string, id: string, locked: boolean) {
    return this.change(schoolId, id, { lockedAt: locked ? new Date() : null }, {});
  }

  async remove(schoolId: string, id: string): Promise<{ removed: number }> {
    const { count } = await this.prisma.forTenant(schoolId, (tx) =>
      tx.savedCardDesign.deleteMany({ where: { id, schoolId, lockedAt: null } }),
    );
    if (!count) await this.refuse(schoolId, id);
    return { removed: count };
  }

  /** The lock is part of the write itself, so one set a moment ago still holds. */
  private async change(
    schoolId: string,
    id: string,
    data: Prisma.SavedCardDesignUncheckedUpdateManyInput,
    only: { lockedAt?: null },
  ) {
    const row = await this.prisma.forTenant(schoolId, async (tx) => {
      const { count } = await tx.savedCardDesign.updateMany({ where: { id, schoolId, ...only }, data });
      return count ? tx.savedCardDesign.findFirst({ where: { id, schoolId } }) : null;
    });
    if (!row) return this.refuse(schoolId, id);
    return present(row);
  }

  private async refuse(schoolId: string, id: string): Promise<never> {
    const there = await this.prisma.forTenant(schoolId, (tx) =>
      tx.savedCardDesign.findFirst({ where: { id, schoolId }, select: { id: true } }),
    );
    if (there) throw new ConflictException(LOCKED);
    throw new NotFoundException("Design not found");
  }

  private async oneName<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new ConflictException("Another design already has this name.");
      }
      throw e;
    }
  }
}

function present(r: Prisma.SavedCardDesignGetPayload<object>) {
  return {
    id: r.id,
    name: r.name,
    cardType: r.cardType,
    styleId: r.styleId,
    settings: r.settings,
    divisionIds: r.divisionIds,
    locked: r.lockedAt !== null,
    updatedAt: r.updatedAt.toISOString(),
  };
}
