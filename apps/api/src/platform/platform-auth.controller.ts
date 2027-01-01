import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { loginSchema } from "@ekulmis/shared";
import { PlatformAuthService } from "./platform-auth.service";
import { PlatformGuard } from "./platform.guard";
import { AgentRoute } from "./agent-route.decorator";
import { CurrentPlatformAdmin } from "./current-platform-admin.decorator";
import type { PlatformAdminCtx } from "./platform.types";
import { Public } from "../auth/public.decorator";

/** Super Admin authentication — completely separate from school login. */
@Public()
@Controller("platform/auth")
export class PlatformAuthController {
  constructor(private readonly auth: PlatformAuthService) {}

  /** Opens every school at once, so it is held to the strictest limit there is. */
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post("login")
  async login(@Body() body: unknown, @Req() req: Request) {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.auth.login(parsed.data.identifier, parsed.data.password, {
      ip: req.ip ?? null,
      userAgent: req.headers["user-agent"] ?? null,
    });
  }

  @Post("refresh")
  refresh(@Body() body: { refreshToken?: string }) {
    if (!body?.refreshToken) {
      throw new BadRequestException("refreshToken is required");
    }
    return this.auth.refresh(body.refreshToken);
  }

  @Post("logout")
  @HttpCode(200)
  async logout(@Body() body: { refreshToken?: string }) {
    if (body?.refreshToken) await this.auth.logout(body.refreshToken);
    return { success: true };
  }

  @UseGuards(PlatformGuard)
  @AgentRoute()
  @Get("me")
  async me(@CurrentPlatformAdmin() admin: PlatformAdminCtx) {
    const row = await this.auth.getAdminProfile(admin.adminId);
    return row ?? {
      adminId: admin.adminId,
      username: admin.username,
      role: admin.role,
    };
  }
}
