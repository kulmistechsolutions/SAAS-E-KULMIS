import { z } from "zod";
import { entityStatusSchema } from "./academics";

/**
 * A division ("waax"): one named part of a school that runs as several under
 * one administration. It only labels classes, so the same people keep using
 * the same screens and narrow them to one part when they want to.
 */
export const createDivisionSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  orderIndex: z.number().int().optional(),
});
export type CreateDivisionInput = z.infer<typeof createDivisionSchema>;

export const updateDivisionSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    orderIndex: z.number().int().optional(),
    status: entityStatusSchema.optional(),
  })
  .refine((o) => Object.keys(o).length > 0, { message: "Nothing to update" });
export type UpdateDivisionInput = z.infer<typeof updateDivisionSchema>;

/** Put classes into a division; null takes them out of whichever they are in. */
export const assignDivisionSchema = z.object({
  classIds: z.array(z.string().min(1)).min(1).max(500),
  divisionId: z.string().min(1).nullable(),
});
export type AssignDivisionInput = z.infer<typeof assignDivisionSchema>;
