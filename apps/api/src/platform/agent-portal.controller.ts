import { BadRequestException, Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { agentCreateSchoolSchema } from "@ekulmis/shared";
import { z } from "zod";
import { Public } from "../auth/public.decorator";
import { AgentRoute } from "./agent-route.decorator";
import { AgentsService } from "./agents.service";
import { CurrentPlatformAdmin } from "./current-platform-admin.decorator";
import { PlatformGuard } from "./platform.guard";
import { PlatformRolesGuard, RequirePlatformRoles } from "./platform-roles.guard";
import type { PlatformAdminCtx } from "./platform.types";

/**
 * An agent's own pages. Whose schools and whose money is taken from the token,
 * never from the request, so there is no id to change to reach another's.
 */
@Public()
@UseGuards(PlatformGuard, PlatformRolesGuard)
@RequirePlatformRoles("AGENT")
@Controller("platform/agent")
export class AgentPortalController {
  constructor(private readonly agents: AgentsService) {}

  @AgentRoute()
  @Get("overview")
  overview(@CurrentPlatformAdmin() me: PlatformAdminCtx) {
    return this.agents.overview(me);
  }

  @AgentRoute("schools.create")
  @Post("schools")
  createSchool(@CurrentPlatformAdmin() me: PlatformAdminCtx, @Body() body: unknown) {
    const parsed = agentCreateSchoolSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.agents.createSchool(me, parsed.data);
  }

  @AgentRoute("subscriptions.assign")
  @Post("schools/:schoolId/plan")
  assignPlan(
    @CurrentPlatformAdmin() me: PlatformAdminCtx,
    @Param("schoolId") schoolId: string,
    @Body() body: unknown,
  ) {
    const parsed = z.object({ planId: z.string().min(1) }).safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.agents.assignPlan(me, schoolId, parsed.data.planId);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @AgentRoute()
  @Post("password")
  password(@CurrentPlatformAdmin() me: PlatformAdminCtx, @Body() body: unknown) {
    const parsed = z
      .object({ current: z.string().min(1).max(200), next: z.string().min(8).max(200) })
      .safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.agents.changePassword(me, parsed.data.current, parsed.data.next);
  }
}
