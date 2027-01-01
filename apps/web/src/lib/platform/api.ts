import type {
  CreateSchoolPayload,
  PlatformDashboard,
  PlatformLoginResponse,
  PlatformSchool,
  PlatformAdmin,
  UpdateSchoolPayload,
} from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const ACCESS_KEY = "ekulmis_platform_access_token";
const REFRESH_KEY = "ekulmis_platform_refresh_token";

export class PlatformApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function getPlatformAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACCESS_KEY);
}

export function setPlatformTokens(
  access: string | null,
  refresh?: string | null,
) {
  if (typeof window === "undefined") return;
  if (access) window.localStorage.setItem(ACCESS_KEY, access);
  else window.localStorage.removeItem(ACCESS_KEY);
  if (refresh !== undefined) {
    if (refresh) window.localStorage.setItem(REFRESH_KEY, refresh);
    else window.localStorage.removeItem(REFRESH_KEY);
  }
}

export function getPlatformRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(REFRESH_KEY);
}

let renewing: Promise<boolean> | null = null;

/**
 * Trade the refresh token for a new access token, which lasts only minutes.
 * One at a time: each refresh token works once, so two calls that find the
 * access token expired together have to share the same answer.
 */
function renewPlatformSession(): Promise<boolean> {
  renewing ??= (async () => {
    const refreshToken = getPlatformRefreshToken();
    if (!refreshToken) return false;
    try {
      const res = await fetch(`${API_URL}/api/platform/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return false;
      const next = (await res.json()) as PlatformLoginResponse;
      setPlatformTokens(next.accessToken, next.refreshToken);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    renewing = null;
  });
  return renewing;
}

export async function platformFetch<T>(
  path: string,
  opts: { method?: string; body?: unknown; auth?: boolean; renewed?: boolean } = {},
): Promise<T> {
  const token = getPlatformAccessToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (opts.auth !== false && token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}/api${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  if (
    res.status === 401 &&
    opts.auth !== false &&
    !opts.renewed &&
    (await renewPlatformSession())
  ) {
    return platformFetch<T>(path, { ...opts, renewed: true });
  }

  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = (await res.json()) as { message?: string | string[] };
      if (data.message) {
        message = Array.isArray(data.message)
          ? data.message.join(", ")
          : data.message;
      }
    } catch {
      /* keep statusText */
    }
    if (res.status === 401 && typeof window !== "undefined") {
      setPlatformTokens(null, null);
    }
    throw new PlatformApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

type ApiSchool = {
  id: string;
  name: string;
  subdomain: string;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: string;
  trialEndsAt?: string | null;
  _count?: { users: number };
};

function mapSchool(row: ApiSchool): PlatformSchool {
  return {
    id: row.id,
    name: row.name,
    subdomain: row.subdomain,
    status: row.status,
    createdAt: row.createdAt,
    trialEndsAt: row.trialEndsAt ?? null,
    userCount: row._count?.users ?? 0,
  };
}

/** Grant, extend or (with 0 days) end a school's free trial. Counts from now. */
export const setPlatformSchoolTrial = (schoolId: string, trialDays: number) =>
  platformFetch<{ id: string; name: string; trialEndsAt: string | null }>(
    `/platform/schools/${schoolId}/trial`,
    { method: "POST", body: { trialDays } },
  );

export async function platformLogin(
  identifier: string,
  password: string,
): Promise<PlatformLoginResponse> {
  return platformFetch<PlatformLoginResponse>("/platform/auth/login", {
    method: "POST",
    body: { identifier, password },
    auth: false,
  });
}

export async function platformLogout(): Promise<void> {
  const refresh = getPlatformRefreshToken();
  try {
    await platformFetch("/platform/auth/logout", {
      method: "POST",
      body: { refreshToken: refresh },
      auth: false,
    });
  } catch {
    /* ignore */
  }
  setPlatformTokens(null, null);
}

export async function platformMe(): Promise<PlatformAdmin> {
  const me = await platformFetch<{
    adminId: string;
    username: string;
    name?: string;
    role?: PlatformAdmin["role"];
    permissions?: string[];
  }>("/platform/auth/me");
  return {
    adminId: me.adminId,
    username: me.username,
    name: me.name,
    role: me.role,
    permissions: me.permissions,
  };
}

export async function fetchPlatformDashboard(): Promise<PlatformDashboard> {
  return platformFetch<PlatformDashboard>("/platform/dashboard");
}

// ── Error logs (every unhandled 5xx, across all schools) ──
export interface PlatformErrorLogRow {
  id: string;
  schoolId: string | null;
  schoolName: string | null;
  schoolSubdomain: string | null;
  userId: string | null;
  role: string | null;
  method: string;
  path: string;
  statusCode: number;
  message: string;
  stack: string | null;
  createdAt: string;
}

export interface PlatformErrorLogs {
  total: number;
  since: string;
  topPaths: { path: string; count: number }[];
  rows: PlatformErrorLogRow[];
}

export type SystemStatus = "OK" | "PROBLEM" | "NOT_REPORTING" | "NO_DATA";

export interface SystemHealthCheckRow {
  id: string;
  checkedAt: string;
  ok: boolean;
  apiMs: number | null;
  webMs: number | null;
  dbMs: number | null;
  sitesChecked: number;
  sitesFailed: number;
  failedSites: string | null;
  diskPct: number | null;
  memAvailableMb: number | null;
  load1: number | null;
  bootedAt: string | null;
  containersDown: string | null;
  errors1h: number | null;
  backupAgeHours: number | null;
  problems: string | null;
}

export interface SystemIncident {
  kind: "OUTAGE" | "PROBLEM";
  startedAt: string;
  endedAt: string | null;
  minutes: number;
  message: string;
}

export interface SystemHealthReport {
  status: SystemStatus;
  checkedAt: string | null;
  minutesSinceLast: number | null;
  checkEveryMinutes: number;
  latest: SystemHealthCheckRow | null;
  last24h: {
    checks: number;
    expected: number;
    okChecks: number;
    uptimePct: number | null;
    apiAvgMs: number | null;
    apiP95Ms: number | null;
    webAvgMs: number | null;
    webP95Ms: number | null;
  };
  series: { t: string; apiMs: number | null; webMs: number | null; ok: boolean }[];
  incidents: SystemIncident[];
  recent: SystemHealthCheckRow[];
}

export async function fetchSystemHealth(): Promise<SystemHealthReport> {
  return platformFetch<SystemHealthReport>("/platform/dashboard/system-health");
}

export async function fetchPlatformErrorLogs(opts?: {
  schoolId?: string;
  days?: number;
}): Promise<PlatformErrorLogs> {
  const params = new URLSearchParams();
  if (opts?.schoolId) params.set("schoolId", opts.schoolId);
  if (opts?.days) params.set("days", String(opts.days));
  const q = params.toString();
  return platformFetch<PlatformErrorLogs>(
    `/platform/dashboard/error-logs${q ? `?${q}` : ""}`,
  );
}

// ── AI (OpenAI) config for quiz auto-grading ──
export interface PlatformAiConfig {
  enabled: boolean;
  provider: string;
  model: string;
  hasKey: boolean;
  keyHint: string | null;
  connectionStatus: string;
  connectionMessage: string | null;
  lastTestedAt: string | null;
}

export const fetchPlatformAiConfig = () =>
  platformFetch<PlatformAiConfig>("/platform/ai/config");

export const updatePlatformAiConfig = (body: {
  enabled?: boolean;
  provider?: string;
  apiKey?: string;
  model?: string;
}) =>
  platformFetch<PlatformAiConfig>("/platform/ai/config", {
    method: "PATCH",
    body,
  });

export const testPlatformAiConnection = () =>
  platformFetch<{ ok: boolean; message: string }>("/platform/ai/test", {
    method: "POST",
  });

export async function fetchPlatformSchools(): Promise<PlatformSchool[]> {
  const rows = await platformFetch<ApiSchool[]>("/platform/schools");
  return rows.map(mapSchool);
}

export async function fetchPlatformSchool(id: string): Promise<PlatformSchool> {
  const row = await platformFetch<ApiSchool>(`/platform/schools/${id}`);
  return mapSchool(row);
}

export interface SupportSession {
  accessToken: string;
  expiresInMinutes: number;
  school: { id: string; name: string; subdomain: string; status: string };
  signedInAs: { username: string; role: string };
}

/**
 * Open a support session on a school, as its administrator.
 *
 * The reason is not decoration: it is written to the school's own audit trail
 * alongside the platform's, so the school can see that this happened and why.
 */
export async function signInToSchool(
  id: string,
  reason: string,
): Promise<SupportSession> {
  return platformFetch<SupportSession>(`/platform/schools/${id}/sign-in`, {
    method: "POST",
    body: { reason },
  });
}

export async function createPlatformSchool(
  payload: CreateSchoolPayload,
): Promise<{ school: PlatformSchool; admin: { username: string } }> {
  const res = await platformFetch<{
    school: ApiSchool;
    admin: { username: string };
  }>("/platform/schools", { method: "POST", body: payload });
  return { school: mapSchool(res.school), admin: res.admin };
}

export async function updatePlatformSchool(
  id: string,
  payload: UpdateSchoolPayload,
): Promise<PlatformSchool> {
  const row = await platformFetch<ApiSchool>(`/platform/schools/${id}`, {
    method: "PATCH",
    body: payload,
  });
  return mapSchool(row);
}

export async function deletePlatformSchool(id: string): Promise<void> {
  await platformFetch(`/platform/schools/${id}`, { method: "DELETE" });
}

// ── School logins (Super Admin password recovery) ───────────────────────────

export interface PlatformSchoolUser {
  id: string;
  username: string;
  role: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}

export const fetchPlatformSchoolUsers = (schoolId: string) =>
  platformFetch<{
    school: { id: string; name: string };
    users: PlatformSchoolUser[];
  }>(`/platform/schools/${schoolId}/users`);

/** One sign-in attempt against a school — successful or not. */
export interface PlatformLoginActivityRow {
  id: string;
  username: string | null;
  role: string | null;
  success: boolean;
  ip: string | null;
  reason: string | null;
  userAgent: string | null;
  at: string;
}

export const fetchPlatformSchoolLoginActivity = (
  schoolId: string,
  limit = 100,
) =>
  platformFetch<{
    school: { id: string; name: string };
    summary: {
      successful: number;
      failed: number;
      lastLoginAt: string | null;
    };
    rows: PlatformLoginActivityRow[];
  }>(`/platform/schools/${schoolId}/login-activity?limit=${limit}`);

export const resetPlatformSchoolUserPassword = (
  schoolId: string,
  userId: string,
  newPassword: string,
) =>
  platformFetch<{ success: boolean; username: string; role: string }>(
    `/platform/schools/${schoolId}/users/${userId}/reset-password`,
    { method: "POST", body: { newPassword } },
  );

// ── Platform SMS ────────────────────────────────────────────────────────────

export interface PlatformSmsConfig {
  id: string;
  enabled: boolean;
  baseUrl: string;
  username: string;
  hasPassword: boolean;
  defaultSenderId: string | null;
  connectionStatus: "CONNECTED" | "DISCONNECTED" | "ERROR";
  connectionMessage: string | null;
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  providerBalance: string | null;
  connectionVerified: boolean;
  packagesUnlocked: boolean;
  /** Null means a school cannot buy a quantity of its own choosing. */
  customPricePerSms: number | null;
  customMinSms: number;
  customMaxSms: number;
  updatedAt: string;
}

export interface PlatformSmsConnectionStep {
  step: string;
  ok: boolean;
  durationMs: number;
  httpStatus?: number;
  message: string;
  detail?: unknown;
}

export interface PlatformSmsConnectionTest {
  ok: boolean;
  status: "CONNECTED" | "DISCONNECTED" | "ERROR";
  message: string;
  providerBalance?: string;
  tokenExpiresIn?: number;
  steps: PlatformSmsConnectionStep[];
  testedAt: string;
}

export interface PlatformSmsConnectionLog {
  id: string;
  action: string;
  success: boolean;
  status: string;
  message: string;
  details: unknown;
  adminId: string | null;
  createdAt: string;
}

export interface PlatformSmsPackage {
  id: string;
  name: string;
  description: string | null;
  credits: number;
  price: string | number;
  currency: string;
  isActive: boolean;
  sortOrder: number;
}

export interface PlatformSmsOverview {
  config: PlatformSmsConfig;
  packages: PlatformSmsPackage[];
  recentPurchases: {
    id: string;
    creditsTotal: number;
    creditsRemaining: number;
    amountPaid: string | number;
    purchasedAt: string;
    /** ACTIVE | EXHAUSTED | EXPIRED | CANCELLED. */
    status: string;
    /** Null on every package sold so far — none was given a term. */
    expiresAt: string | null;
    note: string | null;
    school: { id: string; name: string; subdomain: string };
    package: { name: string };
  }[];
  deliveryStats: { status: string; count: number; credits: number }[];
  /**
   * What schools still hold against what the provider can actually cover.
   * Neither number alarms on its own; the pair is the point — selling 50,000
   * credits against a provider account holding 8,000 SMS fails on no single
   * send, and then for every school at once.
   */
  balanceHealth?: {
    /** Provider balance minus what schools hold. Negative means oversold. */
    drift: number | null;
    oversold: boolean;
    /** The provider balance has never been read. */
    unknown: boolean;
    /** Read, but too long ago to act on. */
    stale: boolean;
    creditsOutstanding: number;
    providerBalance: number | null;
    checkedAt: string | null;
  };
  schools: {
    id: string;
    name: string;
    subdomain: string;
    smsEnabled: boolean;
    smsSenderName: string | null;
    status: string;
    creditsRemaining: number;
    /** Derived from the school id, stable for the life of the school. */
    accountNo: string;
    /** Platform-only. The school has no route that writes any of these four. */
    smsSuspended: boolean;
    smsSuspendedReason: string | null;
    /** 0 means no limit. */
    smsDailyLimit: number;
    smsMonthlyLimit: number;
  }[];
}

/**
 * Suspend a school's SMS, or set the ceilings it may send within.
 *
 * The school-facing settings route accepts nothing but its own `smsEnabled`
 * switch, so nothing a school does reaches these — a suspension it cannot lift
 * is the point of them.
 */
export async function updateSchoolSmsGovernance(
  schoolId: string,
  body: {
    smsSuspended?: boolean;
    smsSuspendedReason?: string | null;
    smsDailyLimit?: number;
    smsMonthlyLimit?: number;
  },
) {
  return platformFetch(`/platform/sms/schools/${schoolId}/governance`, {
    method: "PATCH",
    body,
  });
}

export async function fetchPlatformSmsOverview() {
  return platformFetch<PlatformSmsOverview>("/platform/sms/overview");
}

export async function fetchPlatformSmsConfig() {
  return platformFetch<PlatformSmsConfig>("/platform/sms/config");
}

export async function testPlatformSmsConnection(body: {
  baseUrl?: string;
  username?: string;
  password?: string;
  saveOnSuccess?: boolean;
  enabled?: boolean;
  defaultSenderId?: string | null;
}) {
  return platformFetch<{
    config: PlatformSmsConfig;
    test: PlatformSmsConnectionTest;
  }>("/platform/sms/test-connection", { method: "POST", body });
}

export async function fetchPlatformSmsConnectionLogs(take = 50) {
  return platformFetch<PlatformSmsConnectionLog[]>(
    `/platform/sms/connection-logs?take=${take}`,
  );
}

export async function updatePlatformSmsConfig(body: {
  enabled?: boolean;
  defaultSenderId?: string | null;
  customPricePerSms?: number | null;
  customMinSms?: number;
  customMaxSms?: number;
}) {
  return platformFetch<PlatformSmsConfig>("/platform/sms/config", {
    method: "PATCH",
    body,
  });
}

export async function fetchPlatformSmsPackages() {
  return platformFetch<PlatformSmsPackage[]>("/platform/sms/packages");
}

export async function createPlatformSmsPackage(body: {
  name: string;
  description?: string;
  credits: number;
  price: number;
  currency?: string;
}) {
  return platformFetch<PlatformSmsPackage>("/platform/sms/packages", {
    method: "POST",
    body,
  });
}

export async function updatePlatformSmsPackage(
  id: string,
  body: Partial<{
    name: string;
    description: string | null;
    credits: number;
    price: number;
    currency: string;
    isActive: boolean;
  }>,
) {
  return platformFetch<PlatformSmsPackage>(`/platform/sms/packages/${id}`, {
    method: "PATCH",
    body,
  });
}

export async function setPlatformSmsPackageActive(id: string, active: boolean) {
  return platformFetch(
    `/platform/sms/packages/${id}/${active ? "activate" : "deactivate"}`,
    { method: "POST" },
  );
}

export async function assignPlatformSmsPackage(body: {
  schoolId: string;
  packageId: string;
  note?: string;
}) {
  return platformFetch("/platform/sms/assign", { method: "POST", body });
}

/** Grants (or removes, with a negative number) SMS credits directly — used
 *  to activate a school's credits after confirming a manual payment. */
export async function adjustPlatformSmsCredits(body: {
  schoolId: string;
  credits: number;
  description?: string;
}) {
  return platformFetch("/platform/sms/adjust", { method: "POST", body });
}

// ── Own-gateway licences (paid add-on sold to schools) ──

export interface PlatformSmsGatewayLicense {
  id: string;
  schoolId: string;
  startDate: string;
  endDate: string;
  status: "ACTIVE" | "EXPIRED" | "CANCELLED";
  durationMonths: number;
  price: string | number | null;
  currency: string;
  note: string | null;
  createdAt: string;
  school: { id: string; name: string; subdomain: string };
}

export const fetchPlatformSmsGatewayLicenses = () =>
  platformFetch<PlatformSmsGatewayLicense[]>("/platform/sms/gateway-licenses");

export const grantPlatformSmsGatewayLicense = (body: {
  schoolId: string;
  durationMonths: number;
  price?: number | null;
  currency?: string;
  note?: string | null;
}) =>
  platformFetch<PlatformSmsGatewayLicense>("/platform/sms/gateway-licenses", {
    method: "POST",
    body,
  });

export const revokePlatformSmsGatewayLicense = (id: string) =>
  platformFetch<PlatformSmsGatewayLicense>(
    `/platform/sms/gateway-licenses/${id}`,
    { method: "DELETE" },
  );

// ── A school's own gateway credentials — entered by the platform, on the
// school's behalf. A school can only view its own status (GET /sms/gateway
// on the tenant side); this is the only path that can set or change them. ──

export interface PlatformSchoolGateway {
  licensed: boolean;
  license: { id: string; endDate: string } | null;
  history: { id: string; endDate: string }[];
  enabled: boolean;
  provider: "HORMUUD" | "DHAMBAAL";
  baseUrl: string;
  username: string;
  hasPassword: boolean;
  hasApiToken: boolean;
  senderId: string | null;
  connectionStatus: "CONNECTED" | "DISCONNECTED" | "ERROR";
  connectionMessage: string | null;
  connectionVerified: boolean;
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  providerBalance: string | null;
  active: boolean;
}

export interface PlatformSchoolGatewayTestResult {
  ok: boolean;
  status: string;
  message: string;
  providerBalance?: string | null;
}

export const fetchPlatformSchoolGateway = (schoolId: string) =>
  platformFetch<PlatformSchoolGateway>(
    `/platform/sms/gateway-licenses/${schoolId}/gateway`,
  );

export const testPlatformSchoolGateway = (
  schoolId: string,
  body: {
    provider?: "HORMUUD" | "DHAMBAAL";
    baseUrl?: string;
    username?: string;
    password?: string;
    apiToken?: string;
    senderId?: string | null;
    enabled?: boolean;
  },
) =>
  platformFetch<{
    gateway: PlatformSchoolGateway;
    test: PlatformSchoolGatewayTestResult;
  }>(`/platform/sms/gateway-licenses/${schoolId}/gateway/test`, {
    method: "POST",
    body,
  });

export const togglePlatformSchoolGateway = (schoolId: string, enabled: boolean) =>
  platformFetch<PlatformSchoolGateway>(
    `/platform/sms/gateway-licenses/${schoolId}/gateway`,
    { method: "PATCH", body: { enabled } },
  );

/**
 * Give a school its sending name outright.
 *
 * The application flow is for schools that apply; most do not, and the owner
 * registers a name with the operator on their behalf. One real message is sent
 * under the proposed name before anything is saved — our records saying a name
 * is registered has no bearing on whether the operator agrees, and a name it
 * does not hold fails every message afterwards with code 203.
 */
export const assignPlatformSenderId = (
  schoolId: string,
  body: { approvedName: string; testPhone: string; note?: string | null },
) =>
  platformFetch<{ id: string; approvedName: string | null; status: string }>(
    `/platform/sms/schools/${schoolId}/sender-id`,
    { method: "POST", body },
  );

export interface PlatformSmsMessage {
  id: string;
  recipientPhone: string;
  recipientName: string | null;
  senderId: string;
  body: string;
  status: string;
  creditsUsed: number;
  error: string | null;
  /** What the provider itself said, when it said anything. */
  providerCode: string | null;
  providerMessage: string | null;
  providerMessageId: string | null;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  school: { id: string; name: string; subdomain: string };
}

export interface PlatformSmsMessagePage {
  items: PlatformSmsMessage[];
  total: number;
  take: number;
  skip: number;
}

export async function fetchPlatformSmsMessages(params?: {
  schoolId?: string;
  status?: string;
  q?: string;
  from?: string;
  to?: string;
  take?: number;
  skip?: number;
}) {
  const qs = new URLSearchParams();
  if (params?.schoolId) qs.set("schoolId", params.schoolId);
  if (params?.status) qs.set("status", params.status);
  if (params?.q) qs.set("q", params.q);
  if (params?.from) qs.set("from", params.from);
  if (params?.to) qs.set("to", params.to);
  if (params?.take) qs.set("take", String(params.take));
  if (params?.skip) qs.set("skip", String(params.skip));
  const q = qs.toString();
  return platformFetch<PlatformSmsMessagePage>(
    `/platform/sms/messages${q ? `?${q}` : ""}`,
  );
}

export interface PlatformSmsUsage {
  days: number;
  from: string;
  rows: {
    schoolId: string;
    name: string;
    subdomain: string;
    /** What a school is billed in. Failed messages are not counted here. */
    credits: number;
    messages: number;
    failed: number;
  }[];
  totals: {
    credits: number;
    messages: number;
    failed: number;
    schoolsSending: number;
  };
  byStatus: { status: string; count: number; credits: number }[];
}

export async function fetchPlatformSmsUsage(days = 30) {
  return platformFetch<PlatformSmsUsage>(`/platform/sms/usage?days=${days}`);
}

// ── WaafiPay gateway ───────────────────────────────────────────────────────

export interface PlatformWaafiConfig {
  id: string;
  enabled: boolean;
  baseUrl: string;
  merchantUid: string;
  apiUserId: string;
  hasApiKey: boolean;
  storeId: string;
  hasHppKey: boolean;
  defaultMethod: "API_PURCHASE" | "HPP_PURCHASE";
  currency: string;
  callbackBaseUrl: string | null;
  connectionStatus: "CONNECTED" | "DISCONNECTED" | "ERROR";
  connectionMessage: string | null;
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  connectionVerified: boolean;
  simulationMode: boolean;
  manualPaymentNumber: string | null;
  manualPaymentInstructions: string | null;
  paymentsUnlocked: boolean;
  updatedAt: string;
}

export interface PlatformWaafiTest {
  ok: boolean;
  status: "CONNECTED" | "DISCONNECTED" | "ERROR";
  message: string;
  steps: { step: string; ok: boolean; message: string }[];
  testedAt: string;
}

export interface PlatformSmsPaymentOverview {
  config: PlatformWaafiConfig;
  orders: {
    id: string;
    referenceId: string;
    receiptNumber: string | null;
    status: string;
    amount: string | number;
    currency: string;
    credits: number;
    channel: string;
    payerAccount: string | null;
    waafiTransactionId: string | null;
    paidAt: string | null;
    createdAt: string;
    failureReason: string | null;
    school: { id: string; name: string; subdomain: string };
    package: { id: string; name: string; credits: number };
    purchase: { id: string; creditsRemaining: number; status: string } | null;
  }[];
  statusBreakdown: { status: string; count: number; amount: string | number }[];
  revenue: {
    totalAmount: string | number;
    totalCredits: number;
    successfulPayments: number;
  };
}

export async function fetchPlatformWaafiConfig() {
  return platformFetch<PlatformWaafiConfig>("/platform/sms/waafi/config");
}

export async function testPlatformWaafiConnection(body: {
  baseUrl?: string;
  merchantUid?: string;
  apiUserId?: string;
  apiKey?: string;
  storeId?: string;
  hppKey?: string;
  defaultMethod?: "API_PURCHASE" | "HPP_PURCHASE";
  currency?: string;
  callbackBaseUrl?: string | null;
  saveOnSuccess?: boolean;
  enabled?: boolean;
}) {
  return platformFetch<{
    config: PlatformWaafiConfig;
    test: PlatformWaafiTest;
  }>("/platform/sms/waafi/test-connection", { method: "POST", body });
}

export async function updatePlatformWaafiConfig(body: {
  enabled?: boolean;
  simulationMode?: boolean;
  defaultMethod?: "API_PURCHASE" | "HPP_PURCHASE";
  currency?: string;
  callbackBaseUrl?: string | null;
  manualPaymentNumber?: string | null;
  manualPaymentInstructions?: string | null;
}) {
  return platformFetch<PlatformWaafiConfig>("/platform/sms/waafi/config", {
    method: "PATCH",
    body,
  });
}

export async function fetchPlatformSmsPayments() {
  return platformFetch<PlatformSmsPaymentOverview>("/platform/sms/payments");
}

export async function deletePlatformSmsPackage(id: string) {
  return platformFetch(`/platform/sms/packages/${id}`, { method: "DELETE" });
}

// ── School Subscriptions (billing plans) ────────────────────────────────────

export interface PlatformSubscriptionPlan {
  id: string;
  name: string;
  maxStudents: number | null;
  maxTeachers: number | null;
  durationDays: number;
  aiGradingMonthlyQuota: number | null;
  libraryStorageMb: number | null;
  priceUsd: string | number | null;
  /** Monthly rate per student. When set, drives self-service pricing instead of priceUsd. */
  pricePerStudentUsd: string | number | null;
  /** Illustrative example price at the plan's own capacity (or the requesting school's live count). */
  computedMonthlyPriceUsd?: number | null;
  computedYearlyPriceUsd?: number | null;
  /** Per-unit price for a school to self-serve top up capacity mid-cycle. Null = not extendable. */
  extendPricePerStudentUsd: string | number | null;
  extendPricePerTeacherUsd: string | number | null;
  extendPricePerAiCreditUsd: string | number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformSchoolSubscriptionRow {
  school: {
    id: string;
    name: string;
    subdomain: string;
    status: "ACTIVE" | "SUSPENDED";
  };
  studentCount: number;
  subscription: {
    id: string;
    status: "ACTIVE" | "EXPIRED" | "CANCELLED";
    startDate: string;
    endDate: string;
    aiGradingUsed: number;
    assignedByAdminId?: string | null;
    assignedByUsername?: string | null;
    daysRemaining?: number;
    plan: PlatformSubscriptionPlan;
  } | null;
}

export interface PlatformSubscriptionDashboard {
  totalSchools: number;
  activeSchools: number;
  expiredSchools: number;
  cancelledSchools: number;
  unassignedSchools: number;
  expiringSoon: number;
  totalAiUsage: number;
  totalAiQuota: number | null;
  studentUsage: number;
  studentCap: number | null;
  subscriptionStatus: {
    ACTIVE: number;
    EXPIRED: number;
    CANCELLED: number;
    UNASSIGNED: number;
  };
}

export interface PlatformSubscriptionHistoryRow {
  id: string;
  school: { id: string; name: string; subdomain: string };
  plan: string;
  planId: string;
  assignedBy: string;
  assignedDate: string;
  expiredDate: string;
  status: "ACTIVE" | "EXPIRED" | "CANCELLED";
  action: string;
  createdAt: string;
}

export interface PlatformSubscriptionHistoryPage {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  rows: PlatformSubscriptionHistoryRow[];
}

export interface PlatformSchoolSubscriptionDetail {
  school: {
    id: string;
    name: string;
    subdomain: string;
    status: string;
    createdAt: string;
  };
  studentCount: number;
  subscription: {
    id: string;
    status: "ACTIVE" | "EXPIRED" | "CANCELLED";
    startDate: string;
    endDate: string;
    daysRemaining: number;
    assignedByAdminId: string | null;
    assignedByUsername: string | null;
    assignedAt: string;
    studentLimit: number | null;
    studentsUsed: number;
    studentsRemaining: number | null;
    aiLimit: number | null;
    aiUsed: number;
    aiRemaining: number | null;
    plan: PlatformSubscriptionPlan;
  } | null;
}

export interface PlatformSubscriptionAlert {
  school: { id: string; name: string; subdomain: string };
  planName: string;
  endDate: string;
  daysRemaining: number;
  status: "ACTIVE" | "EXPIRED" | "CANCELLED";
}

export const fetchPlatformSubscriptionDashboard = () =>
  platformFetch<PlatformSubscriptionDashboard>(
    "/platform/subscriptions/dashboard",
  );

export const fetchPlatformSubscriptionAlerts = () =>
  platformFetch<PlatformSubscriptionAlert[]>("/platform/subscriptions/alerts");

export const fetchPlatformSubscriptionHistory = (params?: {
  search?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}) => {
  const q = new URLSearchParams();
  if (params?.search) q.set("search", params.search);
  if (params?.status) q.set("status", params.status);
  if (params?.page) q.set("page", String(params.page));
  if (params?.pageSize) q.set("pageSize", String(params.pageSize));
  const qs = q.toString();
  return platformFetch<PlatformSubscriptionHistoryPage>(
    `/platform/subscriptions/history${qs ? `?${qs}` : ""}`,
  );
};

export const fetchPlatformSchoolSubscriptionDetail = (schoolId: string) =>
  platformFetch<PlatformSchoolSubscriptionDetail>(
    `/platform/subscriptions/schools/${schoolId}`,
  );

export const fetchPlatformSubscriptionPlans = () =>
  platformFetch<PlatformSubscriptionPlan[]>("/platform/subscriptions/plans");

export const createPlatformSubscriptionPlan = (body: {
  name: string;
  maxStudents: number | null;
  maxTeachers: number | null;
  durationDays: number;
  aiGradingMonthlyQuota: number | null;
  libraryStorageMb?: number | null;
  priceUsd?: number | null;
  pricePerStudentUsd?: number | null;
  extendPricePerStudentUsd?: number | null;
  extendPricePerTeacherUsd?: number | null;
  extendPricePerAiCreditUsd?: number | null;
  isActive?: boolean;
}) =>
  platformFetch<PlatformSubscriptionPlan>("/platform/subscriptions/plans", {
    method: "POST",
    body,
  });

export const updatePlatformSubscriptionPlan = (
  id: string,
  body: Partial<{
    name: string;
    maxStudents: number | null;
    maxTeachers: number | null;
    durationDays: number;
    aiGradingMonthlyQuota: number | null;
    libraryStorageMb: number | null;
    priceUsd: number | null;
    pricePerStudentUsd: number | null;
    extendPricePerStudentUsd: number | null;
    extendPricePerTeacherUsd: number | null;
    extendPricePerAiCreditUsd: number | null;
    isActive: boolean;
  }>,
) =>
  platformFetch<PlatformSubscriptionPlan>(
    `/platform/subscriptions/plans/${id}`,
    {
      method: "PATCH",
      body,
    },
  );

export const deletePlatformSubscriptionPlan = (id: string) =>
  platformFetch(`/platform/subscriptions/plans/${id}`, { method: "DELETE" });

export const fetchPlatformSchoolSubscriptions = () =>
  platformFetch<PlatformSchoolSubscriptionRow[]>(
    "/platform/subscriptions/schools",
  );

export const assignPlatformSchoolSubscription = (
  schoolId: string,
  body: {
    planId: string;
    startDate?: string;
    /** A one-off length for this assignment only — the plan's own duration is untouched. */
    customDuration?: { unit: "DAYS" | "MONTHS"; value: number };
  },
) =>
  platformFetch<unknown>(`/platform/subscriptions/schools/${schoolId}/assign`, {
    method: "POST",
    body,
  });

export const cancelPlatformSchoolSubscription = (schoolId: string) =>
  platformFetch<unknown>(`/platform/subscriptions/schools/${schoolId}/cancel`, {
    method: "POST",
  });

/** Grant a capacity top-up directly — free, no WaafiPay order, the school admin does nothing. */
export const grantPlatformSchoolExtension = (
  schoolId: string,
  body: { resource: "STUDENT" | "TEACHER" | "AI_GRADING"; quantity: number },
) =>
  platformFetch<unknown>(`/platform/subscriptions/schools/${schoolId}/extend`, {
    method: "POST",
    body,
  });

// ── SMS sender ID applications ─────────────────────────────────────────────

/** A school's application for the name recipients see on its SMS. */
export interface PlatformSenderIdRequest {
  id: string;
  school: { id: string; name: string; subdomain: string };
  requestedName: string;
  approvedName: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  hasDocument: boolean;
  licenseDocName: string | null;
  contactPerson: string | null;
  contactPhone: string | null;
  note: string | null;
  reviewNote: string | null;
  reviewedByUsername: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface PlatformSenderIdList {
  /**
   * False while the sender ID feature is switched off. Granting a name then
   * changes nothing recipients see — sends use the gateway's own name.
   */
  featureEnabled: boolean;
  requests: PlatformSenderIdRequest[];
}

export const fetchPlatformSenderIdRequests = (status?: string) =>
  platformFetch<PlatformSenderIdList>(
    `/platform/sms/sender-id-requests${status ? `?status=${status}` : ""}`,
  );

/**
 * Grant the sender ID. `approvedName` is the name actually registered with the
 * operator — it may differ from what the school asked for. Omit it to accept
 * their request as-is.
 */
export const approvePlatformSenderId = (
  id: string,
  body: { approvedName?: string; reviewNote?: string | null; testPhone: string },
) =>
  platformFetch<{ id: string; approvedName: string; status: string }>(
    `/platform/sms/sender-id-requests/${id}/approve`,
    { method: "POST", body },
  );

export const rejectPlatformSenderId = (id: string, reviewNote: string) =>
  platformFetch<{ id: string; status: string }>(
    `/platform/sms/sender-id-requests/${id}/reject`,
    { method: "POST", body: { reviewNote } },
  );

/**
 * Open the school's licence document. The endpoint streams bytes and needs the
 * bearer token, so it is fetched and handed to the browser as a blob URL rather
 * than linked directly.
 */
export async function openPlatformSenderIdDocument(id: string): Promise<void> {
  const token = getPlatformAccessToken();
  const res = await fetch(
    `${API_URL}/api/platform/sms/sender-id-requests/${id}/document`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  );
  if (!res.ok) throw new Error("Could not open the document");
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener");
  // Give the new tab time to take the blob before releasing it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ── School activity (Super Admin monitoring) ──
// Which schools are actually using the system, what they did last, and what
// broke for them — all derived from the audit trail the modules already write.

export type SchoolActivityLevel =
  | "today"
  | "this_week"
  | "this_month"
  | "dormant"
  | "never";

export interface SchoolActivityRow {
  id: string;
  name: string;
  subdomain: string;
  city: string | null;
  region: string | null;
  status: string;
  createdAt: string;
  /** Children on the roll — "busy" and "big" are different questions. */
  students: number;
  /** Null when the school has never been on a plan at all. */
  subscription: {
    plan: string;
    status: string;
    endDate: string;
    daysLeft: number;
  } | null;
  lastActiveAt: string | null;
  activity: SchoolActivityLevel;
  logins: number;
  failedLogins: number;
  actions: number;
  errors: number;
  topModules: { module: string; count: number }[];
}

export interface SchoolActivity {
  days: number;
  since: string;
  totals: {
    schools: number;
    students: number;
    /** On a plan and still inside it. */
    subscribed: number;
    expiring: number;
    expired: number;
    noSubscription: number;
    activeToday: number;
    activeThisWeek: number;
    dormant: number;
    withErrors: number;
  };
  rows: SchoolActivityRow[];
}

export interface SchoolActivityDetail {
  school: {
    id: string;
    name: string;
    subdomain: string;
    city: string | null;
    region: string | null;
    status: string;
    createdAt: string;
  };
  days: number;
  since: string;
  logins: number;
  failedLogins: number;
  /**
   * Who could not get in. One name from one address over an afternoon is
   * somebody who forgot their password; many names, or many addresses, is
   * not — and the total on its own cannot tell them apart.
   */
  failedBy: {
    username: string;
    /** Null means the name matched no account at all. */
    role: string | null;
    attempts: number;
    lastAt: string;
    addresses: number;
  }[];
  lastActiveAt: string | null;
  lastAction: {
    module: string;
    action: string;
    username: string | null;
    at: string;
  } | null;
  modules: { module: string; count: number }[];
  users: {
    username: string | null;
    role: string | null;
    actions: number;
    lastActiveAt: string | null;
  }[];
  errorPaths: { path: string; count: number; message: string }[];
  errors: {
    id: string;
    method: string;
    path: string;
    statusCode: number;
    message: string;
    role: string | null;
    createdAt: string;
  }[];
  recent: {
    id: string;
    username: string | null;
    role: string | null;
    module: string;
    action: string;
    ip: string | null;
    createdAt: string;
  }[];
}

export async function fetchSchoolActivity(days?: number): Promise<SchoolActivity> {
  return platformFetch<SchoolActivity>(
    `/platform/dashboard/school-activity${days ? `?days=${days}` : ""}`,
  );
}

export async function fetchSchoolActivityDetail(
  schoolId: string,
  days?: number,
): Promise<SchoolActivityDetail> {
  return platformFetch<SchoolActivityDetail>(
    `/platform/dashboard/school-activity/${schoolId}${days ? `?days=${days}` : ""}`,
  );
}

// ── Data health ──
// Standing invariants: the faults that never raise an error and are only ever
// found by somebody noticing a wrong number.

export interface HealthCheck {
  id: string;
  title: string;
  meaning: string;
  severity: "critical" | "warning" | "info";
  count: number;
  schools: { school: string; count: number; detail: string | null }[];
  failed: boolean;
}

export interface DataHealth {
  checkedAt: string;
  failing: number;
  checks: HealthCheck[];
}

export async function fetchDataHealth(): Promise<DataHealth> {
  return platformFetch<DataHealth>("/platform/dashboard/data-health");
}

// ── Messages & feedback to schools ───────────────────────────────────────

export type PromptKind = "ANNOUNCEMENT" | "QUESTION";
export type PromptTone = "INFO" | "OFFER" | "UPDATE" | "WARNING";
export type PromptDisplay = "MODAL" | "BANNER";
export type PromptStatus = "ACTIVE" | "PAUSED" | "ENDED";

export interface PlatformPromptInput {
  kind: PromptKind;
  tone: PromptTone;
  display: PromptDisplay;
  title: string;
  body: string;
  choices: string[];
  allowText: boolean;
  ctaLabel: string | null;
  ctaUrl: string | null;
  pages: string[];
  roles: string[];
  schoolIds: string[];
  maxViews: number;
  dismissible: boolean;
  status: PromptStatus;
  startsAt?: string;
  endsAt: string | null;
}

export interface PlatformPromptStats {
  targetedSchools: number;
  seenSchools: number;
  seenPeople: number;
  totalViews: number;
  closed: number;
  responses: number;
  answeredSchools: number;
  pendingSchools: number;
}

export interface PlatformPromptRow extends PlatformPromptInput {
  id: string;
  startsAt: string;
  createdAt: string;
  createdBy: string | null;
  stats: PlatformPromptStats;
}

export interface PlatformPromptDetail {
  prompt: PlatformPromptRow;
  choiceCounts: Record<string, number>;
  schools: {
    schoolId: string;
    name: string;
    subdomain: string;
    seenPeople: number;
    totalViews: number;
    lastSeenAt: string | null;
    closed: number;
    responses: number;
    state: "ANSWERED" | "SEEN" | "NOT_SEEN";
  }[];
  responses: {
    id: string;
    schoolId: string;
    schoolName: string;
    subdomain: string;
    username: string | null;
    choice: string | null;
    text: string | null;
    createdAt: string;
    updatedAt: string;
  }[];
}

export const fetchPlatformPrompts = () => platformFetch<PlatformPromptRow[]>("/platform/prompts");
export const fetchPlatformPrompt = (id: string) =>
  platformFetch<PlatformPromptDetail>(`/platform/prompts/${id}`);
export const createPlatformPrompt = (body: PlatformPromptInput) =>
  platformFetch<PlatformPromptRow>("/platform/prompts", { method: "POST", body });
export const updatePlatformPrompt = (id: string, body: PlatformPromptInput) =>
  platformFetch<PlatformPromptRow>(`/platform/prompts/${id}`, { method: "PUT", body });
export const setPlatformPromptStatus = (id: string, status: PromptStatus) =>
  platformFetch<PlatformPromptRow>(`/platform/prompts/${id}/status`, { method: "PATCH", body: { status } });

export type PaymentOutcome = "OPEN" | "RECORD_ONLY" | "NOT_RECEIVED";

export interface PlatformUnansweredPayment {
  id: string;
  referenceId: string;
  amount: string | number;
  currency: string;
  payerAccount: string | null;
  billingCycle: "MONTHLY" | "YEARLY";
  createdAt: string;
  planName: string;
  school: { id: string; name: string; subdomain: string };
  subscription: { status: "ACTIVE" | "EXPIRED" | "CANCELLED"; endDate: string } | null;
  openedAfter: { at: string; paid: boolean; by: string | null } | null;
}

export const fetchPlatformUnansweredPayments = () =>
  platformFetch<PlatformUnansweredPayment[]>("/platform/subscriptions/payments/unanswered");

export const settlePlatformPayment = (id: string, outcome: PaymentOutcome) =>
  platformFetch<{ ok: true }>(`/platform/subscriptions/payments/${id}/settle`, {
    method: "POST",
    body: { outcome },
  });
