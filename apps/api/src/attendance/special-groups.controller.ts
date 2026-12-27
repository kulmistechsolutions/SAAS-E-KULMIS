import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  attendanceNoteSchema,
  markSpecialAttendanceSchema,
  saveSpecialGroupSchema,
  specialGroupMembersSchema,
} from "@ekulmis/shared";
import { AuditService } from "../audit/audit.service";
import type { AuthUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { RequirePermission } from "../auth/require-permission.decorator";
import { STAFF_ROLES } from "../auth/role-groups";
import { Roles } from "../auth/roles.decorator";
import { SpecialGroupsService } from "./special-groups.service";

/**
 * Special attendance groups.
 *
 * Making a group, filling it and appointing its people needs
 * `attendance.approve`, which a school gives its administrators and never its
 * officers or teachers. Taking the register needs `attendance.create` and
 * being assigned to that group; the service checks the second.
 */
@Roles(...STAFF_ROLES)
@Controller("attendance-groups")
export class SpecialGroupsController {
  constructor(
    private readonly groups: SpecialGroupsService,
    private readonly audit: AuditService,
  ) {}

  @RequirePermission("attendance.view")
  @Get()
  list(@CurrentUser() me: AuthUser, @Query("date") date?: string) {
    return this.groups.list(me, date);
  }

  @RequirePermission("attendance.approve")
  @Get("staff")
  staff(@CurrentUser() me: AuthUser) {
    return this.groups.assignable(me.schoolId);
  }

  @RequirePermission("attendance.approve")
  @Get("students")
  students(@CurrentUser() me: AuthUser) {
    return this.groups.candidates(me);
  }

  @RequirePermission("attendance.approve")
  @Post()
  async create(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = saveSpecialGroupSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const res = await this.groups.create(me, parsed.data);
    await this.log(me, "SPECIAL_GROUP_CREATED", { groupId: res.id, name: parsed.data.name });
    return res;
  }

  @RequirePermission("attendance.view")
  @Get(":id")
  detail(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.groups.detail(me, id);
  }

  @RequirePermission("attendance.approve")
  @Patch(":id")
  async update(@CurrentUser() me: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    const parsed = saveSpecialGroupSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const res = await this.groups.update(me, id, parsed.data);
    await this.log(me, "SPECIAL_GROUP_UPDATED", {
      groupId: id,
      name: parsed.data.name,
      status: parsed.data.status,
      staff: parsed.data.staffUserIds.length,
    });
    return res;
  }

  @RequirePermission("attendance.approve")
  @Delete(":id")
  async remove(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    const res = await this.groups.remove(me, id);
    await this.log(me, "SPECIAL_GROUP_DELETED", { groupId: id, name: res.name });
    return res;
  }

  @RequirePermission("attendance.approve")
  @Post(":id/members")
  async members(@CurrentUser() me: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    const parsed = specialGroupMembersSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const res = await this.groups.members(me, id, parsed.data.add, parsed.data.remove);
    await this.log(me, "SPECIAL_GROUP_MEMBERS_CHANGED", { groupId: id, ...res });
    return res;
  }

  @RequirePermission("attendance.view")
  @Get(":id/register")
  register(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("sessionId") sessionId?: string,
    @Query("date") date?: string,
  ) {
    if (!sessionId || !date) throw new BadRequestException("sessionId and date are required");
    return this.groups.register(me, id, sessionId, date);
  }

  @RequirePermission("attendance.create")
  @Post(":id/register")
  async mark(@CurrentUser() me: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    const parsed = markSpecialAttendanceSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const res = await this.groups.mark(me, id, parsed.data);
    await this.log(me, "SPECIAL_ATTENDANCE_TAKEN", {
      groupId: id,
      group: res.group,
      date: parsed.data.date,
      created: res.created,
      updated: res.updated,
    });
    return res;
  }

  @RequirePermission("attendance.create")
  @Patch(":id/records/:recordId/note")
  note(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Param("recordId") recordId: string,
    @Body() body: unknown,
  ) {
    const parsed = attendanceNoteSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.groups.setNote(me, id, recordId, parsed.data.note);
  }

  @RequirePermission("attendance.view")
  @Get(":id/report")
  report(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("sessionId") sessionId?: string,
    @Query("status") status?: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
    @Query("studentId") studentId?: string,
  ) {
    return this.groups.report(me, id, { sessionId, status, dateFrom, dateTo, studentId });
  }

  private log(me: AuthUser, action: string, metadata: Record<string, unknown>) {
    return this.audit.record({
      schoolId: me.schoolId,
      userId: me.userId,
      username: me.username,
      role: me.role,
      module: "attendance",
      action,
      metadata,
    });
  }
}
