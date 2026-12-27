import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  attendanceNoteSchema,
  markStudentAttendanceSchema,
  openBackfillSchema,
  UserRole,
} from "@ekulmis/shared";
import { StudentAttendanceService } from "./student-attendance.service";
import { TeachersService } from "../teachers/teachers.service";
import { AttendanceScopeService } from "./attendance-scope.service";
import { ScopeService } from "../scope/scope.service";
import { Roles } from "../auth/roles.decorator";
import { STAFF_ROLES } from "../auth/role-groups";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";

// Staff-only by default (excludes PARENT/STUDENT). The `mark` handler below
// overrides this with a stricter write-role set.
@Roles(...STAFF_ROLES)
@Controller("student-attendance")
export class StudentAttendanceController {
  constructor(
    private readonly attendance: StudentAttendanceService,
    private readonly teachers: TeachersService,
    private readonly scope: AttendanceScopeService,
    private readonly divisions: ScopeService,
  ) {}

  /**
   * Whether this person may touch this register at all.
   *
   * Two kinds of scoping meet here. A teacher is limited to the classes they
   * are assigned to teach; an attendance officer to the classes, sections and
   * shifts an administrator granted them. Everyone else — administrators and
   * the roles that supervise them — is unrestricted, because a school that
   * cannot see its own registers cannot supervise the people taking them.
   */
  private async assertClassAccess(
    me: AuthUser,
    classId: string,
    sectionId?: string | null,
    shiftId?: string | null,
  ) {
    await this.scope.assertCanTake(me.schoolId, me.userId, me.role, {
      classId,
      sectionId: sectionId ?? null,
      shiftId: shiftId ?? null,
    });
    if (me.role !== "TEACHER") return;
    await this.teachers.assertOwnsAssignment(me.schoolId, me.userId, {
      classId,
      sectionId: sectionId ?? null,
    });
  }

  @Roles(
    UserRole.ADMINISTRATOR,
    UserRole.ATTENDANCE_OFFICER,
    UserRole.TEACHER,
  )
  @RequirePermission("attendance.create")
  @Post("mark")
  async mark(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = markStudentAttendanceSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    await this.assertClassAccess(
      me,
      parsed.data.classId,
      parsed.data.sectionId,
      parsed.data.shiftId ?? null,
    );
    return this.attendance.mark(me.schoolId, parsed.data, me.userId, me.role);
  }

  /** Add, change or clear the reason of one excused day. */
  @Roles(
    UserRole.ADMINISTRATOR,
    UserRole.ATTENDANCE_OFFICER,
    UserRole.TEACHER,
  )
  @RequirePermission("attendance.create")
  @Patch(":id/note")
  async note(@CurrentUser() me: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    const parsed = attendanceNoteSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const row = await this.attendance.markOf(me.schoolId, id);
    await this.assertClassAccess(me, row.classId, row.sectionId, row.shiftId);
    return this.attendance.setNote(me.schoolId, id, parsed.data.note, row, me);
  }

  @RequirePermission("attendance.view")
  @Get()
  async list(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("date") date: string,
    @Query("sectionId") sectionId?: string,
    @Query("shiftId") shiftId?: string,
  ) {
    if (!classId || !date) {
      throw new BadRequestException("classId and date are required");
    }
    await this.assertClassAccess(me, classId, sectionId ?? null, shiftId ?? null);
    return this.attendance.list(
      me.schoolId,
      classId,
      sectionId ?? null,
      date,
      shiftId ?? null,
    );
  }

  /** One day of a class with every roll call side by side. */
  @RequirePermission("attendance.view")
  @Get("sessions")
  async sessions(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("date") date: string,
    @Query("sectionId") sectionId?: string,
  ) {
    if (!classId || !date) {
      throw new BadRequestException("classId and date are required");
    }
    await this.assertClassAccess(me, classId, sectionId ?? null, null);
    return this.attendance.sessions(me.schoolId, classId, sectionId ?? null, date);
  }

  /**
   * Catch-up marking: the window, and today where the school is.
   *
   * Read by every staff account, because the marking screen has to know
   * whether a past day may be entered before it offers to enter one.
   */
  @RequirePermission("attendance.view")
  @Get("backfill")
  backfill(@CurrentUser() me: AuthUser) {
    return this.attendance.backfillState(me.schoolId);
  }

  /**
   * Open it over a stretch of days already taught, or close it again.
   *
   * A school joining halfway through the year arrives with months of registers
   * on paper. This is how they go in: the school opens the window, the people
   * who normally take the register fill the days, and the school closes it. It
   * is not a setting that drifts — it names its dates, it records who opened
   * it, and the screen says it is open for as long as it is.
   */
  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("settings.update")
  @Post("backfill/open")
  openBackfill(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = openBackfillSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.attendance.openBackfill(
      me.schoolId,
      parsed.data.from,
      parsed.data.to,
      { userId: me.userId, name: me.username },
    );
  }

  @Roles(UserRole.ADMINISTRATOR)
  @RequirePermission("settings.update")
  @Post("backfill/close")
  closeBackfill(@CurrentUser() me: AuthUser) {
    return this.attendance.closeBackfill(me.schoolId);
  }

  /**
   * One month of a register, day by day.
   *
   * What a school catching up needs and could not get: which days are done,
   * which are still missing, and how far each got. Opening thirty-one days one
   * at a time to find out is how a day stays unmarked.
   */
  @RequirePermission("attendance.view")
  @Get("month-status")
  async monthStatus(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("year") year: string,
    @Query("month") month: string,
    @Query("sectionId") sectionId?: string,
    @Query("shiftId") shiftId?: string,
  ) {
    const y = Number(year);
    const m = Number(month);
    if (!classId || !Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
      throw new BadRequestException("classId, year and month (1-12) are required");
    }
    await this.assertClassAccess(me, classId, sectionId ?? null, shiftId ?? null);
    return this.attendance.monthStatus(
      me.schoolId,
      classId,
      sectionId ?? null,
      shiftId ?? null,
      y,
      m,
    );
  }

  /** The classes this account may take attendance for. */
  @RequirePermission("attendance.view")
  @Get("my-assignments")
  myAssignments(@CurrentUser() me: AuthUser) {
    return this.scope.assignmentsFor(me.schoolId, me.userId);
  }

  /**
   * Every register this account holds for one day, with how far each has got.
   *
   * The officer's own screen. It answers the question they actually have —
   * "what have I still not done today?" — which four separate class screens
   * cannot, and which is how a register quietly goes unmarked.
   */
  @Roles(UserRole.ATTENDANCE_OFFICER, UserRole.ADMINISTRATOR)
  @RequirePermission("attendance.view")
  @Get("my-day")
  myDay(@CurrentUser() me: AuthUser, @Query("date") date: string) {
    if (!date) throw new BadRequestException("date is required");
    return this.scope.myDay(me.schoolId, me.userId, date);
  }

  /**
   * Everything the attendance dashboard draws, in one request.
   *
   * Scoped roles get their own classes and nobody else's — the same grant list
   * the marking screens use, so an officer's dashboard and their register can
   * never disagree about what they are responsible for.
   */
  @RequirePermission("attendance.view")
  @Get("overview")
  async overview(
    @CurrentUser() me: AuthUser,
    @Query("date") date: string,
    @Query("days") days?: string,
    @Query("divisionId") divisionId?: string,
  ) {
    if (!date) throw new BadRequestException("date is required");
    const [mine, division] = await Promise.all([
      this.scope.visibleClassIds(me.schoolId, me.userId, me.role),
      this.divisions.divisionClassIds(me.schoolId, divisionId),
    ]);
    const visible = this.divisions.bothScopes(mine, division);
    return this.attendance.overview(me.schoolId, date, {
      days: days ? Number(days) : undefined,
      // Null means unrestricted; an empty list means assigned to nothing, and
      // that has to stay empty rather than falling through to the whole school.
      classIds: visible ?? undefined,
    });
  }

  @RequirePermission("attendance.view")
  @Get("dashboard")
  async dashboard(
    @CurrentUser() me: AuthUser,
    @Query("date") date: string,
    @Query("classId") classId?: string,
    @Query("sectionId") sectionId?: string,
    @Query("shiftId") shiftId?: string,
  ) {
    if (!date) throw new BadRequestException("date is required");
    // A scoped role asking for the whole school's day would be handed every
    // class in it, so the class must be named and then checked.
    if (me.role === "TEACHER" || this.scope.isScoped(me.role)) {
      if (!classId) {
        throw new BadRequestException(
          "Provide a classId — this account is limited to its assigned classes",
        );
      }
      await this.assertClassAccess(me, classId, sectionId ?? null, shiftId ?? null);
    }
    return this.attendance.dashboard(
      me.schoolId,
      date,
      classId,
      sectionId,
      shiftId,
    );
  }
}
