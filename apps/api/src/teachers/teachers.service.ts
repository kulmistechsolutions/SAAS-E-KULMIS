import { byName } from "../common/names";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { RegisterTeacherInput, UpdateTeacherInput } from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { hashPassword } from "../auth/password.util";
import { answerPassword, dropChosenPassword, keepChosenPassword } from "../auth/chosen-password";
import { PasswordPolicyService } from "../settings/password-policy.service";
import { normalizeName, normalizePhone } from "../common/person-identity.util";
import { SubscriptionsService } from "../subscriptions/subscriptions.service";
import { studentSitsIn } from "../students/student-class.util";

const meInclude = {
  shiftLinks: { select: { shiftId: true } },
  assignments: {
    include: {
      academicYear: { select: { id: true, name: true } },
      class: { select: { id: true, name: true } },
      section: { select: { id: true, name: true } },
      subject: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
};

function pad(n: number): string {
  return String(n).padStart(4, "0");
}

/** Flatten the shiftLinks join rows into the plain `shifts: string[]` (of
 *  AttendanceShift ids) the API has always exposed. */
function withShifts<T extends { shiftLinks: { shiftId: string }[] }>(
  teacher: T,
): Omit<T, "shiftLinks"> & { shifts: string[] } {
  const { shiftLinks, ...rest } = teacher;
  return { ...rest, shifts: shiftLinks.map((l) => l.shiftId) };
}

const DEFAULT_TEACHER_PASSWORD = "12345";

type Tx = Prisma.TransactionClient;

@Injectable()
export class TeachersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly passwordPolicy: PasswordPolicyService,
  ) {}

  /** Every shift id must be a real AttendanceShift belonging to this school —
   *  a plain string field can't be trusted otherwise, and the FK alone isn't
   *  enough since a foreign-key check runs outside RLS. */
  private async assertShiftsExist(tx: Tx, shiftIds: string[]): Promise<void> {
    if (shiftIds.length === 0) return;
    const found = await tx.attendanceShift.count({
      where: { id: { in: shiftIds } },
    });
    if (found !== new Set(shiftIds).size) {
      throw new BadRequestException("One or more shifts were not found");
    }
  }

  /** Register a teacher: auto ID from prefix + auto login User (role TEACHER). */
  async register(schoolId: string, dto: RegisterTeacherInput) {
    await this.subscriptions.assertCanAddTeacher(schoolId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      await this.assertShiftsExist(tx, dto.shifts);
      const school = await tx.school.findUnique({
        where: { id: schoolId },
        select: { teacherPrefix: true },
      });
      if (!school) throw new NotFoundException("School not found");

      // Registering a teacher had no duplicate check at all, so the same
      // person could be added over and over — each copy with its own code,
      // login and salary line. A phone number identifies a person, so it is
      // the key when one is given (compared as digits, since "+252 61…" and
      // "0613609678" are the same number). With no phone there is nothing
      // else to tell two records apart, so an identical name is refused and
      // the school can add a phone to distinguish genuine namesakes.
      const existing = await tx.teacher.findMany({
        select: { id: true, code: true, fullName: true, phone: true },
      });
      const wantedPhone = normalizePhone(dto.phone);
      const wantedName = normalizeName(dto.fullName);
      const clash = existing.find((t) =>
        wantedPhone
          ? normalizePhone(t.phone) === wantedPhone
          : !normalizePhone(t.phone) &&
            normalizeName(t.fullName) === wantedName,
      );
      if (clash) {
        throw new ConflictException(
          wantedPhone
            ? `${clash.fullName} (${clash.code}) already uses that phone number.`
            : `A teacher named ${clash.fullName} (${clash.code}) already exists. ` +
                "Add a phone number to tell them apart.",
        );
      }

      const seq = await tx.counter.upsert({
        where: { schoolId_name: { schoolId, name: "teacher" } },
        create: { schoolId, name: "teacher", value: 1 },
        update: { value: { increment: 1 } },
      });
      const code = `${school.teacherPrefix}${pad(seq.value)}`;
      const initialPassword = dto.password?.trim() || DEFAULT_TEACHER_PASSWORD;
      const user = await tx.user.create({
        data: {
          schoolId,
          username: code,
          role: "TEACHER",
          passwordHash: await hashPassword(initialPassword),
        },
      });
      const teacher = await tx.teacher.create({
        data: {
          schoolId,
          code,
          fullName: dto.fullName,
          gender: dto.gender,
          phone: dto.phone ?? null,
          email: dto.email ?? null,
          address: dto.address ?? null,
          qualification: dto.qualification ?? null,
          salary: dto.salary ?? 0,
          shiftLinks: {
            create: dto.shifts.map((shiftId) => ({ schoolId, shiftId })),
          },
          canViewStudents: false,
          userId: user.id,
        },
        include: { shiftLinks: { select: { shiftId: true } } },
      });
      return { teacher: withShifts(teacher), initialPassword };
    });
  }

  findAll(schoolId: string, shift?: string) {
    return this.prisma
      .forTenant(schoolId, (tx) =>
        tx.teacher.findMany({
          where: shift ? { shiftLinks: { some: { shiftId: shift } } } : undefined,
          include: { shiftLinks: { select: { shiftId: true } } },
          orderBy: { fullName: "asc" },
        }).then((rows) => byName(rows, (r) => r.fullName)),
      )
      .then((rows) => rows.map(withShifts));
  }

  async findOne(schoolId: string, id: string) {
    const teacher = await this.prisma.forTenant(schoolId, (tx) =>
      tx.teacher.findFirst({
        where: { id },
        include: {
          shiftLinks: { select: { shiftId: true } },
          assignments: {
            include: {
              class: { select: { name: true } },
              section: { select: { name: true } },
              subject: { select: { name: true } },
            },
          },
        },
      }),
    );
    if (!teacher) throw new NotFoundException("Teacher not found");
    return withShifts(teacher);
  }

  /** Resolve the Teacher record linked to the logged-in user account. */
  async findByUserId(schoolId: string, userId: string) {
    const teacher = await this.prisma.forTenant(schoolId, (tx) =>
      tx.teacher.findFirst({
        where: { userId },
        include: meInclude,
      }),
    );
    if (!teacher) throw new NotFoundException("Teacher profile not found");
    return withShifts(teacher);
  }

  async update(schoolId: string, id: string, dto: UpdateTeacherInput) {
    const current = await this.findOne(schoolId, id);
    return this.prisma.forTenant(schoolId, async (tx) => {
      // Editing must not create the duplicate that registration refuses —
      // moving one teacher onto another's phone number, or renaming them onto
      // a namesake who also has no phone.
      if (dto.fullName !== undefined || dto.phone !== undefined) {
        const others = await tx.teacher.findMany({
          where: { id: { not: id } },
          select: { id: true, code: true, fullName: true, phone: true },
        });
        const wantedPhone = normalizePhone(dto.phone ?? current.phone);
        const wantedName = normalizeName(dto.fullName ?? current.fullName);
        const clash = others.find((t) =>
          wantedPhone
            ? normalizePhone(t.phone) === wantedPhone
            : !normalizePhone(t.phone) &&
              normalizeName(t.fullName) === wantedName,
        );
        if (clash) {
          throw new ConflictException(
            wantedPhone
              ? `${clash.fullName} (${clash.code}) already uses that phone number.`
              : `A teacher named ${clash.fullName} (${clash.code}) already exists.`,
          );
        }
      }
      if (dto.shifts) await this.assertShiftsExist(tx, dto.shifts);
      const teacher = await tx.teacher.update({
        where: { id },
        data: {
          fullName: dto.fullName,
          gender: dto.gender,
          phone: dto.phone,
          email: dto.email,
          address: dto.address,
          qualification: dto.qualification,
          salary: dto.salary,
          // Full replacement: delete the old set, write the new one. Simpler
          // and safer than diffing, and this only ever runs from an admin
          // explicitly re-picking the whole shift list in the edit form.
          shiftLinks: dto.shifts
            ? {
                deleteMany: {},
                create: dto.shifts.map((shiftId) => ({ schoolId, shiftId })),
              }
            : undefined,
          status: dto.status,
          canViewStudents: dto.canViewStudents,
        },
        include: { shiftLinks: { select: { shiftId: true } } },
      });
      return withShifts(teacher);
    });
  }

  /**
   * Teacher self-service profile update — only contact fields.
   * Salary, shift, status, and name changes remain admin-only.
   */
  async updateSelf(
    schoolId: string,
    userId: string,
    dto: {
      phone?: string | null;
      email?: string | null;
      address?: string | null;
    },
  ) {
    const teacher = await this.findByUserId(schoolId, userId);
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.teacher.update({
        where: { id: teacher.id },
        data: {
          phone: dto.phone,
          email: dto.email,
          address: dto.address,
        },
        include: meInclude,
      }),
    );
  }

  /** Students in classes/sections assigned to this teacher. Requires canViewStudents. */
  async myStudents(schoolId: string, userId: string) {
    const teacher = await this.findByUserId(schoolId, userId);
    if (!teacher.canViewStudents) {
      throw new ForbiddenException(
        "View Students permission has not been granted for your account",
      );
    }
    const classIds = [...new Set(teacher.assignments.map((a) => a.classId))];
    if (!classIds.length) return [];

    const students = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findMany({
        where: {
          status: "ACTIVE",
          // A student may sit in a taught class either as their home class or
          // as an additional one — both belong on the teacher's roster.
          OR: [
            { classId: { in: classIds } },
            { extraClasses: { some: { classId: { in: classIds } } } },
          ],
        },
        include: {
          class: {
            select: {
              id: true,
              name: true,
              academicYear: { select: { name: true } },
            },
          },
          section: { select: { id: true, name: true } },
          parent: {
            select: { id: true, name: true, phone: true, code: true },
          },
          extraClasses: {
            select: {
              classId: true,
              sectionId: true,
              class: { select: { id: true, name: true } },
              section: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { fullName: "asc" },
      }).then((rows) => byName(rows, (r) => r.fullName)),
    );

    // Keep students whose class+section matches at least one assignment
    // (null section on assignment = all sections of that class).
    return students.filter((s) =>
      teacher.assignments.some((a) =>
        a.sectionId === null
          ? studentSitsIn(s, a.classId)
          : studentSitsIn(s, a.classId, a.sectionId),
      ),
    );
  }

  async assertOwnsAssignment(
    schoolId: string,
    userId: string,
    opts: {
      classId: string;
      sectionId?: string | null;
      subjectId?: string;
      academicYearId?: string;
    },
  ): Promise<string> {
    const teacher = await this.findByUserId(schoolId, userId);
    const match = teacher.assignments.find(
      (a) =>
        a.classId === opts.classId &&
        (opts.academicYearId
          ? a.academicYearId === opts.academicYearId
          : true) &&
        (opts.subjectId ? a.subjectId === opts.subjectId : true) &&
        (a.sectionId === null ||
          a.sectionId === (opts.sectionId ?? null) ||
          opts.sectionId == null),
    );
    if (!match) {
      throw new ForbiddenException(
        "You are not assigned to this class, section, or subject",
      );
    }
    return teacher.id;
  }

  async remove(schoolId: string, id: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const teacher = await tx.teacher.findFirst({
        where: { id },
        select: { id: true, userId: true },
      });
      if (!teacher) throw new NotFoundException("Teacher not found");

      // Salary rows deliberately have no FK to Teacher, so that money already
      // paid to someone who has since left stays in the ledger and the finance
      // reports keep telling the truth about what was spent. But a row with
      // nothing paid against it is not history — it is an unpaid obligation to
      // a person who no longer works here, and leaving it behind is how a
      // deleted duplicate went on showing up in payroll beside the real one.
      const { count: payrollRemoved } = await tx.salary.deleteMany({
        where: { teacherId: id, amountPaid: 0 },
      });

      // What is kept loses its link, not its name: `employeeName` and
      // `position` were denormalised onto the row for exactly this, so it
      // reads as a former member of staff rather than as an id pointing at
      // nobody. A dangling id is indistinguishable from a fault.
      await tx.salary.updateMany({
        where: { teacherId: id },
        data: { teacherId: null },
      });

      // Assignments cascade from the teacher; then remove the login account.
      await tx.teacher.delete({ where: { id } });
      await tx.user.delete({ where: { id: teacher.userId } });
      return { success: true, payrollRemoved };
    });
  }

  /** The login password: the issued one, or for the Super Administrator the chosen one. */
  async viewPassword(
    schoolId: string,
    id: string,
    actor?: { userId?: string; username?: string; role?: string },
  ) {
    const teacher = await this.prisma.forTenant(schoolId, (tx) =>
      tx.teacher.findFirst({
        where: { id },
        select: { code: true, userId: true, user: { select: { passwordHash: true } } },
      }),
    );
    if (!teacher) throw new NotFoundException("Teacher not found");
    const result = await answerPassword(
      this.prisma,
      schoolId,
      { userId: teacher.userId },
      teacher.user?.passwordHash,
      [DEFAULT_TEACHER_PASSWORD, teacher.code],
      actor?.role,
    );
    await this.prisma.forTenant(schoolId, (tx) =>
      tx.auditLog.create({
        data: {
          schoolId,
          userId: actor?.userId ?? null,
          username: actor?.username ?? null,
          module: "teachers",
          action: "PASSWORD_VIEWED",
          metadata: { teacherCode: teacher.code, known: result.known },
        },
      }),
    );
    return result;
  }

  /** Reset the linked login account password and revoke refresh tokens. */
  async resetPassword(schoolId: string, id: string, newPassword: string) {
    const teacher = await this.prisma.forTenant(schoolId, (tx) =>
      tx.teacher.findFirst({ where: { id }, select: { userId: true } }),
    );
    if (!teacher) throw new NotFoundException("Teacher not found");
    await this.passwordPolicy.assertAllowed(schoolId, newPassword);
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.forTenant(schoolId, (tx) =>
      tx.user.update({ where: { id: teacher.userId }, data: { passwordHash } }),
    );
    await this.prisma.refreshToken.updateMany({
      where: { userId: teacher.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const owner = { userId: teacher.userId };
    if (newPassword === DEFAULT_TEACHER_PASSWORD) await dropChosenPassword(this.prisma, schoolId, owner);
    else await keepChosenPassword(this.prisma, schoolId, owner, newPassword);
    return { success: true };
  }
}
