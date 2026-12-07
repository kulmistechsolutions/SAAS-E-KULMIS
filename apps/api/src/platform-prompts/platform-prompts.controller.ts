import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from "@nestjs/common";
import { PlatformPromptsService } from "./platform-prompts.service";
import { PlatformGuard } from "../platform/platform.guard";
import { PlatformRolesGuard, RequirePlatformRoles } from "../platform/platform-roles.guard";
import { CurrentPlatformAdmin } from "../platform/current-platform-admin.decorator";
import type { PlatformAdminCtx } from "../platform/platform.types";
import { Public } from "../auth/public.decorator";
import { Roles } from "../auth/roles.decorator";
import { STAFF_ROLES } from "../auth/role-groups";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";

/** The platform owner writes messages and questions, and reads the answers. */
@Public() // the school JwtAuthGuard steps aside; PlatformGuard decides
@UseGuards(PlatformGuard, PlatformRolesGuard)
@Controller("platform/prompts")
export class PlatformPromptsAdminController {
  constructor(private readonly prompts: PlatformPromptsService) {}

  @Get()
  list() {
    return this.prompts.list();
  }

  @Get(":id")
  detail(@Param("id") id: string) {
    return this.prompts.detail(id);
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post()
  create(@CurrentPlatformAdmin() admin: PlatformAdminCtx, @Body() body: unknown) {
    return this.prompts.create(admin, body);
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Put(":id")
  update(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.prompts.update(admin, id, body);
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Patch(":id/status")
  setStatus(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Body() body: { status?: unknown },
  ) {
    return this.prompts.setStatus(admin, id, body?.status);
  }
}

/** School staff: the messages waiting for them, and their replies. */
@Roles(...STAFF_ROLES)
@Controller("prompts")
export class PlatformPromptsSchoolController {
  constructor(private readonly prompts: PlatformPromptsService) {}

  @Get("active")
  active(@CurrentUser() me: AuthUser) {
    return this.prompts.activeFor(me);
  }

  @Post(":id/seen")
  seen(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.prompts.seen(me, id);
  }

  @Post(":id/dismiss")
  dismiss(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.prompts.dismiss(me, id);
  }

  @Post(":id/respond")
  respond(@CurrentUser() me: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.prompts.respond(me, id, body);
  }
}
