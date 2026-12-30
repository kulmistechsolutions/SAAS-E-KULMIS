import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import {
  bulkCreateAssignmentsSchema,
  createAssignmentSchema,
  UserRole,
} from "@ekulmis/shared";
import { TeacherAssignmentsService } from "./teacher-assignments.service";
import { TeachersService } from "./teachers.service";
import { Roles } from "../auth/roles.decorator";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";
import { refuseTeacher } from "./refuse-teacher";

// Class-subject-teacher scheduling data is only relevant to whoever manages
// the teacher directory (admin/academic manager) or the teacher themself
// (own assignments, scoped inside each handler below) — not to Finance or
// Attendance officers, whose own features never read this endpoint.
@Roles(UserRole.ADMINISTRATOR, UserRole.ACADEMIC_MANAGER, UserRole.TEACHER)
@Controller("teacher-assignments")
export class TeacherAssignmentsController {
  constructor(
    private readonly assignments: TeacherAssignmentsService,
    private readonly teachers: TeachersService,
  ) {}

  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("teachers.update", "academics.update")
  @Post()
  create(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    refuseTeacher(me, "Only the school office assigns subjects to teachers");
    const parsed = createAssignmentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.assignments.create(me.schoolId, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("teachers.update", "academics.update")
  @Post("bulk")
  createBulk(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    refuseTeacher(me, "Only the school office assigns subjects to teachers");
    const parsed = bulkCreateAssignmentsSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.assignments.createBulk(me.schoolId, parsed.data);
  }

  @RequirePermission("teachers.view", "academics.view")
  @Get()
  async findAll(
    @CurrentUser() me: AuthUser,
    @Query("teacherId") teacherId?: string,
    @Query("classId") classId?: string,
    @Query("academicYearId") academicYearId?: string,
  ) {
    if (me.role === "TEACHER") {
      const teacher = await this.teachers.findByUserId(me.schoolId, me.userId);
      if (teacherId && teacherId !== teacher.id) {
        throw new ForbiddenException(
          "Teachers may only view their own assignments",
        );
      }
      return this.assignments.findAll(me.schoolId, {
        teacherId: teacher.id,
        classId,
        academicYearId,
      });
    }
    return this.assignments.findAll(me.schoolId, {
      teacherId,
      classId,
      academicYearId,
    });
  }

  @RequirePermission("teachers.view", "academics.view")
  @Get(":id")
  async findOne(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    const row = await this.assignments.findOne(me.schoolId, id);
    if (me.role === "TEACHER") {
      const teacher = await this.teachers.findByUserId(me.schoolId, me.userId);
      if (row.teacherId !== teacher.id) {
        throw new ForbiddenException(
          "Teachers may only view their own assignments",
        );
      }
    }
    return row;
  }

  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("teachers.delete", "academics.update")
  @Delete(":id")
  remove(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    refuseTeacher(me, "Only the school office assigns subjects to teachers");
    return this.assignments.remove(me.schoolId, id);
  }
}
