import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import {
  assignExamGroupSchema,
  blockStudentSchema,
  createExamGroupSchema,
  createExamSchema,
  examCreationBulkSchema,
  examSubmissionReminderSchema,
  publicResultLookupSchema,
  publicStudentVerifySchema,
  studentPortalPublishSchema,
  teacherLockSchema,
  updateExamStatusSchema,
  upsertExamMarksSchema,
  UserRole,
} from "@ekulmis/shared";
import { ExaminationsService } from "./examinations.service";
import { ScopeService } from "../scope/scope.service";
import { Roles } from "../auth/roles.decorator";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { Throttle } from "@nestjs/throttler";
import { Public } from "../auth/public.decorator";
import { CurrentTenant } from "../tenant/current-tenant.decorator";
import type { TenantContext } from "@ekulmis/shared";
import { contentDispositionHeader } from "../common/content-disposition.util";
import { RequirePermission } from "../auth/require-permission.decorator";
import { z } from "zod";

const addExamSubjectsSchema = z.object({
  subjectIds: z.array(z.string().min(1).max(64)).min(1).max(40),
});

@Controller("examinations")
export class ExaminationsController {
  constructor(
    private readonly exams: ExaminationsService,
    private readonly scope: ScopeService,
  ) {}

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("dashboard")
  dashboard(@CurrentUser() me: AuthUser) {
    return this.exams.dashboard(me.schoolId);
  }

  /** School-wide performance behind the Reports Center. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("examinations.view")
  @Get("reports/overview")
  async reportsOverview(
    @CurrentUser() me: AuthUser,
    @Query("academicYearId") academicYearId?: string,
    @Query("divisionId") divisionId?: string,
  ) {
    return this.exams.reportsOverview(
      me.schoolId,
      academicYearId,
      await this.scope.divisionClassIds(me.schoolId, divisionId),
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get("groups")
  listGroups(
    @CurrentUser() me: AuthUser,
    @Query("academicYearId") academicYearId?: string,
  ) {
    return this.exams.listGroups(me.schoolId, academicYearId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.create")
  @Post("groups")
  createGroup(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = createExamGroupSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.createGroup(me.schoolId, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.approve")
  @Patch("groups/:groupId/publish")
  publishGroup(
    @CurrentUser() me: AuthUser,
    @Param("groupId") groupId: string,
  ) {
    return this.exams.publishExamGroup(me.schoolId, groupId, me);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.approve")
  @Patch("groups/:groupId/unpublish")
  unpublishGroup(
    @CurrentUser() me: AuthUser,
    @Param("groupId") groupId: string,
  ) {
    return this.exams.unpublishExamGroup(me.schoolId, groupId, me);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("monitoring")
  monitoring(
    @CurrentUser() me: AuthUser,
    @Query("examId") examId?: string,
  ) {
    return this.exams.monitoring(me.schoolId, examId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("monitoring/classes")
  monitoringClasses(
    @CurrentUser() me: AuthUser,
    @Query("academicYearId") academicYearId?: string,
    @Query("examId") examId?: string,
  ) {
    return this.exams.monitoringClassesOverview(
      me.schoolId,
      academicYearId,
      examId,
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("monitoring/classes/:classId")
  monitoringClassDetail(
    @CurrentUser() me: AuthUser,
    @Param("classId") classId: string,
    @Query("academicYearId") academicYearId?: string,
    @Query("examId") examId?: string,
    @Query("sectionId") sectionId?: string,
  ) {
    return this.exams.monitoringClassDetail(me.schoolId, classId, {
      academicYearId,
      examId,
      sectionId,
    });
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.update")
  @Post("monitoring/remind")
  sendReminder(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = examSubmissionReminderSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.sendSubmissionReminder(
      me.schoolId,
      parsed.data.examId,
      parsed.data.subjectId,
      { sms: parsed.data.sms, email: parsed.data.email },
      me,
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.print")
  @Get("results/matrix/export/pdf")
  @Header("Content-Type", "application/pdf")
  async exportResultsPdf(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("examId") examId: string,
    @Query("sectionId") sectionId: string | undefined,
    @Query("search") search: string | undefined,
    @Query("sortBy") sortBy: string | undefined,
    @Query("sortDir") sortDir: "asc" | "desc" | undefined,
    @Query("top") top: string | undefined,
    @Query("position") position: string | undefined,
    @Query("orientation") orientation: string | undefined,
    @Res() res: Response,
  ) {
    if (!classId || !examId) {
      throw new BadRequestException("classId and examId are required");
    }
    const { buffer, filename } = await this.exams.exportClassResultsPdf(
      me.schoolId,
      { classId, examId, sectionId, search, sortBy, sortDir, ...sheetQuery(top, position, orientation) },
      me.username,
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.export")
  @Get("results/matrix/export/xlsx")
  @Header(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  )
  async exportResultsExcel(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("examId") examId: string,
    @Query("sectionId") sectionId: string | undefined,
    @Query("search") search: string | undefined,
    @Query("sortBy") sortBy: string | undefined,
    @Query("sortDir") sortDir: "asc" | "desc" | undefined,
    @Res() res: Response,
  ) {
    if (!classId || !examId) {
      throw new BadRequestException("classId and examId are required");
    }
    const { buffer, filename } = await this.exams.exportClassResultsExcel(
      me.schoolId,
      { classId, examId, sectionId, search, sortBy, sortDir },
      me.username,
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.export")
  @Get("groups/:groupId/export/xlsx")
  @Header(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  )
  async exportGroupResultsExcel(
    @CurrentUser() me: AuthUser,
    @Param("groupId") groupId: string,
    @Query("classId") classId: string | undefined,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.exams.exportGroupResultsExcel(
      me.schoolId,
      groupId,
      classId,
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.print")
  @Get("groups/:groupId/export/pdf")
  @Header("Content-Type", "application/pdf")
  async exportGroupResultsPdf(
    @CurrentUser() me: AuthUser,
    @Param("groupId") groupId: string,
    @Query("classId") classId: string,
    @Res() res: Response,
  ) {
    if (!classId) {
      throw new BadRequestException("classId is required");
    }
    const { buffer, filename } = await this.exams.exportGroupResultsPdf(
      me.schoolId,
      groupId,
      classId,
      me.username,
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("results/classes")
  resultsClasses(
    @CurrentUser() me: AuthUser,
    @Query("academicYearId") academicYearId?: string,
  ) {
    return this.exams.resultsClassesOverview(me.schoolId, academicYearId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("results/matrix")
  classResultsMatrix(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("examId") examId: string,
    @Query("sectionId") sectionId?: string,
    @Query("search") search?: string,
    @Query("sortBy") sortBy?: string,
    @Query("sortDir") sortDir?: "asc" | "desc",
  ) {
    if (!classId || !examId) {
      throw new BadRequestException("classId and examId are required");
    }
    return this.exams.classResultsMatrix(me.schoolId, {
      followSection: true,
      classId,
      examId,
      sectionId,
      search,
      sortBy,
      sortDir,
    });
  }

  /** The "All Terms (Combined)" view of a report's term selector. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("results/matrix/combined")
  classResultsMatrixCombined(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("examGroupId") examGroupId?: string,
    @Query("sectionId") sectionId?: string,
    @Query("search") search?: string,
    @Query("sortBy") sortBy?: string,
    @Query("sortDir") sortDir?: "asc" | "desc",
  ) {
    if (!classId) {
      throw new BadRequestException("classId is required");
    }
    return this.exams.classResultsMatrixCombined(me.schoolId, {
      classId,
      examGroupId,
      sectionId,
      search,
      sortBy,
      sortDir,
    });
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.print")
  @Get("results/matrix/combined/export/pdf")
  @Header("Content-Type", "application/pdf")
  async exportResultsCombinedPdf(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("examGroupId") examGroupId: string | undefined,
    @Query("sectionId") sectionId: string | undefined,
    @Query("sortBy") sortBy: string | undefined,
    @Query("sortDir") sortDir: "asc" | "desc" | undefined,
    @Query("top") top: string | undefined,
    @Query("position") position: string | undefined,
    @Query("orientation") orientation: string | undefined,
    @Res() res: Response,
  ) {
    if (!classId) {
      throw new BadRequestException("classId is required");
    }
    const { buffer, filename } = await this.exams.exportClassResultsCombinedPdf(
      me.schoolId,
      { classId, examGroupId, sectionId, sortBy, sortDir, ...sheetQuery(top, position, orientation) },
      me.username,
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.export")
  @Get("results/matrix/combined/export/xlsx")
  @Header(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  )
  async exportResultsCombinedExcel(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string,
    @Query("examGroupId") examGroupId: string | undefined,
    @Query("sectionId") sectionId: string | undefined,
    @Res() res: Response,
  ) {
    if (!classId) {
      throw new BadRequestException("classId is required");
    }
    const { buffer, filename } = await this.exams.exportClassResultsCombinedExcel(
      me.schoolId,
      { classId, examGroupId, sectionId },
      me.username,
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("blocked")
  listBlocked(@CurrentUser() me: AuthUser) {
    return this.exams.listBlocked(me.schoolId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.create")
  @Post("blocked")
  blockStudent(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = blockStudentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.blockStudent(me.schoolId, parsed.data, me.userId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.delete")
  @Delete("blocked/:id")
  unblockStudent(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.exams.unblockStudent(me.schoolId, id);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.update")
  @Post("marks")
  upsertMarks(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = upsertExamMarksSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.upsertMarks(me.schoolId, parsed.data, me.userId, me.role);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get("results/:studentId")
  studentResults(
    @CurrentUser() me: AuthUser,
    @Param("studentId") studentId: string,
    @Query("academicYearId") academicYearId?: string,
  ) {
    return this.exams.studentResults(me.schoolId, studentId, academicYearId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get("results/:studentId/transcript/pdf")
  @Header("Content-Type", "application/pdf")
  async transcriptPdf(
    @CurrentUser() me: AuthUser,
    @Param("studentId") studentId: string,
    @Query("academicYearId") academicYearId: string | undefined,
    @Res() res: Response,
  ) {
    const buf = await this.exams.transcriptPdf(
      me.schoolId,
      studentId,
      academicYearId,
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="transcript.pdf"',
    );
    res.send(buf);
  }

  /**
   * Unauthenticated by design (schools opt in via the publicResultPortal
   * setting), and looked up by a student code that runs STD0001, STD0002, …
   * Throttled so a parent checking a result is unaffected while a script
   * walking the whole code range is stopped well short of the roll.
   */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post("public-results")
  publicResults(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    const parsed = publicResultLookupSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.publicResultByCode(
      tenant.schoolId,
      parsed.data.code,
      parsed.data.academicYear,
    );
  }

  /** Is this ID one of the school's, and whose? Same limit as the results lookup. */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post("public-verify")
  publicVerify(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    const parsed = publicStudentVerifySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.publicVerifyStudent(tenant.schoolId, parsed.data.code);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get()
  async listExams(
    @CurrentUser() me: AuthUser,
    @Query("academicYearId") academicYearId?: string,
    @Query("classId") classId?: string,
  ) {
    if (me.role === "TEACHER") {
      const teacher = await this.exams.resolveTeacherForUser(
        me.schoolId,
        me.userId,
      );
      const classIds = [
        ...new Set(teacher.assignments.map((a) => a.classId)),
      ];
      if (classId && !classIds.includes(classId)) {
        return [];
      }
      const exams = await this.exams.listExams(me.schoolId, {
        academicYearId,
        classId,
        classIds: classId ? undefined : classIds,
      });
      return exams.filter((exam) =>
        teacher.assignments.some(
          (a) =>
            a.classId === exam.classId &&
            (a.sectionId === null ||
              exam.sectionId === null ||
              a.sectionId === exam.sectionId),
        ),
      );
    }
    return this.exams.listExams(me.schoolId, { academicYearId, classId });
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Post("preview")
  previewBulk(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = examCreationBulkSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.previewBulkCreation(me.schoolId, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.create")
  @Post("bulk")
  createBulk(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = examCreationBulkSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.createExamsBulk(
      me.schoolId,
      parsed.data,
      me.userId,
      me.role,
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.create")
  @Post()
  createExam(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = createExamSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.createExam(
      me.schoolId,
      parsed.data,
      me.userId,
      me.role,
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get(":id")
  getExam(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.exams.getExam(me.schoolId, id);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get(":id/marks")
  getMarks(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.exams.getMarks(me.schoolId, id);
  }

  /** Students in the exam class/section for mark entry (no View Students permission). */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get(":id/roster")
  examRoster(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.exams.examRoster(me.schoolId, id, me.userId, me.role);
  }

  /** A printable exam sheet (PDF) for one exam: students × chosen subjects. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.view")
  @Get(":id/sheet")
  async examSheetPdf(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("subjects") subjects: string | string[] | undefined,
    @Query("total") total: string | undefined,
    @Query("orientation") orientation: string | undefined,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.exams.examSheetPdf(me.schoolId, id, {
      // One `subjects` per subject, so a name holding a comma survives.
      subjectIds: (Array.isArray(subjects) ? subjects : subjects ? [subjects] : []).filter(Boolean),
      withTotal: total !== "0",
      portrait:
        orientation === "portrait" ? true : orientation === "landscape" ? false : undefined,
      userId: me.userId,
      role: me.role,
      preparedBy: me.username,
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  /** Download an .xlsx mark-entry template for one exam + subject. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.update", "examinations.export")
  @Get(":id/marks/template")
  @Header(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  )
  async marksTemplate(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("subjectId") subjectId: string,
    @Res() res: Response,
  ) {
    if (!subjectId) throw new BadRequestException("subjectId is required");
    const { buffer, filename } = await this.exams.marksTemplate(
      me.schoolId,
      id,
      subjectId,
      me.userId,
      me.role,
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }

  /** Import a completed .xlsx marks template (base64 in body, like student import). */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.update", "examinations.import")
  @Post(":id/marks/import")
  async importMarks(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const b = body as { subjectId?: string; file?: string };
    if (!b?.subjectId || !b.file) {
      throw new BadRequestException("subjectId and file (base64) are required");
    }
    const buf = Buffer.from(b.file, "base64");
    return this.exams.importMarks(
      me.schoolId,
      id,
      b.subjectId,
      buf,
      me.userId,
      me.role,
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER, UserRole.TEACHER)
  @RequirePermission("examinations.update")
  @Post(":id/subjects/:subjectId/submit")
  submitSubject(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Param("subjectId") subjectId: string,
  ) {
    return this.exams.submitSubject(
      me.schoolId,
      id,
      subjectId,
      me.userId,
      me.role,
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.update")
  @Patch(":id/teacher-lock")
  teacherLock(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = teacherLockSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.setTeacherLock(me.schoolId, id, parsed.data.locked, me);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.update")
  @Patch(":id/student-portal")
  studentPortal(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = studentPortalPublishSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.setStudentPortalPublish(
      me.schoolId,
      id,
      parsed.data.published,
      me,
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.update")
  @Patch(":id/group")
  assignGroup(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = assignExamGroupSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.assignExamGroup(me.schoolId, id, parsed.data.examGroupId, me);
  }

  /** The exam's subjects and how many marks each holds (for the edit dialog). */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get(":id/subjects")
  subjectSummary(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.exams.examSubjectSummary(me.schoolId, id);
  }

  /** Take a subject off an exam, with any marks entered for it. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.update")
  @Delete(":id/subjects/:subjectId")
  removeSubject(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Param("subjectId") subjectId: string,
  ) {
    return this.exams.removeExamSubject(me.schoolId, id, subjectId, me);
  }

  /** Add subjects left off an exam, without recreating it. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.update")
  @Post(":id/subjects")
  addSubjects(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = addExamSubjectsSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.addExamSubjects(me.schoolId, id, parsed.data.subjectIds, me);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.update")
  @Patch(":id/status")
  updateStatus(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = updateExamStatusSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.exams.updateExamStatus(me.schoolId, id, parsed.data.status);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.delete")
  @Delete(":id")
  deleteExam(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Query("force") force?: string,
  ) {
    return this.exams.deleteExam(me.schoolId, id, force === "true", me);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.approve")
  @Post(":id/publish")
  publishExam(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.exams.updateExamStatus(me.schoolId, id, "PUBLISHED");
  }
}

/** The results-sheet choices as query strings: ?top=10&position=0&orientation=portrait */
function sheetQuery(top?: string, position?: string, orientation?: string) {
  const n = Number(top);
  return {
    top: Number.isInteger(n) && n > 0 && n <= 1000 ? n : undefined,
    showPosition: position !== "0",
    orientation:
      orientation === "portrait" || orientation === "landscape"
        ? (orientation as "portrait" | "landscape")
        : undefined,
  };
}
