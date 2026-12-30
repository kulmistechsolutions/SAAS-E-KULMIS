import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { StudentPortalLoginInput } from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { ExaminationsService } from "../examinations/examinations.service";
import { FeesService } from "../finance/fees.service";
import { TimetableViewService } from "../timetable/timetable-view.service";
import { QuizService } from "../quiz/quiz.service";
import { NotificationsService } from "../notifications/notifications.service";
import { StudentsService } from "../students/students.service";
import { hashPassword, verifyPassword } from "../auth/password.util";
import { keepChosenPassword } from "../auth/chosen-password";
import { PasswordPolicyService } from "../settings/password-policy.service";
import { LoginAttemptsService } from "../auth/login-attempts.service";
import type { JwtPayload } from "../auth/auth.types";
import { whereStudentCode } from "../students/student-code";

/**
 * Student-facing portal: class, exam results, attendance, and fees — a real
 * password sign-in (unlike the library portal's ID-only access), since this
 * surfaces more sensitive data. A school must opt in via
 * School.studentPortalEnabled before any student can log in here.
 *
 * Like the library portal, students have no `User` row, so this issues its
 * own JWT rather than going through AuthService. No refresh token — a single
 * 24h access token, matching the library portal's model.
 */
@Injectable()
export class StudentPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly exams: ExaminationsService,
    private readonly fees: FeesService,
    private readonly timetable: TimetableViewService,
    private readonly quiz: QuizService,
    private readonly students: StudentsService,
    private readonly notificationsService: NotificationsService,
    private readonly attempts: LoginAttemptsService,
    private readonly passwordPolicy: PasswordPolicyService,
  ) {}

  async login(schoolId: string, dto: StudentPortalLoginInput, ip: string | null = null) {
    const account = `${schoolId}:${dto.studentCode}`;
    this.attempts.assertAllowed(account, ip);
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { studentPortalEnabled: true },
    });
    if (!school?.studentPortalEnabled) {
      throw new UnauthorizedException(
        "The student portal is not enabled for this school.",
      );
    }

    const student = await this.prisma.forTenant(schoolId, async (tx) =>
      tx.student.findFirst({
        where: await whereStudentCode(tx, dto.studentCode),
        select: {
          id: true,
          code: true,
          fullName: true,
          status: true,
          portalPasswordHash: true,
          class: { select: { name: true } },
        },
      }),
    );
    if (
      !student ||
      student.status !== "ACTIVE" ||
      !student.portalPasswordHash ||
      !(await verifyPassword(dto.password, student.portalPasswordHash))
    ) {
      this.attempts.failed(account, ip);
      throw new UnauthorizedException("Invalid Student ID or password");
    }
    this.attempts.succeeded(account, ip);

    const payload: JwtPayload = {
      sub: student.id,
      sid: schoolId,
      role: "STUDENT",
      username: student.code,
    };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: "24h" });

    return {
      accessToken,
      student: {
        id: student.id,
        code: student.code,
        fullName: student.fullName,
        className: student.class.name,
      },
    };
  }

  /**
   * A student changes their own portal password. Guesses at the current one
   * count with the wrong sign-ins of the same student, so this is not a way
   * round that limit.
   */
  async changePassword(
    schoolId: string,
    studentId: string,
    currentPassword: string,
    newPassword: string,
    ip: string | null = null,
  ): Promise<void> {
    const student = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findFirst({
        where: { id: studentId },
        select: { code: true, status: true, portalPasswordHash: true },
      }),
    );
    if (!student || student.status !== "ACTIVE" || !student.portalPasswordHash) {
      throw new UnauthorizedException("Invalid credentials");
    }
    const account = `${schoolId}:${student.code}`;
    this.attempts.assertAllowed(account, ip);
    if (!(await verifyPassword(currentPassword, student.portalPasswordHash))) {
      this.attempts.failed(account, ip);
      throw new BadRequestException("Current password is incorrect");
    }
    await this.passwordPolicy.assertAllowed(schoolId, newPassword);
    const portalPasswordHash = await hashPassword(newPassword);
    await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.update({ where: { id: studentId }, data: { portalPasswordHash } }),
    );
    await keepChosenPassword(this.prisma, schoolId, { studentId }, newPassword);
  }

  private async requireActiveStudent(schoolId: string, studentId: string) {
    const student = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findFirst({
        where: { id: studentId },
        select: {
          id: true,
          code: true,
          fullName: true,
          gender: true,
          phone: true,
          status: true,
          monthlyFee: true,
          feeWaived: true,
          registrationDate: true,
          class: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } },
          parent: { select: { name: true, phone: true } },
        },
      }),
    );
    // The token is only 24h; a student marked inactive mid-day still gets
    // locked out immediately since every call re-checks status.
    if (!student || student.status !== "ACTIVE") {
      throw new UnauthorizedException("This account is no longer active");
    }
    return student;
  }

  async me(schoolId: string, studentId: string) {
    return this.requireActiveStudent(schoolId, studentId);
  }

  async attendance(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.studentAttendance.findMany({
        // Why a day was excused is the school's own note, not the student's.
        omit: { note: true },
        where: { studentId },
        orderBy: { date: "desc" },
        take: 90,
        include: { shift: { select: { name: true } } },
      }),
    );
  }

  async feesLedger(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    return this.fees.ledger(schoolId, studentId);
  }

  async results(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    const toggles = await this.exams.examToggles(schoolId);
    if (!toggles.studentResultPortal) {
      throw new ForbiddenException(
        "Your school has switched off exam results in the student portal.",
      );
    }
    return this.exams.studentResults(schoolId, studentId);
  }

  /** A student's own photo — never anyone else's, since studentId always
   * comes from the caller's own JWT (see StudentPortalController.photo). */
  async photo(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    return this.students.getPhoto(schoolId, studentId, "view");
  }

  async timetableForStudent(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    return this.timetable.forStudent(schoolId, studentId);
  }

  async quizzes(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    return this.quiz.listForStudent(schoolId, studentId);
  }

  async announcements(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    return this.notificationsService.listAnnouncements(schoolId, "STUDENTS");
  }

  async notifications(schoolId: string, studentId: string) {
    await this.requireActiveStudent(schoolId, studentId);
    return this.notificationsService.list(
      schoolId,
      undefined,
      undefined,
      studentId,
      "STUDENT",
    );
  }
}
