import type {
  AgentCashInput,
  AgentPermission,
  CreateAgentInput,
  CreateSchoolInput,
  PayAgentInput,
  UpdateAgentInput,
} from "@ekulmis/shared";
import { platformFetch } from "./api";

export type AgentSchoolState = "ACTIVE" | "TRIAL" | "EXPIRED" | "SUSPENDED";

export interface AgentTotals {
  balance: number;
  payments: number;
  thisMonth: number;
  earned: number;
  paidOut: number;
}

export interface AgentSchool {
  id: string;
  name: string;
  subdomain: string;
  state: AgentSchoolState;
  planName: string | null;
  endsAt: string | null;
  students: number;
  lastPaidAt: string | null;
  createdAt: string;
  mine?: boolean;
}

export interface AgentCommissionRow {
  id: string;
  schoolName: string;
  planName: string;
  months: number;
  paidUsd: number;
  rateUsd: number;
  amountUsd: number;
  paidAt: string;
  note: string | null;
  byHand: boolean;
  settled: boolean;
}

export interface AgentPayoutRow {
  id: string;
  amountUsd: number;
  payments: number;
  method: string | null;
  note: string | null;
  paidBy: string | null;
  createdAt: string;
}

export interface AgentRow extends AgentTotals {
  id: string;
  username: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  schools: number;
  activeSchools: number;
}

export interface AgentDetail {
  agent: {
    id: string;
    username: string;
    name: string;
    phone: string | null;
    isActive: boolean;
    permissions: AgentPermission[];
    createdAt: string;
  };
  rates: { planId: string; amountUsd: number }[];
  schools: AgentSchool[];
  totals: AgentTotals;
  commissions: AgentCommissionRow[];
  payouts: AgentPayoutRow[];
}

export interface AgentPlan {
  id: string;
  name: string;
  priceUsd: number | null;
  maxStudents: number | null;
  durationDays: number;
  commissionUsd: number;
}

export interface AgentOverview {
  permissions: AgentPermission[];
  totals: AgentTotals;
  schools: AgentSchool[];
  plans: AgentPlan[];
  commissions: AgentCommissionRow[];
  payouts: AgentPayoutRow[];
}

export interface AssignableSchool {
  id: string;
  name: string;
  subdomain: string;
  agent: { id: string; name: string } | null;
}

// ── Super Admin ──
const A = "/platform/agents";
export const fetchAgents = () => platformFetch<AgentRow[]>(A);
export const fetchAgent = (id: string) => platformFetch<AgentDetail>(`${A}/${id}`);
export const createAgent = (body: CreateAgentInput) =>
  platformFetch<{ id: string }>(A, { method: "POST", body });
export const updateAgent = (id: string, body: UpdateAgentInput) =>
  platformFetch(`${A}/${id}`, { method: "PATCH", body });
export const payAgent = (id: string, body: PayAgentInput) =>
  platformFetch<{ amountUsd: number }>(`${A}/${id}/payouts`, { method: "POST", body });
export const recordAgentCash = (id: string, body: AgentCashInput) =>
  platformFetch<{ amountUsd: number }>(`${A}/${id}/cash`, { method: "POST", body });
export const removeAgentCash = (id: string, commissionId: string) =>
  platformFetch(`${A}/${id}/cash/${commissionId}`, { method: "DELETE" });
export const fetchAssignableSchools = () => platformFetch<AssignableSchool[]>(`${A}/schools`);
export const setSchoolAgent = (schoolId: string, agentId: string | null) =>
  platformFetch(`${A}/schools/${schoolId}`, { method: "PUT", body: { agentId } });

// ── The agent ──
const ME = "/platform/agent";
export const fetchAgentOverview = () => platformFetch<AgentOverview>(`${ME}/overview`);
export const createAgentSchool = (body: CreateSchoolInput) =>
  platformFetch<{ school: { name: string } }>(`${ME}/schools`, { method: "POST", body });
export const assignAgentPlan = (schoolId: string, planId: string) =>
  platformFetch(`${ME}/schools/${schoolId}/plan`, { method: "POST", body: { planId } });
export const changeAgentPassword = (current: string, next: string) =>
  platformFetch(`${ME}/password`, { method: "POST", body: { current, next } });
