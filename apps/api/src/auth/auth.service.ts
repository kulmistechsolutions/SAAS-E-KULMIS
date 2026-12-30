import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomBytes } from "node:crypto";
import type { User } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { SubscriptionsService } from "../subscriptions/subscriptions.service";
import { AuditService } from "../audit/audit.service";
import { READABLE_ROLES, keepChosenPassword } from "./chosen-password";
import { hashPassword, verifyPassword } from "./password.util";
import { LoginAttemptsService } from "./login-attempts.service";
import { PasswordPolicyService } from "../settings/password-policy.service";
import type { JwtPayload } from "./auth.types";

/** Where a sign-in attempt came from, recorded on every attempt. */
export interface LoginContext {
  ip?: string | null;
  userAgent?: string | null;
}

/** Audit module/actions for the sign-in trail. */
const AUTH_MODULE = "auth";
const LOGIN_OK = "LOGIN";
const LOGIN_FAILED = "LOGIN_FAILED";

/** Parses simple durations like "15m", "7d", "12h", "30s" into milliseconds. */
function parseDurationMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000; // default 7d
  const n = Number(match[1]);
  const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2]!]!;
  return n * unit;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionsService,
    private readonly audit: AuditService,
    private readonly passwordPolicy: PasswordPolicyService,
    private readonly attempts: LoginAttemptsService,
  ) {}

  /**
   * Authenticate within a tenant (schoolId) by username + password.
   *
   * Every attempt is written to the audit trail — success and failure alike —
   * so a school owner can see who signed in and when, and a run of failures
   * against one account is visible rather than silent. The response is the same
   * "Invalid credentials" either way, so the trail never leaks which usernames
   * exist.
   */
  /**
   * The account a typed username means.
   *
   * Exactly as typed first. Failing that, ignoring surrounding spaces and
   * case — but only when that leaves exactly one account, so two usernames
   * that differ only in case can never be confused. A phone keyboard adds a
   * space after a word it completes, and teachers type their code in lower
   * case: in one week 29 sign-ins for accounts that exist were refused as
   * "unknown user" for nothing more than that — "TCH0013 " at alihsanpiss,
   * "tch0018", "ALPHA ". The password is still checked exactly.
   */
  private async findLoginUser(schoolId: string, typed: string) {
    const exact = await this.prisma.user.findUnique({
      where: { schoolId_username: { schoolId, username: typed } },
    });
    if (exact) return exact;
    const trimmed = typed.trim();
    if (!trimmed) return null;
    const loose = await this.prisma.user.findMany({
      where: { schoolId, username: { equals: trimmed, mode: "insensitive" } },
      take: 2,
    });
    if (loose.length === 1) return loose[0]!;
    // A teacher often signs in with the email the school registered for them
    // rather than their TCH code — one alphaschool teacher was refused 47
    // times in a week that way. Accepted only when that email belongs to
    // exactly one teacher here with an account; the password is still
    // checked exactly.
    if (loose.length === 0 && trimmed.includes("@")) {
      const teachers = await this.prisma.teacher.findMany({
        where: {
          schoolId,
          email: { equals: trimmed, mode: "insensitive" },
        },
        select: { userId: true },
        take: 2,
      });
      if (teachers.length === 1) {
        return this.prisma.user.findFirst({
          where: { id: teachers[0]!.userId, schoolId },
        });
      }
    }
    return null;
  }

  async login(
    schoolId: string,
    username: string,
    password: string,
    ctx: LoginContext = {},
  ) {
    // System-level lookup (runs as the privileged connection, bypassing RLS).
    const user = await this.findLoginUser(schoolId, username);
    // Counted against the account that was found, so an email and a code for
    // one teacher share one count; an unknown name is counted as typed.
    const account = `${schoolId}:${user?.id ?? username}`;
    try {
      this.attempts.assertAllowed(account, ctx.ip);
    } catch (e) {
      await this.recordLoginFailure(schoolId, username, ctx, {
        reason: "too many wrong passwords",
        userId: user?.id,
        role: user?.role,
      });
      throw e;
    }
    if (!user || user.status !== "ACTIVE") {
      await this.recordLoginFailure(schoolId, username, ctx, {
        reason: user ? `account ${user.status}` : "unknown user",
      });
      this.attempts.failed(account, ctx.ip);
      throw new UnauthorizedException("Invalid credentials");
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      await this.recordLoginFailure(schoolId, username, ctx, {
        reason: "wrong password",
        userId: user.id,
        role: user.role,
      });
      this.attempts.failed(account, ctx.ip);
      throw new UnauthorizedException("Invalid credentials");
    }
    this.attempts.succeeded(account, ctx.ip);
    // Checked after the password so a wrong password can never reveal a
    // school's billing state.
    //
    // A lapsed subscription used to end here, with "please contact Platform
    // Administrator". The screen that sells a plan sits behind sign-in, so the
    // one thing that would fix the situation was the one thing the school
    // could not reach, and every renewal became a phone call. An administrator
    // now gets a token scoped to billing and nothing else, so they can choose
    // a plan and pay for it themselves; the moment the payment clears, the
    // ordinary sign-in works again.
    //
    // Only an administrator, because only an administrator can buy anything.
    // A teacher meeting a lapsed plan still gets the refusal — with something
    // they can act on, which is to tell their administrator.
    const access = await this.subscriptions.schoolAccess(schoolId);
    if (!access.allowed) {
      const canRenew =
        user.role === "ADMINISTRATOR" || user.role === "SUPER_ADMINISTRATOR";
      await this.audit.record({
        schoolId,
        userId: user.id,
        username: user.username,
        role: user.role,
        module: AUTH_MODULE,
        action: canRenew ? "Renewal Session Issued" : LOGIN_FAILED,
        ip: ctx.ip ?? null,
        metadata: {
          reason: `subscription ${access.reason}`,
          userAgent: ctx.userAgent ?? null,
        },
      });
      if (!canRenew) {
        throw new ForbiddenException(
          `${access.message ?? "Your school subscription has expired."} Ask your school administrator to renew it.`,
        );
      }
      return {
        renewal: true as const,
        accessToken: await this.signBillingToken(user),
        access,
        user: this.userSummary(user),
      };
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    await this.audit.record({
      schoolId,
      userId: user.id,
      username: user.username,
      role: user.role,
      module: AUTH_MODULE,
      action: LOGIN_OK,
      ip: ctx.ip ?? null,
      metadata: { userAgent: ctx.userAgent ?? null },
    });
    return this.issueTokens(user);
  }

  /** One failed sign-in, recorded with why it failed (never shown to callers). */
  private async recordLoginFailure(
    schoolId: string,
    username: string,
    ctx: LoginContext,
    detail: { reason: string; userId?: string; role?: User["role"] },
  ): Promise<void> {
    await this.audit.record({
      schoolId,
      userId: detail.userId ?? null,
      username,
      role: detail.role ?? null,
      module: AUTH_MODULE,
      action: LOGIN_FAILED,
      ip: ctx.ip ?? null,
      metadata: { reason: detail.reason, userAgent: ctx.userAgent ?? null },
    });
  }

  /**
   * Issue a fresh access token from a refresh token WITHOUT rotating the
   * refresh token. Rotating on every call (revoke old + issue new) created a
   * race: a client that fires several requests in parallel (e.g. the teacher
   * portal loading profile + permissions + dashboard at once) triggers
   * overlapping refreshes; the second one presents a token the first already
   * revoked, gets 401, and the app force-logs-out to /login. Reusing the same
   * refresh token until it expires makes concurrent refreshes idempotent.
   */
  async refresh(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (
      !existing ||
      existing.revokedAt ||
      existing.expiresAt < new Date() ||
      existing.user.status !== "ACTIVE"
    ) {
      throw new UnauthorizedException("Invalid refresh token");
    }
    const accessToken = await this.signAccessToken(existing.user);
    return {
      accessToken,
      refreshToken,
      user: this.userSummary(existing.user),
    };
  }

  /** Revoke a refresh token (logout). */
  async logout(refreshToken: string): Promise<void> {
    const tokenHash = this.hashToken(refreshToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * A token that can pay for a plan and do nothing else.
   *
   * Thirty minutes, because it exists for one transaction and a credential
   * that outlives its purpose is a credential somebody finds later. It carries
   * no refresh token for the same reason \u2014 renewing it would mean renewing
   * the right to spend without signing in again.
   *
   * What it may reach is decided by @BillingScope() on the route, not here;
   * JwtAuthGuard refuses it everywhere else.
   */
  private async signBillingToken(user: User): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      sid: user.schoolId,
      role: user.role,
      username: user.username,
      scope: "BILLING",
      ...(user.customRoleId ? { crid: user.customRoleId } : {}),
    };
    return this.jwt.signAsync(payload, { expiresIn: 30 * 60 });
  }

  private async signAccessToken(user: User): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      sid: user.schoolId,
      role: user.role,
      username: user.username,
      ...(user.customRoleId ? { crid: user.customRoleId } : {}),
    };
    const minutes = await this.getSessionTimeoutMinutes(user.schoolId);
    return this.jwt.signAsync(payload, { expiresIn: minutes * 60 });
  }

  /**
   * A school can shorten/lengthen how long its staff stay signed in
   * (Settings → Security). Null keeps the platform default (JWT_ACCESS_TTL).
   * Also handed to the frontend (via /auth/me) so its idle-activity timer can
   * log a user out the moment they've been inactive this long, instead of
   * silently staying signed in via reactive refresh-on-401.
   */
  /**
   * The name a person is greeted by. The token carries only the username
   * ("kts"), which is how the dashboard used to greet a school's owner.
   */
  async fullNameOf(userId: string): Promise<string | null> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true },
    });
    return u?.fullName?.trim() || null;
  }

  async getSessionTimeoutMinutes(schoolId: string): Promise<number> {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { sessionTimeoutMinutes: true },
    });
    if (school?.sessionTimeoutMinutes) return school.sessionTimeoutMinutes;
    const ttlMs = parseDurationMs(
      this.config.get<string>("JWT_ACCESS_TTL") ?? "15m",
    );
    return Math.max(1, Math.round(ttlMs / 60_000));
  }

  private userSummary(user: User) {
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      schoolId: user.schoolId,
    };
  }

  private async issueTokens(user: User) {
    const accessToken = await this.signAccessToken(user);

    const raw = randomBytes(32).toString("hex");
    const ttlMs = parseDurationMs(
      this.config.get<string>("JWT_REFRESH_TTL") ?? "7d",
    );
    await this.prisma.refreshToken.create({
      data: {
        schoolId: user.schoolId,
        userId: user.id,
        tokenHash: this.hashToken(raw),
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });

    return {
      accessToken,
      refreshToken: raw,
      user: this.userSummary(user),
    };
  }

  /** Authenticated user changes their own password. */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== "ACTIVE") {
      throw new UnauthorizedException("Invalid credentials");
    }
    const ok = await verifyPassword(currentPassword, user.passwordHash);
    if (!ok) {
      throw new BadRequestException("Current password is incorrect");
    }
    await this.passwordPolicy.assertAllowed(user.schoolId, newPassword);
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (READABLE_ROLES.includes(user.role)) {
      await keepChosenPassword(this.prisma, user.schoolId, { userId }, newPassword);
    }
    // Every other device is signed out; this one goes on. Without a session of
    // its own it was thrown to the sign-in page a few minutes later.
    return this.issueTokens(user);
  }

  private hashToken(raw: string): string {
    return createHash("sha256").update(raw).digest("hex");
  }
}
