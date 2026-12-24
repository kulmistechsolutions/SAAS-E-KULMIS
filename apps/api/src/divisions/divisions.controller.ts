import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import {
  assignDivisionSchema,
  createDivisionSchema,
  updateDivisionSchema,
  UserRole,
} from "@ekulmis/shared";
import { DivisionsService } from "./divisions.service";
import { Roles } from "../auth/roles.decorator";
import { STAFF_ROLES } from "../auth/role-groups";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";

/** Every staff filter needs the list; only an administrator changes it. */
@Roles(...STAFF_ROLES)
@Controller("divisions")
export class DivisionsController {
  constructor(private readonly service: DivisionsService) {}

  @Get()
  findAll(@CurrentUser() me: AuthUser) {
    return this.service.findAll(me.schoolId);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Post()
  create(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = createDivisionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.service.create(me.schoolId, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Post("assign")
  assign(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = assignDivisionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.service.assign(me.schoolId, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Patch(":id")
  update(@CurrentUser() me: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    const parsed = updateDivisionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.service.update(me.schoolId, id, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Delete(":id")
  remove(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.service.remove(me.schoolId, id);
  }
}
