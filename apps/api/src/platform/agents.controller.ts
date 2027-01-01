import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import {
  agentCashSchema,
  createAgentSchema,
  payAgentSchema,
  updateAgentSchema,
} from "@ekulmis/shared";
import { z } from "zod";
import { Public } from "../auth/public.decorator";
import { AgentsService } from "./agents.service";
import { CurrentPlatformAdmin } from "./current-platform-admin.decorator";
import { PlatformGuard } from "./platform.guard";
import { PlatformRolesGuard, RequirePlatformRoles } from "./platform-roles.guard";
import type { PlatformAdminCtx } from "./platform.types";

const schoolAgentSchema = z.object({ agentId: z.string().min(1).nullable() });

function read<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
  return parsed.data;
}

/** The console's users: who they are, what they may do, what they are owed. */
@Public()
@UseGuards(PlatformGuard, PlatformRolesGuard)
@RequirePlatformRoles("SUPER_ADMIN")
@Controller("platform/agents")
export class AgentsController {
  constructor(private readonly agents: AgentsService) {}

  @Get()
  list() {
    return this.agents.list();
  }

  @Get("schools")
  schools() {
    return this.agents.assignableSchools();
  }

  @Put("schools/:schoolId")
  setSchool(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("schoolId") schoolId: string,
    @Body() body: unknown,
  ) {
    return this.agents.setSchoolAgent(schoolId, read(schoolAgentSchema, body).agentId, admin);
  }

  @Get(":id")
  detail(@Param("id") id: string) {
    return this.agents.detail(id);
  }

  @Post()
  create(@CurrentPlatformAdmin() admin: PlatformAdminCtx, @Body() body: unknown) {
    return this.agents.create(read(createAgentSchema, body), admin);
  }

  @Patch(":id")
  update(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.agents.update(id, read(updateAgentSchema, body), admin);
  }

  @Post(":id/payouts")
  pay(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.agents.pay(id, read(payAgentSchema, body), admin);
  }

  @Post(":id/cash")
  cash(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.agents.recordCash(id, read(agentCashSchema, body), admin);
  }

  @Delete(":id/cash/:commissionId")
  removeCash(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Param("commissionId") commissionId: string,
  ) {
    return this.agents.removeCash(id, commissionId, admin);
  }
}
