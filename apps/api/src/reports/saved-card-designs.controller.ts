import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put } from "@nestjs/common";
import { UserRole } from "@ekulmis/shared";
import type { ZodTypeAny, z } from "zod";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";
import { Roles } from "../auth/roles.decorator";
import {
  SavedCardDesignsService,
  createSavedDesignSchema,
  updateSavedDesignSchema,
} from "./saved-card-designs.service";

function read<T extends ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
  return parsed.data;
}

/**
 * Named ID card designs. Everyone who prints cards may use them; the people who
 * may edit card layouts may keep them; only an administrator turns the lock.
 *
 * The writes name roles and no permission on purpose: a route that declares a
 * permission is decided by it alone, so anyone allowed to print would have been
 * able to unlock a design.
 */
@Roles(
  UserRole.ADMINISTRATOR,
  UserRole.SUPER_ADMINISTRATOR,
  UserRole.EXAM_MANAGER,
  UserRole.ACADEMIC_MANAGER,
  UserRole.RECEPTION_OFFICER,
  UserRole.RECEPTION,
)
@Controller("saved-card-designs")
export class SavedCardDesignsController {
  constructor(private readonly designs: SavedCardDesignsService) {}

  @RequirePermission("students.print", "examinations.print")
  @Get()
  list(@CurrentUser() me: AuthUser) {
    return this.designs.list(me.schoolId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.SUPER_ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @Post()
  create(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    return this.designs.create(me.schoolId, me.userId, read(createSavedDesignSchema, body));
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.SUPER_ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @Patch(":id")
  update(@CurrentUser() me: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.designs.update(me.schoolId, me.userId, id, read(updateSavedDesignSchema, body));
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.SUPER_ADMINISTRATOR)
  @Put(":id/lock")
  lock(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.designs.setLocked(me.schoolId, id, true);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.SUPER_ADMINISTRATOR)
  @Delete(":id/lock")
  unlock(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.designs.setLocked(me.schoolId, id, false);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.SUPER_ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @Delete(":id")
  remove(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.designs.remove(me.schoolId, id);
  }
}
