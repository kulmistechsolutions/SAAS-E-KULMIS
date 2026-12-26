import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { isPhotoVariant, sendPhoto } from "./photo-variants";
import {
  addStudentClassSchema,
  registerStudentSchema,
  replaceStudentSchema,
  resetStudentPortalPasswordSchema,
  updateStudentSchema,
  uploadStudentPhotoSchema,
  UserRole,
} from "@ekulmis/shared";
import { StudentsService } from "./students.service";
import { TeachersService } from "../teachers/teachers.service";
import { ScopeService } from "../scope/scope.service";
import { Roles } from "../auth/roles.decorator";
import { STAFF_ROLES } from "../auth/role-groups";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";

// Staff-only by default (excludes PARENT/STUDENT). Mutation handlers below
// override this with the stricter @Roles(ADMINISTRATOR).
@Roles(...STAFF_ROLES)
@Controller("students")
export class StudentsController {
  constructor(
    private readonly students: StudentsService,
    private readonly teachers: TeachersService,
    private readonly scope: ScopeService,
  ) {}

  /**
   * Keep a single student behind the same fence as the list.
   *
   * Filtering the directory is only half the job: the record of any child in
   * the school is one id away, and an id is easy to come by. Both roles that
   * hold a slice of the school are checked here, so the by-id routes cannot be
   * used to walk around the list.
   */
  private async assertCanAccessStudent(me: AuthUser, studentId: string) {
    if (me.role === "TEACHER") {
      const mine = await this.teachers.myStudents(me.schoolId, me.userId);
      if (!mine.some((s) => s.id === studentId)) {
        throw new ForbiddenException(
          "You can only access students in your assigned classes",
        );
      }
      return;
    }

    const scope = await this.scope.visibleScope(me.schoolId, me.userId, me.permissionRole);
    if (!scope) return;
    const student = await this.students.findOne(me.schoolId, studentId);
    // Section too: filtering the list by section while letting any id through
    // by URL would leave the fence with a gate in it.
    if (!student || !this.scope.covers(scope, student.classId, student.sectionId)) {
      throw new ForbiddenException(
        "That student is not in a class you have been assigned.",
      );
    }
  }

  // Reception registers students at the front desk (matrix: students create).
  @Roles(UserRole.ADMINISTRATOR, UserRole.RECEPTION_OFFICER)
  @RequirePermission("students.create")
  @Post()
  register(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = registerStudentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.students.register(me.schoolId, parsed.data);
  }

  /**
   * Reading the roster is not owning the student directory.
   *
   * Five desks need these names to do their own job: the office that manages
   * students, the officer taking a register, the clerk collecting fees, the
   * exam manager building a roster, the academic manager running promotions.
   * Naming each one keeps the list exactly as wide as it is today while
   * making the reason readable — and the Students *page* still needs
   * students.view, so this widens no menu.
   */
  @RequirePermission(
    "students.view",
    "attendance.view",
    "fees.view",
    "examinations.view",
    "promotions.view",
  )
  @Get()
  async findAll(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId?: string,
    @Query("sectionId") sectionId?: string,
    @Query("status") status?: string,
    @Query("gender") gender?: string,
    @Query("lite") lite?: string,
  ) {
    if (me.role === "TEACHER") {
      let mine = await this.teachers.myStudents(me.schoolId, me.userId);
      if (classId) mine = mine.filter((s) => s.classId === classId);
      if (sectionId) mine = mine.filter((s) => s.sectionId === sectionId);
      if (status) mine = mine.filter((s) => s.status === status);
      if (gender) mine = mine.filter((s) => s.gender === gender);
      return mine;
    }

    // Anyone the school has scoped sees the children in their own classes and
    // no others. Without this they could read the whole student directory —
    // every name, parent and phone number in it — which is more than taking a
    // register requires and more than the school agreed to hand over.
    const scope = await this.scope.visibleScope(me.schoolId, me.userId, me.permissionRole);
    if (scope) {
      if (scope.length === 0) return [];
      // A named class outside the scope is answered with nothing rather than
      // quietly widened to what they may see.
      if (classId && !this.scope.covers(scope, classId, sectionId ?? null)) {
        return [];
      }
    }
    return this.students.findAll(
      me.schoolId,
      {
        classId,
        sectionId,
        status,
        gender,
        // Passed whole so a grant narrowed to one section survives; sending a
        // list of class ids lost the section every time.
        ...(scope && !classId ? { scopeWhere: this.scope.studentWhere(scope) } : {}),
      },
      { includePhotoUrls: lite !== "1" },
    );
  }

  @RequirePermission(
    "students.view",
    "attendance.view",
    "fees.view",
    "examinations.view",
    "promotions.view",
  )
  @Get(":id/attendance")
  async attendance(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("limit") limit?: string,
    @Query("academicYearId") academicYearId?: string,
  ) {
    await this.assertCanAccessStudent(me, id);
    return this.students.attendanceHistory(
      me.schoolId,
      id,
      limit ? Number(limit) : 60,
      academicYearId,
    );
  }

  /** One student's whole attendance history, over any dates. */
  @RequirePermission("students.view", "attendance.view")
  @Get(":id/attendance-sheet")
  async attendanceSheet(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
    @Query("shiftId") shiftId?: string,
    @Query("status") status?: string,
  ) {
    const scope = await this.scope.attendanceScope(me);
    return this.students.attendanceSheet(
      me.schoolId,
      id,
      { dateFrom, dateTo, shiftId, status },
      this.scope.attendeeWhere(scope),
    );
  }

  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("students.update")
  @Post(":id/photo")
  async uploadPhoto(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = uploadStudentPhotoSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const buffer = Buffer.from(parsed.data.file, "base64");
    return this.students.uploadPhoto(
      me.schoolId,
      id,
      buffer,
      parsed.data.mimeType,
    );
  }

  @RequirePermission(
    "students.view",
    "attendance.view",
    "fees.view",
    "examinations.view",
    "promotions.view",
  )
  @Get(":id/photo")
  async getPhoto(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("size") size: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.assertCanAccessStudent(me, id);
    const { buffer, contentType } = await this.students.getPhoto(
      me.schoolId,
      id,
      isPhotoVariant(size) ? size : undefined,
    );
    sendPhoto(req, res, buffer, contentType);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("students.update")
  @Delete(":id/photo")
  removePhoto(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.students.deletePhoto(me.schoolId, id);
  }

  @RequirePermission(
    "students.view",
    "attendance.view",
    "fees.view",
    "examinations.view",
    "promotions.view",
  )
  @Get(":id")
  async findOne(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    await this.assertCanAccessStudent(me, id);
    return this.students.findOne(me.schoolId, id);
  }

  // Reception updates student records (matrix: students update).
  @Roles(UserRole.ADMINISTRATOR, UserRole.RECEPTION_OFFICER)
  @RequirePermission("students.update")
  @Patch(":id")
  update(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = updateStudentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.students.update(me.schoolId, id, parsed.data);
  }

  /** Bulk delete from the students page multi-select. IDs are not reused. */
  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("students.delete")
  @Post("bulk-delete")
  removeMany(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const ids = (body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) {
      throw new BadRequestException("ids must be an array of student ids");
    }
    return this.students.removeMany(me.schoolId, ids as string[]);
  }

  /**
   * Delete a student and register a new one in their place, keeping the old
   * ID, the old S/N, both or neither. Held to the same people as deleting,
   * because that is what it does to the student being replaced.
   */
  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("students.delete")
  @Post(":id/replace")
  replace(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = replaceStudentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.students.replace(me.schoolId, id, parsed.data, {
      userId: me.userId,
      username: me.username,
      role: me.role,
    });
  }

  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("students.delete")
  @Delete(":id")
  remove(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.students.remove(me.schoolId, id);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.RECEPTION_OFFICER)
  @RequirePermission("students.update")
  @Get(":id/portal-password")
  viewPortalPassword(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.students.viewPortalPassword(me.schoolId, id, me);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.RECEPTION_OFFICER)
  @RequirePermission("students.update")
  @Post(":id/reset-portal-password")
  resetPortalPassword(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = resetStudentPortalPasswordSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.students.resetPortalPassword(me.schoolId, id, parsed.data.password);
  }

  /** Put an existing student into one more class (they keep one record). */
  @Roles(UserRole.ADMINISTRATOR, UserRole.RECEPTION_OFFICER)
  @RequirePermission("students.update")
  @Post(":id/classes")
  addClass(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = addStudentClassSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.students.addClass(me.schoolId, id, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.RECEPTION_OFFICER)
  @RequirePermission("students.update")
  @Delete(":id/classes/:enrollmentId")
  removeClass(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Param("enrollmentId") enrollmentId: string,
  ) {
    return this.students.removeClass(me.schoolId, id, enrollmentId);
  }
}
