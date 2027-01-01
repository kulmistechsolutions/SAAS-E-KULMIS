import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { AGENT_ROUTE_KEY } from "./agent-route.decorator";
import {
  PLATFORM_ROLES,
  type PlatformAdminCtx,
  type PlatformJwtPayload,
} from "./platform.types";

interface PlatformRequest extends Request {
  platformAdmin?: PlatformAdminCtx;
}

/**
 * Guards platform (Super Admin) routes. Requires a valid access token whose
 * payload has `platform: true`. School tokens (which carry a schoolId, not the
 * platform flag) are rejected — keeping the two layers fully separate.
 *
 * An agent is refused every route not marked with @AgentRoute. Their account
 * and permissions are read from the database each time, so taking one away
 * works at once rather than when their token runs out.
 */
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PlatformRequest>();
    const [scheme, token] = (req.headers.authorization ?? "").split(" ");
    if (scheme !== "Bearer" || !token) {
      throw new UnauthorizedException("Missing bearer token");
    }
    let payload: PlatformJwtPayload;
    try {
      payload = this.jwt.verify<PlatformJwtPayload>(token);
    } catch {
      throw new UnauthorizedException("Invalid or expired token");
    }
    if (payload.platform !== true) {
      throw new UnauthorizedException("Not a platform token");
    }
    // A role nobody has defined is nobody, never the owner of everything.
    if (!PLATFORM_ROLES.includes(payload.role)) {
      throw new UnauthorizedException("Not a platform token");
    }
    req.platformAdmin = {
      adminId: payload.sub,
      username: payload.username,
      role: payload.role,
    };
    if (payload.role === "AGENT") {
      req.platformAdmin.permissions = await this.agentPermissions(ctx, payload.sub);
    }
    return true;
  }

  private async agentPermissions(ctx: ExecutionContext, id: string): Promise<string[]> {
    const needed = this.reflector.getAllAndOverride<string[] | undefined>(AGENT_ROUTE_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!needed) throw new ForbiddenException("This page is for the Super Admin only.");

    const agent = await this.prisma.platformAdmin.findUnique({
      where: { id },
      select: { role: true, isActive: true, permissions: true },
    });
    if (!agent?.isActive || agent.role !== "AGENT") {
      throw new UnauthorizedException("This account has been closed.");
    }
    if (!needed.every((p) => agent.permissions.includes(p))) {
      throw new ForbiddenException("The Super Admin has not allowed you to do this.");
    }
    return agent.permissions;
  }
}
