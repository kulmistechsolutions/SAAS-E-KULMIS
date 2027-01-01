/** Platform (Super Admin) access-token payload. Carries NO schoolId — the
 * platform layer operates above all tenants. */
export type PlatformAdminRole = "SUPER_ADMIN" | "OPERATOR" | "AGENT";

export const PLATFORM_ROLES: readonly PlatformAdminRole[] = ["SUPER_ADMIN", "OPERATOR", "AGENT"];

export interface PlatformJwtPayload {
  sub: string; // platformAdminId
  platform: true;
  username: string;
  role: PlatformAdminRole;
}

/** The authenticated platform admin attached to `req.platformAdmin`. */
export interface PlatformAdminCtx {
  adminId: string;
  username: string;
  role: PlatformAdminRole;
  name?: string;
  /** An agent's own, read fresh on every request. */
  permissions?: string[];
}
