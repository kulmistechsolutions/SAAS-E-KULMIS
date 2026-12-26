import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { UserRole } from "@ekulmis/shared";
import { ReportsService } from "./reports.service";
import { FeeReportsService } from "./fee-reports.service";
import { StudentReportsService } from "./student-reports.service";
import { TeacherReportsService } from "./teacher-reports.service";
import { ExamReportsService } from "./exam-reports.service";
import { PromotionReportsService } from "./promotion-reports.service";
import { SalaryReportsService } from "./salary-reports.service";
import { ExpenseReportsService } from "./expense-reports.service";
import { FinancialReportsService } from "./financial-reports.service";
import { QuizReportsService } from "./quiz-reports.service";
import { AttendanceReportsService } from "./attendance-reports.service";
import { ScopeService } from "../scope/scope.service";
import { SchoolPeriodService } from "./school-period.service";
import { Roles } from "../auth/roles.decorator";
import { STAFF_ROLES } from "../auth/role-groups";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";

@Controller("reports")
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly feeReports: FeeReportsService,
    private readonly studentReports: StudentReportsService,
    private readonly teacherReports: TeacherReportsService,
    private readonly examReports: ExamReportsService,
    private readonly promotionReports: PromotionReportsService,
    private readonly salaryReports: SalaryReportsService,
    private readonly expenseReports: ExpenseReportsService,
    private readonly financialReports: FinancialReportsService,
    private readonly quizReports: QuizReportsService,
    private readonly attendanceReports: AttendanceReportsService,
    private readonly period: SchoolPeriodService,
    private readonly scope: ScopeService,
  ) {}

  /**
   * The months this school has been running.
   *
   * Every report filter is bounded by this, so nobody can produce a
   * statement for a month the school did not exist for. Any signed-in
   * member of staff who can open a report can read it.
   */
  @Roles(...STAFF_ROLES)
  @Get("period")
  reportPeriod(@CurrentUser() me: AuthUser) {
    return this.period.get(me.schoolId);
  }

  /** Promotion and graduation reports, computed from the database. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("promotions.view")
  @Get("promotion-reports/:slug")
  promotionReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
    @Query("search") search?: string,
  ) {
    return this.promotionReports.build(me.schoolId, slug, { className, divisionId, section, search });
  }

  /** Staff salary reports, computed from the database. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER)
  @RequirePermission("salaries.view")
  @Get("salary-reports/:slug")
  salaryReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("month") month?: string,
    @Query("shift") shift?: string,
    @Query("status") status?: string,
  ) {
    return this.salaryReports.build(me.schoolId, slug, { month, shift, status });
  }

  /** Operational expense reports, computed from the database. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER)
  @RequirePermission("expenses.view")
  @Get("expense-reports/:slug")
  expenseReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
    @Query("month") month?: string,
    @Query("category") category?: string,
  ) {
    return this.expenseReports.build(me.schoolId, slug, {
      dateFrom,
      dateTo,
      month,
      category,
    });
  }

  /** Income vs. expenses vs. salaries, computed from the database. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER)
  @RequirePermission("finance.view")
  @Get("financial-reports/:slug")
  financialReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("month") month?: string,
  ) {
    return this.financialReports.build(me.schoolId, slug, { month });
  }

  /** Quiz performance and activity reports, computed from the database. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER)
  @RequirePermission("quiz.view")
  @Get("quiz-reports/:slug")
  quizReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
  ) {
    return this.quizReports.build(me.schoolId, slug, { className, divisionId, section });
  }

  /** Exams for the report picker, so it stops depending on a browser store. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("examinations.view")
  @Get("exam-list")
  examList(
    @CurrentUser() me: AuthUser,
    @Query("academicYearId") yearId: string,
    @Query("divisionId") divisionId?: string,
  ) {
    if (!yearId) return [];
    return this.examReports.listExams(me.schoolId, yearId, divisionId);
  }

  /** Examination reports: results, rankings, distribution, submission status. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("examinations.view")
  @Get("exam-reports/:slug")
  examReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("examId") examId?: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
    @Query("subject") subject?: string,
    @Query("term") term?: string,
    @Query("search") search?: string,
  ) {
    return this.examReports.build(me.schoolId, slug, {
      examId,
      className,
      divisionId,
      section,
      subject,
      term,
      search,
    });
  }

  /** Teacher list, salary and assignment reports, from the database. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("teachers.view")
  @Get("teacher-reports/:slug")
  teacherReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("shift") shift?: string,
    @Query("status") status?: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
    @Query("subject") subject?: string,
    @Query("search") search?: string,
  ) {
    return this.teacherReports.build(me.schoolId, slug, {
      shift,
      status,
      className,
      divisionId,
      section,
      subject,
      search,
    });
  }

  /** Student and parent reports, computed from the database. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.RECEPTION_OFFICER, UserRole.LIBRARIAN)
  @RequirePermission("students.view")
  @Get("student-reports/:slug")
  studentReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
    @Query("gender") gender?: string,
    @Query("status") status?: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
    @Query("search") search?: string,
    @Query("village") village?: string,
    @Query("district") district?: string,
  ) {
    return this.studentReports.build(me.schoolId, slug, {
      className,
      divisionId,
      section,
      gender,
      status,
      dateFrom,
      dateTo,
      search,
      village,
      district,
    });
  }

  /**
   * Fee reports, computed from the database rather than from whatever the fee
   * pages happened to leave in the browser's store.
   */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER)
  @RequirePermission("fees.view")
  @Get("fees/:slug")
  fees(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
    @Query("month") month?: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
    @Query("search") search?: string,
  ) {
    return this.feeReports.build(me.schoolId, slug, {
      className,
      divisionId,
      section,
      month,
      dateFrom,
      dateTo,
      search,
    });
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.RECEPTION_OFFICER, UserRole.LIBRARIAN)
  @RequirePermission("students.view")
  @Get("students")
  students(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId?: string,
  ) {
    return this.reports.studentListReport(me.schoolId, classId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.RECEPTION_OFFICER, UserRole.LIBRARIAN)
  @RequirePermission("students.export", "students.print")
  @Get("students/export/pdf")
  @Header("Content-Type", "application/pdf")
  async studentsPdf(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string | undefined,
    @Res() res: Response,
  ) {
    const buf = await this.reports.exportStudentsPdf(me.schoolId, classId);
    res.setHeader("Content-Disposition", 'attachment; filename="students.pdf"');
    res.send(buf);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.RECEPTION_OFFICER, UserRole.LIBRARIAN)
  @RequirePermission("students.export")
  @Get("students/export/excel")
  async studentsExcel(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId: string | undefined,
    @Res() res: Response,
  ) {
    const buf = await this.reports.exportStudentsExcel(me.schoolId, classId);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", 'attachment; filename="students.xlsx"');
    res.send(buf);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ATTENDANCE_OFFICER)
  @RequirePermission("attendance.view")
  @Get("attendance")
  attendance(
    @CurrentUser() me: AuthUser,
    @Query("date") date: string,
    @Query("classId") classId?: string,
  ) {
    return this.reports.attendanceReport(me.schoolId, date, classId);
  }

  /**
   * Student attendance report category (daily/monthly/class/section/history),
   * computed from the database rather than fetched one day at a time from the
   * browser's attendance store — see AttendanceReportsService for why.
   */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ATTENDANCE_OFFICER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("attendance.view")
  @Get("attendance-reports/:slug")
  async attendanceReportsBySlug(
    @CurrentUser() me: AuthUser,
    @Param("slug") slug: string,
    @Query("academicYear") academicYear?: string,
    @Query("date") date?: string,
    @Query("month") month?: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
    @Query("status") status?: string,
    @Query("shift") shift?: string,
    @Query("shiftId") shiftId?: string,
    @Query("search") search?: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
  ) {
    return this.attendanceReports.build(me.schoolId, slug, {
      academicYear,
      date,
      month,
      className,
      divisionId,
      section,
      status,
      shift,
      shiftId,
      search,
      dateFrom,
      dateTo,
      scopeWhere: this.scope.studentWhere(await this.attendanceScope(me)),
    });
  }

  /**
   * An officer reads the registers of the classes they were given and a
   * teacher those of the classes they teach, as on every other screen; the
   * reports used to answer with the whole school.
   */
  private attendanceScope(me: AuthUser) {
    return this.scope.attendanceScope(me);
  }

  /** Every student with their attendance totals over a period. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ATTENDANCE_OFFICER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("attendance.view")
  @Get("attendance-students")
  async attendanceStudents(
    @CurrentUser() me: AuthUser,
    @Query("academicYear") academicYear?: string,
    @Query("className") className?: string,
    @Query("divisionId") divisionId?: string,
    @Query("section") section?: string,
    @Query("shiftId") shiftId?: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
  ) {
    return this.attendanceReports.studentList(me.schoolId, {
      academicYear,
      className,
      divisionId,
      section,
      shiftId,
      dateFrom,
      dateTo,
      scopeWhere: this.scope.studentWhere(await this.attendanceScope(me)),
    });
  }

  /** The day-by-day history of several students, to print a class at once. */
  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER, UserRole.ATTENDANCE_OFFICER, UserRole.ACADEMIC_MANAGER)
  @RequirePermission("attendance.view")
  @Get("attendance-students/sheets")
  async attendanceSheets(
    @CurrentUser() me: AuthUser,
    @Query("studentIds") studentIds?: string,
    @Query("shiftId") shiftId?: string,
    @Query("status") status?: string,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
  ) {
    const ids = (studentIds ?? "").split(",").filter(Boolean);
    return this.attendanceReports.sheets(
      me.schoolId,
      ids,
      { shiftId, status, dateFrom, dateTo },
      this.scope.attendeeWhere(await this.attendanceScope(me)),
    );
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("exam-results/:studentId")
  examResults(
    @CurrentUser() me: AuthUser,
    @Param("studentId") studentId: string,
  ) {
    return this.reports.examResultsReport(me.schoolId, studentId);
  }
}
