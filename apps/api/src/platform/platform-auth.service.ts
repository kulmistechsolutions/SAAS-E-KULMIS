import { Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomBytes } from "node:crypto";
import type { PlatformAdmin } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { verifyPassword } from "../auth/password.util";
import { LoginAttemptsService } from "../auth/login-attempts.service";
import type { PlatformJwtPayload } from "./platform.types";

function parseDurationMs(value: string): number {
  const m = /^(\d+)([smhd])$/.exec(value.trim());
  if (!m) return 7 * 24 * 60 * 60 * 1000;
  const n = Number(m[1]);
  const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]!]!;
  return n * unit;
}

/** Authentication for platform Super Admins (separate from school users). */
@Injectable()
export class PlatformAuthService {
  private readonly logger = new Logger(PlatformAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly attempts: LoginAttemptsService,
  ) {}

  async login(
    username: string,
    password: string,
    ctx: { ip?: string | null; userAgent?: string | null } = {},
  ) {
    const account = `platform:${username}`;
    try {
      this.attempts.assertAllowed(account, ctx.ip);
    } catch (e) {
      await this.recordLogin("LOGIN_FAILED", null, username, ctx, "too many wrong passwords");
      throw e;
    }
    const admin = await this.prisma.platformAdmin.findUnique({
      where: { username },
    });
    if (!admin || !(await verifyPassword(password, admin.passwordHash))) {
      this.attempts.failed(account, ctx.ip);
      await this.recordLogin(
        "LOGIN_FAILED",
        admin?.id ?? null,
        username,
        ctx,
        admin ? "wrong password" : "unknown user",
      );
      throw new UnauthorizedException("Invalid credentials");
    }
    this.attempts.succeeded(account, ctx.ip);
    if (!admin.isActive) {
      await this.recordLogin("LOGIN_FAILED", admin.id, username, ctx, "account closed");
      throw new UnauthorizedException("This account has been closed.");
    }
    await this.recordLogin("LOGIN", admin.id, admin.username, ctx);
    return this.issueTokens(admin);
  }

  /** Every sign-in to the console, right or wrong. Never stops the sign-in. */
  private async recordLogin(
    action: "LOGIN" | "LOGIN_FAILED",
    adminId: string | null,
    username: string,
    ctx: { ip?: string | null; userAgent?: string | null },
    reason?: string,
  ): Promise<void> {
    try {
      await this.prisma.platformAuditLog.create({
        data: {
          adminId: adminId ?? "unknown",
          username: username.slice(0, 100),
          module: "auth",
          action,
          newValue: {
            ip: ctx.ip ?? null,
            userAgent: ctx.userAgent?.slice(0, 300) ?? null,
            ...(reason ? { reason } : {}),
          },
        },
      });
    } catch (e) {
      this.logger.warn(`Failed to record platform sign-in: ${String(e)}`);
    }
  }

  async refresh(refreshToken: string) {
    const tokenHash = this.hash(refreshToken);
    const existing = await this.prisma.platformRefreshToken.findUnique({
      where: { tokenHash },
      include: { admin: true },
    });
    if (
      !existing ||
      existing.revokedAt ||
      existing.expiresAt < new Date() ||
      !existing.admin.isActive
    ) {
      throw new UnauthorizedException("Invalid refresh token");
    }
    await this.prisma.platformRefreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    return this.issueTokens(existing.admin);
  }

  async logout(refreshToken: string): Promise<void> {
    const tokenHash = this.hash(refreshToken);
    await this.prisma.platformRefreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async getAdminProfile(adminId: string) {
    const admin = await this.prisma.platformAdmin.findUnique({
      where: { id: adminId },
      select: { id: true, username: true, name: true, role: true, permissions: true },
    });
    if (!admin) return null;
    return {
      adminId: admin.id,
      username: admin.username,
      name: admin.name,
      role: admin.role,
      permissions: admin.permissions,
    };
  }

  private async issueTokens(admin: PlatformAdmin) {
    const role = admin.role;
    const payload: PlatformJwtPayload = {
      sub: admin.id,
      platform: true,
      username: admin.username,
      role,
    };
    const accessToken = await this.jwt.signAsync(payload);

    const raw = randomBytes(32).toString("hex");
    const ttlMs = parseDurationMs(
      this.config.get<string>("JWT_REFRESH_TTL") ?? "7d",
    );
    await this.prisma.platformRefreshToken.create({
      data: {
        adminId: admin.id,
        tokenHash: this.hash(raw),
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });

    return {
      accessToken,
      refreshToken: raw,
      admin: {
        id: admin.id,
        username: admin.username,
        name: admin.name,
        role,
        permissions: admin.permissions,
      },
    };
  }

  private hash(raw: string): string {
    return createHash("sha256").update(raw).digest("hex");
  }
}
