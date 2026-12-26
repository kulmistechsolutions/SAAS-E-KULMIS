import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Prisma, PrismaClient } from "@prisma/client";
import type {
  AddStudentClassInput,
  RegisterStudentInput,
  ReplaceStudentInput,
  UpdateStudentInput,
} from "@ekulmis/shared";
import { AuditService } from "../audit/audit.service";
import { rosterRanks, sectionRanks, spreadTies } from "./roster";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import {
  ALL_VARIANTS,
  renderVariant,
  variantKey,
  type PhotoVariant,
} from "./photo-variants";
import { FeesService } from "../finance/fees.service";
import { SubscriptionsService } from "../subscriptions/subscriptions.service";
import { hashPassword } from "../auth/password.util";
import { revealIssuedPassword } from "../auth/password-reveal.util";
import { PasswordPolicyService } from "../settings/password-policy.service";
import { NotificationsService } from "../notifications/notifications.service";
import { SmsAutoService } from "../sms/sms-auto.service";
import { normalizeName } from "../common/person-identity.util";
import {
  assertStudentPhotoMime,
  photoContentTypeFromKey,
  photoExtension,
  STUDENT_PHOTO_MAX_BYTES,
  studentPhotoKey,
} from "./student-photo.util";
import { studentInClassWhere } from "./student-class.util";

import { nextParentCode, nextStudentCode } from "./code-allocator";
import { decideParentChange } from "./parent-link";
import { studentSheets, type HistoryFilters } from "../attendance/student-history";

const DEFAULT_PARENT_PASSWORD = "12345";

/** True for "unique constraint failed" on a student/parent code. */
function isCodeCollision(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "P2002";
}

/** Run `fn`, retrying while a concurrent registration steals the code. */
async function retryOnCodeCollision<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isCodeCollision(err)) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

const studentInclude = {
  parent: {
    select: {
      id: true,
      code: true,
      name: true,
      phone: true,
      altPhone: true,
      email: true,
      address: true,
      occupation: true,
      status: true,
      createdAt: true,
    },
  },
  class: {
    select: {
      id: true,
      name: true,
      academicYearId: true,
      academicYear: { select: { name: true } },
    },
  },
  section: { select: { id: true, name: true } },
  village: { select: { id: true, name: true } },
  district: { select: { id: true, name: true } },
  extraClasses: {
    select: {
      id: true,
      classId: true,
      sectionId: true,
      class: {
        select: {
          id: true,
          name: true,
          academicYearId: true,
          academicYear: { select: { name: true } },
        },
      },
      section: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.StudentInclude;

// Re-exported for callers that already import from this service.
export { studentSitsIn } from "./student-class.util";


type StudentRow = Prisma.StudentGetPayload<{ include: typeof studentInclude }>;

/**
 * A student as the API is allowed to describe them.
 *
 * `include` returns every scalar column on the model, which meant the student
 * list and the student page were both handing out `portalPasswordHash` — the
 * scrypt hash of the child's own portal password — to every member of staff
 * who could open a class list, and into every browser cache and network log
 * along the way. A password hash has exactly one job, on the server, inside
 * the login check; nothing outside it has any use for one.
 *
 * The type omits it and `strip` removes it, so a future column added to the
 * model cannot re-open the hole by accident: adding a secret means adding it
 * to this one list.
 */
export type StudentWithPhoto = Omit<StudentRow, "portalPasswordHash"> & {
  hasPhoto: boolean;
  photoUrl: string | null;
};

function withoutSecrets(student: StudentRow): Omit<StudentRow, "portalPasswordHash"> {
  const { portalPasswordHash: _secret, ...rest } = student;
  void _secret;
  return rest;
}

/**
 * A class from an academic year that has already ended cannot take a student.
 *
 * Nuurul-Yaqiin registered three children on 31 October into Grade 1 of
 * 2025-2026 — a year that had closed — so every list, report and fee setup
 * for the current year quietly left them out. A year that has not started
 * yet is fine: enrolling ahead is how a school prepares for it.
 */
function assertClassYearOpen(cls: {
  name: string;
  academicYear: { name: string; isActive: boolean; endDate: Date | null } | null;
}): void {
  const y = cls.academicYear;
  if (y && !y.isActive && y.endDate && y.endDate.getTime() < Date.now()) {
    throw new BadRequestException(
      `${cls.name} belongs to ${y.name}, an academic year that has ended. ` +
        "Choose the class in the current academic year.",
    );
  }
}

@Injectable()
export class StudentsService {
  private readonly logger = new Logger(StudentsService.name);
  private readonly bucket: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly fees: FeesService,
    private readonly subscriptions: SubscriptionsService,
    private readonly passwordPolicy: PasswordPolicyService,
    private readonly notifications: NotificationsService,
    private readonly autoSms: SmsAutoService,
    private readonly audit: AuditService,
  ) {
    this.bucket =
      this.config.get<string>("SUPABASE_STORAGE_BUCKET") ??
      this.config.get<string>("MINIO_BUCKET") ??
      "ekulmis";
  }

  private async attachPhotoMeta(
    student: StudentRow,
  ): Promise<StudentWithPhoto> {
    const safe = withoutSecrets(student);
    const hasPhoto = !!student.photoKey;
    if (!hasPhoto || !student.photoKey) {
      return { ...safe, hasPhoto: false, photoUrl: null };
    }
    try {
      const photoUrl = await this.storage.getSignedUrl(
        this.bucket,
        student.photoKey,
        3600,
      );
      this.logger.debug(
        `Photo URL for student ${student.id}: key=${student.photoKey} url=${photoUrl.slice(0, 80)}…`,
      );
      return { ...safe, hasPhoto: true, photoUrl };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Failed to resolve photo URL for student ${student.id} (key=${student.photoKey}): ${message}`,
      );
      return { ...safe, hasPhoto: true, photoUrl: null };
    }
  }

  private async attachPhotoMetas(
    students: StudentRow[],
  ): Promise<StudentWithPhoto[]> {
    return Promise.all(students.map((s) => this.attachPhotoMeta(s)));
  }

  private async removePhotoObject(
    key: string | null | undefined,
  ): Promise<void> {
    if (!key) return;
    await this.removePhotoVariants(key);
    try {
      await this.storage.removeObject(this.bucket, key);
      this.logger.log(
        `Removed storage object bucket=${this.bucket} key=${key}`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Failed to remove storage object key=${key}: ${message}`,
      );
    }
  }

  /**
   * Register a student. Auto-creates the parent (reused by phone), auto-assigns
   * sequential Student/Parent IDs from the school prefixes, prevents duplicates,
   * and validates the class/section — all in one tenant transaction.
   */
  async register(
    schoolId: string,
    dto: RegisterStudentInput,
    /**
     * Register in the place of a student who is removed in the same step.
     *
     * One transaction for both: if the new registration fails for any reason
     * — a duplicate name, a bad class — the old student is still there,
     * untouched. Deleting first and registering after would leave a school
     * with a gap and no student if the second half failed.
     */
    replace?: {
      studentId: string;
      keepCode: boolean;
      keepSerial: boolean;
      by?: { userId: string; username?: string; role?: string };
    },
  ) {
    // A replacement does not add a student, so it is not held to the plan's
    // student limit: a full school must still be able to fill a place.
    if (!replace) await this.subscriptions.assertCanAddStudent(schoolId);
    let removedPhotoKey = null as string | null;
    // Asserted rather than annotated: it is set inside the transaction's
    // callback, which the compiler cannot see run.
    let replaced = null as {
      id: string;
      code: string;
      fullName: string;
      serialNo: number;
      keptCode: boolean;
      keptSerial: boolean;
    } | null;
    const registerOnce = () =>
      this.prisma.forTenant(schoolId, async (tx) => {
        // The student being replaced, removed first so their ID is free to be
        // given again — still inside this transaction, so a failure below
        // brings them back.
        let old: {
          id: string;
          code: string;
          fullName: string;
          classId: string;
          parentId: string;
          rosterAt: Date;
          photoKey: string | null;
          serialNo: number;
        } | null = null;
        if (replace) {
          const row = await tx.student.findFirst({
            where: { id: replace.studentId },
            select: {
              id: true,
              code: true,
              fullName: true,
              classId: true,
              parentId: true,
              rosterAt: true,
              photoKey: true,
            },
          });
          if (!row) throw new NotFoundException("The student to replace was not found");
          // Their S/N is a place in their class; it means nothing in another.
          if (replace.keepSerial && dto.classId !== row.classId) {
            throw new BadRequestException(
              "To keep the S/N, the new student must go into the same class.",
            );
          }
          const serials = await this.serialsFor(tx as unknown as PrismaClient, [row.classId]);
          old = { ...row, serialNo: serials.get(row.id) ?? 0 };

          if (replace.keepSerial) {
            // Students who joined in the same instant (an import) are ordered
            // by ID; a newcomer with a new ID would sort to the end of that
            // group. Give each of them a moment of their own first.
            const tied = await tx.student.findMany({
              where: { classId: row.classId, rosterAt: row.rosterAt },
              select: { id: true, code: true },
            });
            if (tied.length > 1) {
              const spread = spreadTies(row.rosterAt, tied);
              for (const t of tied) {
                if (t.id === row.id) continue;
                await tx.student.update({
                  where: { id: t.id },
                  data: { rosterAt: spread.get(t.id)! },
                });
              }
              old.rosterAt = spread.get(row.id)!;
            }
          }
          await tx.student.delete({ where: { id: row.id } });
        }

        const school = await tx.school.findUnique({
          where: { id: schoolId },
          select: {
            studentPrefix: true,
            parentPrefix: true,
            studentIdLength: true,
            villageRequired: true,
            districtRequired: true,
          },
        });
        if (!school) throw new NotFoundException("School not found");
        if (school.villageRequired && !dto.villageId) {
          throw new BadRequestException("Village is required.");
        }
        if (school.districtRequired && !dto.districtId) {
          throw new BadRequestException("District is required.");
        }

        const cls = await tx.class.findFirst({
          where: { id: dto.classId },
          select: {
            id: true,
            name: true,
            academicYear: { select: { name: true, isActive: true, endDate: true } },
          },
        });
        if (!cls) throw new BadRequestException("Invalid class");
        assertClassYearOpen(cls);

        const sectionId = dto.sectionId ?? null;
        if (sectionId) {
          const sec = await tx.section.findFirst({
            where: { id: sectionId, classId: dto.classId },
            select: { id: true },
          });
          if (!sec) {
            throw new BadRequestException("Invalid section for this class");
          }
        }

        let parent = await tx.parent.findFirst({
          where: { phone: dto.parentPhone },
        });
        let initialParentPassword: string | undefined;
        if (!parent) {
          const { code: parentCode } = await nextParentCode(
            tx,
            schoolId,
            school.parentPrefix,
            school.studentIdLength,
          );
          initialParentPassword = DEFAULT_PARENT_PASSWORD;
          const user = await tx.user.create({
            data: {
              schoolId,
              username: parentCode,
              role: "PARENT",
              passwordHash: await hashPassword(initialParentPassword),
            },
          });
          parent = await tx.parent.create({
            data: {
              schoolId,
              code: parentCode,
              name: dto.parentName,
              phone: dto.parentPhone,
              userId: user.id,
            },
          });
        }

        // One child, one record. The parent already identifies the family, so
        // the same name under the same parent is the same child — whatever
        // class they're being put in. The old check also required a matching
        // class and section, which let the very same student be registered
        // again into a different class and collect a second ID, a second fee
        // ledger and a second set of marks. Promotion moves a student between
        // classes by updating this row, so nothing legitimate needs a second
        // one. Names are compared ignoring case and stray spacing.
        const siblings = await tx.student.findMany({
          where: { parentId: parent.id },
          select: { id: true, code: true, fullName: true },
        });
        const wanted = normalizeName(dto.fullName);
        const dup = siblings.find((s) => normalizeName(s.fullName) === wanted);
        if (dup) {
          throw new ConflictException(
            `${dup.fullName} is already registered under this parent (${dup.code}). ` +
              "Open that student to edit them, or use a different name.",
          );
        }

        // The old ID, when the school asked for it; otherwise the next one,
        // as for any registration.
        const code =
          old && replace?.keepCode
            ? old.code
            : (
                await nextStudentCode(
                  tx,
                  schoolId,
                  school.studentPrefix,
                  school.studentIdLength,
                )
              ).code;
        const portalPasswordHash = await hashPassword(code);

        const student = await tx.student.create({
          data: {
            schoolId,
            code,
            fullName: dto.fullName,
            gender: dto.gender,
            dob: dto.dob ?? null,
            phone: dto.phone ?? null,
            notes: dto.notes ?? null,
            placeOfBirth: dto.placeOfBirth ?? null,
            motherName: dto.motherName ?? null,
            portalPasswordHash,
            parentId: parent.id,
            classId: dto.classId,
            sectionId,
            villageId: dto.villageId ?? null,
            districtId: dto.districtId ?? null,
            monthlyFee: dto.monthlyFee ?? 0,
            feeStartMode: dto.feeStartMode ?? null,
            feeAgreementAmount: dto.agreementAmount ?? null,
            feeWaived: dto.feeWaived ?? false,
            // Taking the old student's moment takes their place in the class
            // register; otherwise the default, now, puts them at the end.
            ...(old && replace?.keepSerial ? { rosterAt: old.rosterAt } : {}),
          },
          include: studentInclude,
        });

        if (old) {
          // The old family goes only if this was their last child — and only
          // now, after the new student exists, since the new one may be
          // registered under the very same parent.
          if (old.parentId !== student.parentId) {
            await this.dropParentIfChildless(tx as unknown as PrismaClient, old.parentId);
          }
          removedPhotoKey = old.photoKey;
          replaced = {
            id: old.id,
            code: old.code,
            fullName: old.fullName,
            serialNo: old.serialNo,
            keptCode: !!replace?.keepCode,
            keptSerial: !!replace?.keepSerial,
          };
        }

        return {
          student,
          parentCreated: initialParentPassword !== undefined,
          initialParentPassword,
        };
      });

    // Codes are the lowest free number, so two registrations landing at the
    // same instant can pick the same one. The unique index catches it; retry
    // and the loser simply takes the next free number.
    const result = await retryOnCodeCollision(registerOnce);

    // Storage is cleaned only once the database has committed: a photo
    // removed for a replacement that then rolled back would be lost for good.
    if (removedPhotoKey) await this.removePhotoObject(removedPhotoKey);
    if (replaced) {
      const r = replaced;
      // A student was removed from the school's records; that is said in the
      // audit log with both names, both IDs and what was carried over.
      await this.audit.record({
        schoolId,
        userId: replace?.by?.userId ?? null,
        username: replace?.by?.username ?? null,
        role: (replace?.by?.role as never) ?? null,
        module: "students",
        action: "STUDENT_REPLACED",
        metadata: {
          removedId: r.id,
          removedCode: r.code,
          removedName: r.fullName,
          removedSerialNo: r.serialNo,
          newId: result.student.id,
          newCode: result.student.code,
          newName: result.student.fullName,
          keptCode: r.keptCode,
          keptSerial: r.keptSerial,
        },
      });
    }

    const student = await this.attachPhotoMeta(result.student);
    try {
      await this.fees.initializeStudentFees(schoolId, student.id, {
        feeStartMode: dto.feeStartMode,
        agreementAmount: dto.agreementAmount,
        chargeRegistrationFee: dto.chargeRegistrationFee,
      });
    } catch (err) {
      // Registration itself stands — a family is enrolled and turning that
      // back over a fee record would be worse. But this used to be a warning
      // in a log nobody reads, which left a student carrying a monthly fee and
      // no obligation behind it: money the school never asks for and never
      // knows it is missing. Six such students were sitting in production when
      // this was found, all from one month.
      //
      // So it is said out loud, to the school, in the language of the desk.
      const detail = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `Fee initialization FAILED for ${student.code} (${schoolId}): ${detail}`,
      );
      await this.notifications
        .create(schoolId, {
          title: "Fees not set up for a new student",
          body:
            `${student.fullName} (${student.code}) was registered, but their ` +
            `fees could not be raised. Open the student and set the monthly ` +
            `fee again, or run the month's setup, so the family is billed.`,
          type: "FEE_SETUP_FAILED",
        })
        // The notice must never be the thing that fails a registration.
        .catch(() => undefined);
    }

    await this.notifications.notifyEvent(schoolId, "newStudent", {
      title: "New student registered",
      body: `${student.fullName} (${student.code}) has been registered.`,
      type: "NEW_STUDENT",
    });
    // The family's own copy of that news, if the school has asked for it.
    this.autoSms.registered(schoolId, student.id);
    this.logger.log(
      `Registered student ${student.code} (${student.id}) in school ${schoolId}`,
    );
    const [withSerial] = await this.withSerials(schoolId, [student]);
    return {
      ...result,
      student: withSerial,
      replaced,
    };
  }

  /** Delete a student and register a new one in their place, in one step. */
  async replace(
    schoolId: string,
    studentId: string,
    dto: ReplaceStudentInput,
    by?: { userId: string; username?: string; role?: string },
  ) {
    return this.register(schoolId, dto.student, {
      studentId,
      keepCode: dto.keepCode,
      keepSerial: dto.keepSerial,
      by,
    });
  }

  /** S/N for every student in these classes, by the class register. */
  private async serialsFor(
    tx: PrismaClient,
    classIds: string[],
  ): Promise<Map<string, number>> {
    if (classIds.length === 0) return new Map();
    return rosterRanks(await this.rosterRows(tx, classIds));
  }

  private rosterRows(tx: PrismaClient, classIds: string[]) {
    return tx.student.findMany({
      where: { classId: { in: classIds } },
      select: { id: true, classId: true, sectionId: true, rosterAt: true, code: true },
    });
  }

  /**
   * The S/N attached to each student.
   *
   * Ranked over the whole class, not over the rows asked for: a list filtered
   * to girls, or to one section, must still show each student's number in the
   * class register rather than their position in the filtered list.
   */
  async withSerials<T extends { id: string; classId: string }>(
    schoolId: string,
    rows: T[],
  ): Promise<
    (T & { serialNo: number | null; sectionSerialNo: number | null })[]
  > {
    const classIds = [...new Set(rows.map((r) => r.classId))];
    const register =
      classIds.length === 0
        ? []
        : await this.prisma.forTenant(schoolId, (tx) =>
            this.rosterRows(tx as unknown as PrismaClient, classIds),
          );
    const ranks = rosterRanks(register);
    // A list narrowed to one section numbers that section from 1, in the
    // same register order; the class S/N stays for the class view.
    const inSection = sectionRanks(register);
    return rows.map((r) => ({
      ...r,
      serialNo: ranks.get(r.id) ?? null,
      sectionSerialNo: inSection.get(r.id) ?? null,
    }));
  }

  async findAll(
    schoolId: string,
    filters: {
      classId?: string;
      sectionId?: string;
      status?: string;
      gender?: string;
      /** Restrict to these classes — set for roles that only hold some. */
      classIds?: string[];
      /**
       * The caller's scope as a Prisma fragment, already built. Passed whole
       * rather than as a list of classes so a grant narrowed to one section
       * survives the trip — it did not, and a clerk held to Grade 8 Section A
       * was reading all of Grade 8.
       */
      scopeWhere?: Record<string, unknown>;
    } = {},
    opts: { includePhotoUrls?: boolean } = {},
  ) {
    const rows = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findMany({
        where: {
          ...studentInClassWhere(filters.classId, filters.sectionId),
          ...(filters.classIds ? { classId: { in: filters.classIds } } : {}),
          ...(filters.scopeWhere ?? {}),
          status: filters.status as never,
          gender: filters.gender as never,
        },
        orderBy: { fullName: "asc" },
        include: studentInclude,
      }),
    );
    if (opts.includePhotoUrls === false) {
      return this.withSerials(
        schoolId,
        rows.map((s) => ({
          ...withoutSecrets(s),
          hasPhoto: !!s.photoKey,
          photoUrl: null,
        })),
      );
    }
    return this.withSerials(schoolId, await this.attachPhotoMetas(rows));
  }

  async findOne(schoolId: string, id: string) {
    const student = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findFirst({ where: { id }, include: studentInclude }),
    );
    if (!student) throw new NotFoundException("Student not found");
    const [withSerial] = await this.withSerials(schoolId, [
      await this.attachPhotoMeta(student),
    ]);
    return withSerial;
  }

  /**
   * Put an existing student into one more class. This is the supported way to
   * have a child sit in two classes — registering them a second time is still
   * refused, so their ID, fees and history stay on the one record.
   */
  async addClass(
    schoolId: string,
    studentId: string,
    dto: AddStudentClassInput,
  ) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const student = await tx.student.findFirst({
        where: { id: studentId },
        select: {
          id: true,
          classId: true,
          fullName: true,
          class: { select: { academicYearId: true } },
        },
      });
      if (!student) throw new NotFoundException("Student not found");

      if (student.classId === dto.classId) {
        throw new ConflictException(
          "That is already this student's main class.",
        );
      }

      const cls = await tx.class.findFirst({
        where: { id: dto.classId },
        select: { id: true, name: true, hasSections: true, academicYearId: true },
      });
      if (!cls) throw new NotFoundException("Class not found");
      // An extra class must sit in the same academic year as the student's
      // home class — mixing years here would silently duplicate what
      // Transfer Academic Year is for, and orphan the enrollment once the
      // school moves on to the next year.
      if (cls.academicYearId !== student.class.academicYearId) {
        throw new BadRequestException(
          "Choose a class from the student's own academic year.",
        );
      }

      if (dto.sectionId) {
        const section = await tx.section.findFirst({
          where: { id: dto.sectionId, classId: dto.classId },
          select: { id: true },
        });
        if (!section) {
          throw new BadRequestException(
            "That section does not belong to the chosen class.",
          );
        }
      }

      const existing = await tx.studentClassEnrollment.findFirst({
        where: { studentId, classId: dto.classId },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException(
          `${student.fullName} is already in ${cls.name}.`,
        );
      }

      return tx.studentClassEnrollment.create({
        data: {
          schoolId,
          studentId,
          classId: dto.classId,
          sectionId: dto.sectionId ?? null,
        },
        select: {
          id: true,
          classId: true,
          sectionId: true,
          class: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } },
        },
      });
    });
  }

  /** Take a student out of an additional class. The home class is untouched. */
  async removeClass(schoolId: string, studentId: string, enrollmentId: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const row = await tx.studentClassEnrollment.findFirst({
        where: { id: enrollmentId, studentId },
        select: { id: true },
      });
      if (!row) throw new NotFoundException("Extra class not found");
      await tx.studentClassEnrollment.delete({ where: { id: enrollmentId } });
      return { success: true };
    });
  }

  /** The smaller copies go with the photo they were made from. */
  private async removePhotoVariants(key: string): Promise<void> {
    for (const v of ALL_VARIANTS) {
      await this.storage
        .removeObject(this.bucket, variantKey(key, v))
        .catch(() => undefined);
    }
  }

  /**
   * A reduced copy of the photo, made the first time it is asked for and
   * stored, so every later request is a small file read. If anything goes
   * wrong making it, the original is served — a slow face beats no face.
   */
  private async photoVariant(
    key: string,
    variant: PhotoVariant,
  ): Promise<Buffer | null> {
    const vKey = variantKey(key, variant);
    try {
      return await this.storage.getObject(this.bucket, vKey);
    } catch {
      // Not made yet.
    }
    try {
      const original = await this.storage.getObject(this.bucket, key);
      const out = await renderVariant(original, variant);
      // Never serve a "smaller" copy that is not smaller.
      if (out.length >= original.length) return original;
      await this.storage
        .putObject(this.bucket, vKey, out, "image/jpeg")
        .catch((err) =>
          this.logger.warn(
            `Could not store ${variant} photo ${vKey}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      return out;
    } catch (err) {
      this.logger.warn(
        `Could not make ${variant} photo for ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  async getPhoto(
    schoolId: string,
    id: string,
    variant?: PhotoVariant,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const row = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findFirst({
        where: { id },
        select: { photoKey: true },
      }),
    );
    if (!row?.photoKey) {
      throw new NotFoundException("Student photo not found");
    }
    if (variant) {
      const small = await this.photoVariant(row.photoKey, variant);
      if (small) return { buffer: small, contentType: "image/jpeg" };
    }
    try {
      const buffer = await this.storage.getObject(this.bucket, row.photoKey);
      return {
        buffer,
        contentType: photoContentTypeFromKey(row.photoKey),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `Failed to read photo for student ${id} (key=${row.photoKey}): ${message}`,
      );
      throw new ServiceUnavailableException(
        "Photo storage is unavailable. Check Supabase Storage configuration (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).",
      );
    }
  }

  async uploadPhoto(
    schoolId: string,
    id: string,
    buffer: Buffer,
    mimeType: string,
  ): Promise<StudentWithPhoto> {
    const mime = assertStudentPhotoMime(mimeType);
    if (buffer.length > STUDENT_PHOTO_MAX_BYTES) {
      throw new BadRequestException("Photo must be under 2 MB.");
    }
    if (buffer.length === 0) {
      throw new BadRequestException("Photo file is empty.");
    }

    const existing = await this.findOne(schoolId, id);
    const ext = photoExtension(mime);
    const key = studentPhotoKey(schoolId, id, ext);

    try {
      if (existing.photoKey && existing.photoKey !== key) {
        await this.removePhotoObject(existing.photoKey);
      }
      // Same key, new picture: the old small copies would show the old face.
      await this.removePhotoVariants(key);
      this.logger.log(
        `Photo upload: student=${id} bucket=${this.bucket} key=${key} bytes=${buffer.length} mime=${mime}`,
      );
      await this.storage.putObject(this.bucket, key, buffer, mime);
      this.logger.log(`Photo upload stored: student=${id} key=${key}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Photo upload failed for student ${id}: ${message}`);
      throw new ServiceUnavailableException(
        "Photo storage is unavailable. Check Supabase Storage configuration (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).",
      );
    }

    const updated = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.update({
        where: { id },
        data: { photoKey: key },
        include: studentInclude,
      }),
    );
    this.logger.log(`Photo key saved in DB: student=${id} photoKey=${key}`);
    const withUrl = await this.attachPhotoMeta(updated);
    this.logger.log(
      `Photo URL generated: student=${id} hasPhoto=${withUrl.hasPhoto} url=${withUrl.photoUrl ? withUrl.photoUrl.slice(0, 120) : "null"}`,
    );
    return withUrl;
  }

  async deletePhoto(schoolId: string, id: string): Promise<StudentWithPhoto> {
    const existing = await this.findOne(schoolId, id);
    await this.removePhotoObject(existing.photoKey);

    const updated = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.update({
        where: { id },
        data: { photoKey: null },
        include: studentInclude,
      }),
    );
    this.logger.log(`Removed photo for student ${id}`);
    return this.attachPhotoMeta(updated);
  }

  /**
   * A student's attendance, optionally for one academic year.
   *
   * Every record carries the year it was taken in, so asking for a past year
   * returns that year's register rather than the last N days of whatever the
   * student is doing now — which is what a school looking back at a finished
   * year actually needs to see.
   */
  /** Any stretch of one student's attendance, day by day, with its totals. */
  async attendanceSheet(
    schoolId: string,
    studentId: string,
    filters: HistoryFilters,
    scopeWhere: Record<string, unknown> = {},
  ) {
    const [sheet] = await this.prisma.forTenant(schoolId, (tx) =>
      studentSheets(tx, { id: studentId, AND: [scopeWhere] }, filters),
    );
    if (!sheet) throw new NotFoundException("That student is not in a class you can see.");
    return sheet;
  }

  async attendanceHistory(
    schoolId: string,
    studentId: string,
    limit = 60,
    academicYearId?: string,
  ) {
    await this.findOne(schoolId, studentId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const records = await tx.studentAttendance.findMany({
        where: { studentId, ...(academicYearId ? { academicYearId } : {}) },
        orderBy: { date: "desc" },
        take: limit,
        include: { shift: { select: { name: true } } },
      });
      let present = 0;
      let absent = 0;
      let late = 0;
      let excused = 0;
      for (const r of records) {
        if (r.status === "PRESENT") present++;
        else if (r.status === "ABSENT") absent++;
        else if (r.status === "LATE") late++;
        else if (r.status === "EXCUSED") excused++;
      }
      const totalMarked = present + absent + late;
      return {
        present,
        absent,
        late,
        excused,
        totalMarked,
        percentage: Math.round((present / (totalMarked || 1)) * 1000) / 10,
        rows: records.map((r) => ({
          date: r.date.toISOString(),
          status: r.status as "PRESENT" | "ABSENT" | "LATE" | "EXCUSED",
          shiftName: r.shift?.name ?? null,
        })),
      };
    });
  }

  async update(schoolId: string, id: string, dto: UpdateStudentInput) {
    const current = await this.findOne(schoolId, id);
    const result = await this.prisma.forTenant(schoolId, async (tx) => {
      const move = await this.resolveParentChange(tx, schoolId, current, dto);

      // Renaming must not create the duplicate registration refuses: a second
      // child with the same name under the same parent. The check follows the
      // student to whichever parent they are landing under, not the one they
      // are leaving.
      const parentId = move?.parentId ?? current.parentId;
      if (dto.fullName !== undefined || move) {
        const siblings = await tx.student.findMany({
          where: { parentId, id: { not: id } },
          select: { code: true, fullName: true },
        });
        const wanted = normalizeName(dto.fullName ?? current.fullName);
        const clash = siblings.find(
          (s) => normalizeName(s.fullName) === wanted,
        );
        if (clash) {
          throw new ConflictException(
            `${clash.fullName} (${clash.code}) is already registered under this parent.`,
          );
        }
      }
      if (dto.classId) {
        const cls = await tx.class.findFirst({
          where: { id: dto.classId },
          select: {
            id: true,
            name: true,
            academicYear: { select: { name: true, isActive: true, endDate: true } },
          },
        });
        if (!cls) throw new BadRequestException("Invalid class");
        // Only a move is checked: saving a phone number on a student who is
        // still in last year's class must not be refused for it.
        if (dto.classId !== current.classId) assertClassYearOpen(cls);
      }
      if (dto.sectionId) {
        const sec = await tx.section.findFirst({
          where: { id: dto.sectionId },
          select: { id: true },
        });
        if (!sec) throw new BadRequestException("Invalid section");
      }
      const updated = await tx.student.update({
        where: { id },
        data: {
          fullName: dto.fullName,
          gender: dto.gender,
          dob: dto.dob,
          phone: dto.phone,
          notes: dto.notes,
          placeOfBirth: dto.placeOfBirth,
          motherName: dto.motherName,
          classId: dto.classId,
          // Moved into another class on their own, a student joins the end of
          // its register like any newcomer — not the middle, by the date they
          // first enrolled, which would renumber everyone after them. Whole
          // classes moved by a promotion keep their order instead.
          ...(dto.classId !== undefined && dto.classId !== current.classId
            ? { rosterAt: new Date() }
            : {}),
          sectionId: dto.sectionId,
          villageId: dto.villageId,
          districtId: dto.districtId,
          monthlyFee: dto.monthlyFee,
          feeWaived: dto.feeWaived,
          status: dto.status,
          ...(move ? { parentId: move.parentId } : {}),
        },
        include: studentInclude,
      });

      // Turning a student free must settle what they already owed, not just
      // stop billing them going forward — a charge created before the waive
      // sat UNPAID/PARTIAL forever, so a "Free" student's own record kept
      // showing money owed with nowhere left to pay it. Only the remaining
      // balance is forgiven; money already collected and receipted is untouched.
      const wasFree = current.feeWaived || current.monthlyFee === 0;
      const isFreeNow = updated.feeWaived || updated.monthlyFee === 0;
      if (!wasFree && isFreeNow) {
        const unsettled = await tx.feeCharge.findMany({
          where: { studentId: id, kind: "MONTHLY", status: { not: "PAID" } },
          select: { id: true, paidAmount: true },
        });
        for (const c of unsettled) {
          await tx.feeCharge.update({
            where: { id: c.id },
            data: { amount: c.paidAmount, status: "PAID" },
          });
        }
      }

      // Taking a student off Free has to undo what making them free did.
      //
      // Waiving settles their open months to nothing, which is right — a free
      // student should not be shown a debt. But nothing ever put that back.
      // A student freed in July and made a paying student again in September
      // kept a zero charge for the month, so the desk saw "$12.00 monthly fee,
      // $0.00 outstanding, Paid" and the school collected nothing. Six
      // families at HANUUNIYE were sitting like that, and the money was not
      // owed on paper anywhere.
      //
      // Only zero charges are touched, and only from the live month onward: a
      // zero row can only have come from a waive or from a genuinely free
      // student, and a month the school has already closed was correctly
      // billed at the rate in force then.
      if (wasFree && !isFreeNow && updated.monthlyFee > 0) {
        const { year: fy, month: fm } = await liveMonthForClass(
          tx,
          updated.classId,
        );
        await tx.feeCharge.updateMany({
          where: {
            studentId: id,
            kind: "MONTHLY",
            amount: 0,
            paidAmount: 0,
            OR: [{ year: { gt: fy } }, { year: fy, month: { gte: fm } }],
          },
          data: { amount: updated.monthlyFee, status: "UNPAID" },
        });

        // Repricing only moves rows that exist. Month setup skips a waived
        // student entirely — it does not leave a zero row behind — so a
        // student who was free when the month was set up and is made a paying
        // student afterwards has nothing to reprice, and stayed at "$16.00
        // monthly fee, $0.00 outstanding" with the school collecting nothing.
        // Three students at HANUUNIYE were sitting like that.
        await ensureLiveMonthCharge(tx, schoolId, {
          id,
          classId: updated.classId,
          monthlyFee: updated.monthlyFee,
          feeBillingStartYear: updated.feeBillingStartYear,
          feeBillingStartMonth: updated.feeBillingStartMonth,
        });
      }

      // Changing the monthly fee must reprice what is still owed, not only
      // what gets billed next. A student set up at $10 whose fee is raised to
      // $15 kept a $10 charge sitting there, so the school collected the old
      // rate for the month it had just changed and the difference was simply
      // lost. Only months not yet settled move: a paid month is history, and
      // a part-payment keeps what was already collected against it.
      const feeChanged =
        dto.monthlyFee !== undefined &&
        dto.monthlyFee !== current.monthlyFee &&
        !isFreeNow;
      if (feeChanged) {
        const newFee = updated.monthlyFee;
        // The boundary is the school's own current billing month, not the
        // calendar's. Schools set the next month up around the 25th, so on any
        // given day a school is usually still collecting the month before —
        // KTS was live on August with the calendar reading September, and
        // raising a fee to $95 left their live August charge at $60 because
        // the calendar had already moved past it.
        const { year: y, month: m } = await liveMonthForClass(
          tx,
          updated.classId,
        );
        const open = await tx.feeCharge.findMany({
          where: {
            studentId: id,
            kind: "MONTHLY",
            status: { in: ["UNPAID", "PARTIAL"] },
            // Only rows still carrying the old rate — a month priced by hand
            // (a one-off discount) was set deliberately and is left alone.
            amount: current.monthlyFee,
            // And only the live month onward. A month the school has already
            // moved past was billed at the rate in force then; repricing it
            // now would invent a debt for a month correctly charged less.
            OR: [{ year: { gt: y } }, { year: y, month: { gte: m } }],
          },
          select: { id: true, paidAmount: true },
        });
        // A student with no row for the live month at all — enrolled after
        // the month was set up, or set up while their fee was still zero —
        // gains one, at the fee just entered.
        if (newFee > 0) {
          await ensureLiveMonthCharge(tx, schoolId, {
            id,
            classId: updated.classId,
            monthlyFee: newFee,
            feeBillingStartYear: updated.feeBillingStartYear,
            feeBillingStartMonth: updated.feeBillingStartMonth,
          });
        }

        for (const c of open) {
          // Raising the fee past what a family already paid reopens the month;
          // lowering it below that settles it rather than owing them money back.
          await tx.feeCharge.update({
            where: { id: c.id },
            data: {
              amount: newFee,
              status:
                c.paidAmount >= newFee
                  ? "PAID"
                  : c.paidAmount > 0
                    ? "PARTIAL"
                    : "UNPAID",
            },
          });
        }
      }

      // Moving a student into a class whose month is already set up must bill
      // them for it. Month setup charges whoever is in the class at the moment
      // it runs; a student who arrives afterwards was silently never charged,
      // and the desk found the month simply missing when the family came to
      // pay. HUDEYFA's Aisha was moved in four days after September was set
      // up and ended the month with no tuition charge at all.
      const movedClass =
        dto.classId !== undefined && dto.classId !== current.classId;
      if (movedClass && !isFreeNow) {
        // The class's own latest set-up month, not the calendar's. A school
        // is usually still collecting the month the calendar has just left,
        // so keying off the calendar found no activation and billed nothing.
        const now = new Date();
        const calY = now.getUTCFullYear();
        const calM = now.getUTCMonth() + 1;
        const prevY = calM === 1 ? calY - 1 : calY;
        const prevM = calM === 1 ? 12 : calM - 1;
        // The calendar's month, or the one just before it — that is the whole
        // range a school's live month can sit in, since the next month is set
        // up around the 25th. An older setup means the school has stopped
        // running them, and billing a month that ended before this student
        // arrived would invent a debt.
        const usable = await tx.monthlyFeeActivation.findFirst({
          where: {
            classId: updated.classId,
            OR: [
              { year: calY, month: calM },
              { year: prevY, month: prevM },
            ],
          },
          orderBy: [{ year: "desc" }, { month: "desc" }],
          select: { year: true, month: true },
        });
        const y = usable?.year ?? now.getUTCFullYear();
        const m = usable?.month ?? now.getUTCMonth() + 1;
        const notYetBillable =
          updated.feeBillingStartYear && updated.feeBillingStartMonth
            ? y * 100 + m <
              updated.feeBillingStartYear * 100 + updated.feeBillingStartMonth
            : false;
        const activated = usable;
        if (activated && !notYetBillable) {
          const existing = await tx.feeCharge.findFirst({
            where: { studentId: id, year: y, month: m, kind: "MONTHLY" },
            select: { id: true },
          });
          if (!existing) {
            const amount = updated.monthlyFee;
            await tx.feeCharge.create({
              data: {
                schoolId,
                studentId: id,
                year: y,
                month: m,
                amount,
                status: amount === 0 ? "PAID" : "UNPAID",
              },
            });
          }
        }
      }

      // Only once the child has actually left is the old family checked. A
      // parent record with nobody under it is the same orphan a deletion
      // leaves behind, and is cleared the same way.
      let formerParentRemoved = false;
      if (move && move.previousParentId !== move.parentId) {
        formerParentRemoved = await this.dropParentIfChildless(
          tx,
          move.previousParentId,
        );
      }

      return {
        student: updated,
        parentCreated: move?.created ?? false,
        parentCode: move?.created ? move.code : undefined,
        initialParentPassword: move?.initialPassword,
        formerParentRemoved,
        /** Set only when the child changed families, so the UI can say so. */
        movedToParentName: move ? updated.parent.name : undefined,
      };
    });
    return {
      ...result,
      student: await this.attachPhotoMeta(result.student),
    };
  }

  /**
   * Work out which parent a student edit is pointing at.
   *
   * A school correcting a child registered under the wrong family types the
   * right parent's details. The obvious reading of that — rename the parent
   * the student is attached to — is wrong twice over: it rewrites a real
   * family's name for every one of their other children, and it collides with
   * the unique phone of the parent actually being named, so the save fails.
   * Editing the parent details on a student therefore MOVES the student:
   * to the parent already holding that phone, or to a new one.
   *
   * Returns null when nothing about the parent changed.
   */
  private async resolveParentChange(
    tx: PrismaClient,
    schoolId: string,
    // The caller passes what the API returns, which no longer carries the
    // portal hash; nothing in here ever wanted it.
    current: Omit<StudentRow, "portalPasswordHash">,
    dto: UpdateStudentInput,
  ): Promise<{
    parentId: string;
    previousParentId: string;
    created: boolean;
    code?: string;
    initialPassword?: string;
  } | null> {
    if (dto.parentName === undefined && dto.parentPhone === undefined) {
      return null;
    }
    const name = (dto.parentName ?? current.parent.name).trim();
    const phone = (dto.parentPhone ?? current.parent.phone).trim();
    const previousParentId = current.parentId;

    const holder = await tx.parent.findFirst({
      where: { phone },
      select: { id: true },
    });
    const decision = decideParentChange({
      holderId: holder?.id ?? null,
      currentParentId: previousParentId,
      siblingCount: await tx.student.count({
        where: { parentId: previousParentId, id: { not: current.id } },
      }),
      nameChanged: name !== current.parent.name,
      phoneChanged: phone !== current.parent.phone,
    });

    switch (decision.kind) {
      case "none":
        return null;
      case "rename":
        await tx.parent.update({
          where: { id: previousParentId },
          data: { name, phone },
        });
        return null;
      case "attach":
        return {
          parentId: decision.parentId,
          previousParentId,
          created: false,
        };
      case "create": {
        const made = await this.createParent(tx, schoolId, name, phone);
        return { ...made, previousParentId, created: true };
      }
    }
  }

  /** A parent record with its own ID and portal login, as registration makes. */
  private async createParent(
    tx: PrismaClient,
    schoolId: string,
    name: string,
    phone: string,
  ) {
    const school = await tx.school.findUnique({
      where: { id: schoolId },
      select: { parentPrefix: true, studentIdLength: true },
    });
    if (!school) throw new NotFoundException("School not found");
    const { code } = await nextParentCode(
      tx,
      schoolId,
      school.parentPrefix,
      school.studentIdLength,
    );
    const user = await tx.user.create({
      data: {
        schoolId,
        username: code,
        role: "PARENT",
        passwordHash: await hashPassword(DEFAULT_PARENT_PASSWORD),
      },
    });
    const parent = await tx.parent.create({
      data: { schoolId, code, name, phone, userId: user.id },
    });
    return {
      parentId: parent.id,
      code,
      initialPassword: DEFAULT_PARENT_PASSWORD,
    };
  }

  /** Clear a parent left with no children, as a deletion would. */
  private async dropParentIfChildless(
    tx: PrismaClient,
    parentId: string,
  ): Promise<boolean> {
    const remaining = await tx.student.count({ where: { parentId } });
    if (remaining > 0) return false;
    const parent = await tx.parent.findFirst({
      where: { id: parentId },
      select: { userId: true },
    });
    await tx.parent.delete({ where: { id: parentId } });
    if (parent) await tx.user.delete({ where: { id: parent.userId } });
    return true;
  }

  /** Delete a student; delete the parent too iff it has no other children. */
  async remove(schoolId: string, id: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const student = await tx.student.findFirst({
        where: { id },
        select: { id: true, parentId: true, photoKey: true },
      });
      if (!student) throw new NotFoundException("Student not found");

      await this.removePhotoObject(student.photoKey);
      await tx.student.delete({ where: { id } });

      const remaining = await tx.student.count({
        where: { parentId: student.parentId },
      });
      if (remaining === 0) {
        const parent = await tx.parent.findFirst({
          where: { id: student.parentId },
          select: { userId: true },
        });
        await tx.parent.delete({ where: { id: student.parentId } });
        if (parent) {
          await tx.user.delete({ where: { id: parent.userId } });
        }
      }
      return { success: true, parentDeleted: remaining === 0 };
    });
  }

  /**
   * Delete several students at once (multi-select on the students page). Like
   * single delete, IDs are retired — never reused — and a parent is removed
   * only once none of their children remain anywhere. Photos are cleared for
   * the deleted students. Runs in one transaction so a partial failure leaves
   * nothing half-deleted.
   */
  async removeMany(schoolId: string, ids: string[]) {
    const unique = [...new Set(ids)].filter(Boolean);
    if (unique.length === 0) {
      throw new BadRequestException("No students selected");
    }
    const { deletedCount, parentsDeleted, photoKeys } =
      await this.prisma.forTenant(
        schoolId,
        async (tx) => {
          const students = await tx.student.findMany({
            where: { id: { in: unique } },
            select: { id: true, parentId: true, photoKey: true },
          });
          if (students.length === 0) {
            throw new NotFoundException("No matching students");
          }
          const parentIds = [...new Set(students.map((s) => s.parentId))];
          const keys = students
            .map((s) => s.photoKey)
            .filter((k): k is string => !!k);

          const deleted = await tx.student.deleteMany({
            where: { id: { in: students.map((s) => s.id) } },
          });

          // Parents left with no children anywhere go too (User cascades Parent).
          const orphans = parentIds.length
            ? await tx.parent.findMany({
                where: { id: { in: parentIds }, students: { none: {} } },
                select: { userId: true },
              })
            : [];
          if (orphans.length) {
            await tx.user.deleteMany({
              where: { id: { in: orphans.map((o) => o.userId) } },
            });
          }

          return {
            deletedCount: deleted.count,
            parentsDeleted: orphans.length,
            photoKeys: keys,
          };
        },
        { timeout: 60_000, maxWait: 30_000 },
      );

    // Storage cleanup runs outside the transaction — a missing object must not
    // roll back the delete.
    for (const key of photoKeys) await this.removePhotoObject(key);

    return { success: true, deletedCount, parentsDeleted };
  }

  /**
   * Resets a student's portal login password. Unlike teacher/parent resets,
   * there's no linked User row or refresh token to revoke — a student portal
   * session is a single 24h access token (see StudentPortalService), so an
   * old token stays valid until it naturally expires even after this runs.
   */
  /** The portal password, if it is still the one the school issued. */
  async viewPortalPassword(
    schoolId: string,
    id: string,
    actor?: { userId?: string; username?: string },
  ) {
    const student = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findFirst({
        where: { id },
        select: { code: true, portalPasswordHash: true }, // verify-only: compared, never returned
      }),
    );
    if (!student) throw new NotFoundException("Student not found");
    const result = await revealIssuedPassword(student.portalPasswordHash, [
      student.code,
      "12345",
    ]);
    await this.prisma.forTenant(schoolId, (tx) =>
      tx.auditLog.create({
        data: {
          schoolId,
          userId: actor?.userId ?? null,
          username: actor?.username ?? null,
          module: "students",
          action: "PASSWORD_VIEWED",
          metadata: { studentCode: student.code, known: result.known },
        },
      }),
    );
    return result;
  }

  async resetPortalPassword(schoolId: string, id: string, customPassword?: string) {
    const student = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findFirst({ where: { id }, select: { id: true, code: true } }),
    );
    if (!student) throw new NotFoundException("Student not found");

    const chosen = customPassword?.trim();
    if (chosen) await this.passwordPolicy.assertAllowed(schoolId, chosen);
    const password = chosen || student.code;
    const portalPasswordHash = await hashPassword(password);
    await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.update({ where: { id }, data: { portalPasswordHash } }),
    );
    return { password };
  }
}

/**
 * The month a class is actually being billed for.
 *
 * "The latest month this school set up" is the wrong boundary, and it cost
 * Haldoor a term's fee on a Grade 6 student: the school had set October up for
 * its nine senior classes, so every calculation that keyed off the school-wide
 * latest treated October as the line — and Grade 6, which is still collecting
 * September, fell behind it. Her fee was raised from free to $7 and the
 * September charge she was actually carrying was skipped, leaving the desk
 * looking at "$7.00 monthly fee, $0.00 outstanding, Unpaid".
 *
 * A school setting up its senior classes has not thereby closed the month its
 * junior classes are still working through. So the question is asked per
 * class, which is the level month setup is recorded at in the first place.
 *
 * With no activation at all the calendar month stands in — a class nobody has
 * ever billed has no live month of its own, and the calendar is the only other
 * answer available.
 */
/**
 * Raise the live month's tuition charge for one student, if it is missing.
 *
 * Month setup charges whoever is billable in the class at the moment it runs.
 * Anyone who becomes billable afterwards — enrolled later, taken off Free, or
 * given a fee they did not have — has no row for that month and nothing to
 * reprice, so the desk reads "$16.00 monthly fee, $0.00 outstanding" and the
 * family is never asked for the money.
 *
 * Only a month the class has actually been set up for is raised: billing never
 * starts on its own, and inventing a charge for a month the school did not run
 * would be worse than missing one. A student whose billing starts later is
 * left alone, and an existing row of any status is never touched.
 */
export async function ensureLiveMonthCharge(
  tx: Pick<Prisma.TransactionClient, "monthlyFeeActivation" | "feeCharge">,
  schoolId: string,
  student: {
    id: string;
    classId: string | null;
    monthlyFee: number;
    feeBillingStartYear: number | null;
    feeBillingStartMonth: number | null;
  },
): Promise<boolean> {
  if (!student.classId || student.monthlyFee <= 0) return false;

  const activation = await tx.monthlyFeeActivation.findFirst({
    where: { classId: student.classId },
    orderBy: [{ year: "desc" }, { month: "desc" }],
    select: { year: true, month: true },
  });
  if (!activation) return false;

  const { year, month } = activation;
  if (
    student.feeBillingStartYear &&
    student.feeBillingStartMonth &&
    year * 100 + month <
      student.feeBillingStartYear * 100 + student.feeBillingStartMonth
  ) {
    return false;
  }

  const existing = await tx.feeCharge.findFirst({
    where: { studentId: student.id, year, month, kind: "MONTHLY" },
    select: { id: true },
  });
  if (existing) return false;

  await tx.feeCharge.create({
    data: {
      schoolId,
      studentId: student.id,
      year,
      month,
      amount: student.monthlyFee,
      status: "UNPAID",
    },
  });
  return true;
}

export async function liveMonthForClass(
  tx: Pick<Prisma.TransactionClient, "monthlyFeeActivation">,
  classId: string | null,
): Promise<{ year: number; month: number }> {
  const latest = classId
    ? await tx.monthlyFeeActivation.findFirst({
        where: { classId },
        orderBy: [{ year: "desc" }, { month: "desc" }],
        select: { year: true, month: true },
      })
    : null;
  if (latest) return latest;
  const now = new Date();
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
}

