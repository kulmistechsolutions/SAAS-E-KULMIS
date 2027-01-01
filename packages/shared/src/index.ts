/**
 * @ekulmis/shared — types & Zod schemas shared by the API (NestJS) and
 * the web app (Next.js). Single source of truth for validation.
 */
export * from "./roles";
export * from "./rbac/staff-routes";
export * from "./rbac/role-modules";
export * from "./promotions/plan";
export * from "./finance/payment-type";
export * from "./payroll/duplicates";
export * from "./grades";
export * from "./grading";
export * from "./error-message";
export * from "./password-policy";
export * from "./schemas/auth";
export * from "./schemas/user";
export * from "./schemas/settings";
export * from "./schemas/academics";
export * from "./schemas/village";
export * from "./schemas/division";
export * from "./schemas/district";
export * from "./schemas/student";
export * from "./schemas/student-photo";
export * from "./schemas/teacher";
export * from "./schemas/employee";
export * from "./schemas/attendance";
export * from "./schemas/finance";
export * from "./schemas/platform";
export * from "./schemas/platform-agents";
export * from "./schemas/examination";
export * from "./schemas/promotion";
export * from "./schemas/quiz";
export * from "./schemas/question-bank";
export * from "./schemas/sms";
export * from "./schemas/library";
export * from "./schemas/ai";
export * from "./schemas/subscriptions";
export * from "./schemas/timetable";
export * from "./currency";
export * from "./money";
export * from "./names";
export * from "./attendance/time-rules";
export * from "./csv";
export * from "./text/direction";
export * from "./text/rich-text";
export * from "./quiz/true-false";

/** Multi-tenant primitives (MASTER_PRD scope decision: multi-tenant SaaS). */
export interface TenantContext {
  /** The resolved tenant (school) id for the current request. */
  schoolId: string;
  /** Subdomain the tenant was resolved from, e.g. "iskuul1". */
  subdomain: string;
}
