import { z } from "zod";
import { createSchoolSchema } from "./platform";

/** What the Super Admin may allow a platform user to do. Nothing by default. */
export const AGENT_PERMISSIONS = [
  "schools.create",
  "schools.viewAll",
  "subscriptions.assign",
] as const;
export type AgentPermission = (typeof AGENT_PERMISSIONS)[number];

const usd = z.number().min(0).max(100_000).multipleOf(0.01);
const phone = z.string().trim().max(30).optional();
const password = z.string().min(8, "Password must be at least 8 characters").max(200);

/** What the agent earns for each paid month of a plan; 0 means nothing agreed. */
export const agentRateSchema = z.object({ planId: z.string().min(1), amountUsd: usd });

export const createAgentSchema = z.object({
  name: z.string().trim().min(2).max(100),
  username: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[A-Za-z0-9._-]+$/, "Letters, numbers, dot, dash and underscore only"),
  password,
  phone,
  permissions: z.array(z.enum(AGENT_PERMISSIONS)).max(20).default([]),
  rates: z.array(agentRateSchema).max(50).default([]),
});
export type CreateAgentInput = z.infer<typeof createAgentSchema>;

export const updateAgentSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone,
  isActive: z.boolean().optional(),
  permissions: z.array(z.enum(AGENT_PERMISSIONS)).max(20).optional(),
  rates: z.array(agentRateSchema).max(50).optional(),
  password: password.optional(),
});
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>;

/** The amount on the screen, so money that arrived meanwhile is not paid unseen. */
export const payAgentSchema = z.object({
  amountUsd: usd,
  method: z.string().trim().max(60).optional(),
  note: z.string().trim().max(300).optional(),
});
export type PayAgentInput = z.infer<typeof payAgentSchema>;

/** Money a school paid outside the system, in cash for example. */
export const agentCashSchema = z.object({
  schoolId: z.string().min(1),
  planId: z.string().min(1),
  months: z.number().int().min(1).max(24),
  paidUsd: usd.refine((n) => n > 0, "Amount is required"),
  note: z.string().trim().max(300).optional(),
});
export type AgentCashInput = z.infer<typeof agentCashSchema>;

/** An agent may not hand out a longer trial than the usual week. */
export const AGENT_TRIAL_DAYS = 7;
export const agentCreateSchoolSchema = createSchoolSchema.extend({
  trialDays: z.number().int().min(0).max(AGENT_TRIAL_DAYS).optional(),
});
