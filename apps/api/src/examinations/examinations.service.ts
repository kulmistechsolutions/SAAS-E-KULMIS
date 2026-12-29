import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Prisma } from "@prisma/client";
import ExcelJS from "exceljs";
import type {
  BlockStudentInput,
  CreateExamGroupInput,
  CreateExamInput,
  ExamCreationBulkInput,
  GradeBand,
  UpsertExamMarksInput,
  UserRole,
} from "@ekulmis/shared";
import {
  DEFAULT_GRADE_BANDS,
  DEFAULT_PASSING_PERCENTAGE,
  gradeFromBands,
} from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { DocumentsService } from "../documents/documents.service";
import { TeachersService } from "../teachers/teachers.service";
import { NotificationsService } from "../notifications/notifications.service";
import { onRecordNotFound } from "../academics/prisma-errors";
import { AuditService } from "../audit/audit.service";
import { SmsService } from "../sms/sms.service";
import { SmsAutoService } from "../sms/sms-auto.service";
import { StorageService } from "../storage/storage.service";
import { studentInClassWhere } from "../students/student-class.util";
import { byName, compareNames } from "../common/names";
import { inNameOrder } from "../students/roster";
import { combinedRows, examRows } from "./result-rows";
import { removeSubjectsFromExam } from "./exam-subject-removal";
import type { AuthUser } from "../auth/auth.types";
import { whereStudentCode } from "../students/student-code";

export interface MonitoringDetailRow {
  examId: string;
  examName: string;
  classId: string;
  className: string;
  sectionId: string | null;
  section: string | null;
  subjectId: string;
  subject: string;
  examSubjectId: string;
  teacherId: string | null;
  teacherName: string | null;
  teacherUserId: string | null;
  status: string;
  submittedAt: Date | null;
}

export interface MarksImportSummary {
  total: number;
  imported: number;
  updated: number;
  failed: number;
  errors: { row: number; studentId?: string; message: string }[];
}

function parseDate(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

interface GradingConfig {
  bands: GradeBand[];
  passingPercentage: number;
}

/** The switches a school sets on Settings → Examinations. */
interface ExamToggles {
  resultPublishing: boolean;
  resultLocking: boolean;
  studentResultPortal: boolean;
  parentResultPortal: boolean;
  publicResultPortal: boolean;
  publicStudentVerification: boolean;
  blockResultFeature: boolean;
}

function teacherMarksBlocked(examStatus: string, role?: string): boolean {
  if (role !== "TEACHER") return false;
  return examStatus === "LOCKED" || examStatus === "PUBLISHED";
}

@Injectable()
export class ExaminationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docs: DocumentsService,
    private readonly teachers: TeachersService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly sms: SmsService,
    private readonly autoSms: SmsAutoService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  /** Signed URL for a student's photo, or null if they don't have one. Mirrors
   * StudentsService.attachPhotoMeta's bucket resolution and signed-URL call. */
  private async studentPhotoUrl(photoKey: string | null): Promise<string | null> {
    if (!photoKey) return null;
    const bucket =
      this.config.get<string>("SUPABASE_STORAGE_BUCKET") ??
      this.config.get<string>("MINIO_BUCKET") ??
      "ekulmis";
    try {
      return await this.storage.getSignedUrl(bucket, photoKey, 3600);
    } catch {
      return null;
    }
  }

  /**
   * The switches on Settings → Examinations. Every one defaults to ON, so a
   * school that has never opened that page keeps exactly what it has today —
   * turning one off is the deliberate act.
   */
  async examToggles(schoolId: string): Promise<ExamToggles> {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { examSettings: true },
    });
    const stored = school?.examSettings as Partial<ExamToggles> | null;
    return {
      resultPublishing: stored?.resultPublishing ?? true,
      resultLocking: stored?.resultLocking ?? true,
      studentResultPortal: stored?.studentResultPortal ?? true,
      parentResultPortal: stored?.parentResultPortal ?? true,
      publicResultPortal: stored?.publicResultPortal ?? true,
      publicStudentVerification: stored?.publicStudentVerification ?? true,
      blockResultFeature: stored?.blockResultFeature ?? true,
    };
  }

  /** Throws unless the named switch is on for this school. */
  private async assertToggle(
    schoolId: string,
    key: keyof ExamToggles,
    whenOff: string,
  ): Promise<void> {
    const toggles = await this.examToggles(schoolId);
    if (!toggles[key]) throw new ForbiddenException(whenOff);
  }

  /** Grade bands + passing percentage from Settings → Examinations, or the
   * built-in default when a school hasn't configured them. Public so every
   * other module that reports a grade (teacher portal, reports) reads the
   * same ladder rather than keeping a scale of its own. */
  async gradingConfig(schoolId: string): Promise<GradingConfig> {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { gradeBands: true, examPassingPercentage: true },
    });
    const bands = (school?.gradeBands as unknown as GradeBand[] | null) ?? DEFAULT_GRADE_BANDS;
    return {
      bands: bands.length ? bands : DEFAULT_GRADE_BANDS,
      passingPercentage: school?.examPassingPercentage ?? DEFAULT_PASSING_PERCENTAGE,
    };
  }

  listGroups(schoolId: string, academicYearId?: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.examGroup.findMany({
        where: academicYearId ? { academicYearId } : undefined,
        orderBy: { name: "asc" },
        include: { academicYear: { select: { name: true } } },
      }),
    );
  }

  createGroup(schoolId: string, dto: CreateExamGroupInput) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.examGroup.create({
        data: {
          schoolId,
          academicYearId: dto.academicYearId,
          name: dto.name,
          description: dto.description ?? null,
        },
      }),
    );
  }

  /** Resolve teacher profile for the logged-in user (used by exam scoping). */
  resolveTeacherForUser(schoolId: string, userId: string) {
    return this.teachers.findByUserId(schoolId, userId);
  }

  listExams(
    schoolId: string,
    filters?: {
      academicYearId?: string;
      classId?: string;
      classIds?: string[];
      includeArchived?: boolean;
    },
  ) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findMany({
        where: {
          ...(filters?.academicYearId
            ? { academicYearId: filters.academicYearId }
            : {}),
          ...(filters?.classId ? { classId: filters.classId } : {}),
          ...(filters?.classIds?.length
            ? { classId: { in: filters.classIds } }
            : {}),
          // Archiving is how a school puts an exam away — usually one created
          // by mistake. Every results and monitoring screen already honours
          // that; this list did not, so the exam a school had just archived
          // was still sitting in front of them.
          ...(filters?.includeArchived ? {} : { status: { not: "ARCHIVED" } }),
        },
        orderBy: { createdAt: "desc" },
        include: {
          class: { select: { name: true } },
          section: { select: { name: true } },
          academicYear: { select: { name: true } },
          examGroup: { select: { name: true } },
          subjects: { include: { subject: { select: { name: true } } } },
        },
      }),
    );
  }

  async getExam(schoolId: string, examId: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({
        where: { id: examId },
        include: {
          class: { select: { name: true } },
          section: { select: { name: true } },
          academicYear: { select: { name: true } },
          examGroup: { select: { name: true } },
          subjects: {
            include: {
              subject: { select: { id: true, name: true } },
            },
          },
        },
      });
      if (!exam) throw new NotFoundException("Exam not found");
      return exam;
    });
  }

  async createExam(
    schoolId: string,
    dto: CreateExamInput,
    userId?: string,
    role?: string,
  ) {
    if (role === "TEACHER") {
      throw new ForbiddenException(
        "Teachers cannot create official school examinations",
      );
    }

    return this.prisma.forTenant(schoolId, async (tx) => {
      // Resolve the responsible teacher for every subject in ONE query, then
      // map in memory — a per-subject query loop here would run N round-trips
      // inside the transaction and time out on a slow remote pooler.
      const assignments = await tx.teacherAssignment.findMany({
        where: {
          academicYearId: dto.academicYearId,
          classId: dto.classId,
          subjectId: { in: dto.subjectIds },
          OR: [{ sectionId: dto.sectionId ?? null }, { sectionId: null }],
        },
        select: { subjectId: true, sectionId: true, teacherId: true },
      });
      // Prefer an exact section match over an "all sections" (null) assignment.
      const bySubject = new Map<string, { sectionId: string | null; teacherId: string }>();
      for (const a of assignments) {
        const cur = bySubject.get(a.subjectId);
        if (!cur || (cur.sectionId === null && a.sectionId !== null)) {
          bySubject.set(a.subjectId, { sectionId: a.sectionId, teacherId: a.teacherId });
        }
      }
      const subjectRows = [];
      for (const subjectId of dto.subjectIds) {
        subjectRows.push({
          schoolId,
          subjectId,
          teacherId: bySubject.get(subjectId)?.teacherId ?? null,
        });
      }

      const exam = await tx.exam.create({
        data: {
          schoolId,
          academicYearId: dto.academicYearId,
          examGroupId: dto.examGroupId ?? null,
          name: dto.name,
          examType: dto.examType,
          term: dto.term,
          maxMarks: dto.maxMarks,
          weightPercent: dto.weightPercent,
          startDate: parseDate(dto.startDate),
          endDate: parseDate(dto.endDate),
          classId: dto.classId,
          sectionId: dto.sectionId ?? null,
          createdByUserId: userId ?? null,
          subjects: { create: subjectRows },
        },
        include: {
          subjects: { include: { subject: { select: { name: true } } } },
          class: { select: { name: true } },
          section: { select: { name: true } },
        },
      });
      return exam;
    });
  }

  /**
   * Add subjects to an exam that already exists.
   *
   * Schools kept finding, after an exam was made and marks were going in,
   * that a subject had been left off — and the only way to add it was to
   * delete the exam (and every mark in it) and make it again. This adds just
   * the missing subjects: nothing already on the exam is touched, a subject
   * already there is skipped, and each new one is given its teacher by the
   * same rule exam creation uses (the section's teacher, else the class's).
   */
  async addExamSubjects(
    schoolId: string,
    examId: string,
    subjectIds: string[],
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    const added = await this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({
        where: { id: examId },
        select: {
          id: true, status: true, classId: true, sectionId: true, academicYearId: true,
          subjects: { select: { subjectId: true } },
        },
      });
      if (!exam) throw new NotFoundException("Exam not found");
      if (exam.status === "ARCHIVED") {
        throw new BadRequestException("An archived exam cannot be changed.");
      }
      const have = new Set(exam.subjects.map((s) => s.subjectId));
      const wanted = [...new Set(subjectIds)].filter((id) => !have.has(id));
      if (wanted.length === 0) return [];

      // Only this school's subjects (RLS) and only ones that exist.
      const subjects = await tx.subject.findMany({
        where: { id: { in: wanted } },
        select: { id: true, name: true },
      });
      if (subjects.length !== wanted.length) {
        throw new BadRequestException("One of those subjects was not found.");
      }

      const assignments = await tx.teacherAssignment.findMany({
        where: {
          academicYearId: exam.academicYearId,
          classId: exam.classId,
          subjectId: { in: wanted },
          OR: [{ sectionId: exam.sectionId }, { sectionId: null }],
        },
        select: { subjectId: true, sectionId: true, teacherId: true },
      });
      const bySubject = new Map<string, { sectionId: string | null; teacherId: string }>();
      for (const a of assignments) {
        const cur = bySubject.get(a.subjectId);
        if (!cur || (cur.sectionId === null && a.sectionId !== null)) {
          bySubject.set(a.subjectId, { sectionId: a.sectionId, teacherId: a.teacherId });
        }
      }

      await tx.examSubject.createMany({
        data: wanted.map((subjectId) => ({
          schoolId,
          examId,
          subjectId,
          teacherId: bySubject.get(subjectId)?.teacherId ?? null,
        })),
        skipDuplicates: true,
      });
      return subjects.map((s) => ({
        subjectId: s.id,
        name: s.name,
        hasTeacher: bySubject.has(s.id),
      }));
    });

    if (added.length > 0) {
      await this.recordExamAudit(schoolId, actor, "EXAM_SUBJECTS_ADDED", examId, {
        subjects: added.map((a) => a.name),
      });
    }
    return { added };
  }

  /** The exam's subjects with how many marks each already holds. */
  async examSubjectSummary(schoolId: string, examId: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({
        where: { id: examId },
        select: {
          id: true,
          subjects: {
            select: {
              subjectId: true,
              teacherId: true,
              submissionStatus: true,
              subject: { select: { name: true } },
            },
          },
        },
      });
      if (!exam) throw new NotFoundException("Exam not found");
      const teacherIds = [...new Set(exam.subjects.map((s) => s.teacherId).filter((t): t is string => !!t))];
      const teachers = teacherIds.length
        ? await tx.teacher.findMany({ where: { id: { in: teacherIds } }, select: { id: true, fullName: true } })
        : [];
      const teacherName = new Map(teachers.map((t) => [t.id, t.fullName]));
      const counts = await tx.examMark.groupBy({
        by: ["subjectId"],
        where: { examId, marks: { not: null } },
        _count: { _all: true },
      });
      const bySubject = new Map(counts.map((c) => [c.subjectId, c._count._all]));
      return exam.subjects
        .map((s) => ({
          subjectId: s.subjectId,
          name: s.subject.name,
          teacher: s.teacherId ? (teacherName.get(s.teacherId) ?? null) : null,
          submissionStatus: s.submissionStatus,
          marksEntered: bySubject.get(s.subjectId) ?? 0,
        }))
        .sort((a, b) => compareNames(a.name, b.name));
    });
  }

  /**
   * Take a subject off an exam, with any marks entered for it.
   *
   * The students are no longer calculated for that subject and the rest of the
   * exam is untouched, as if it had never been on it. An exam must keep at
   * least one subject — to drop them all, delete the exam. What was removed is
   * written to the audit log, marks included, so it can be put back.
   */
  async removeExamSubject(
    schoolId: string,
    examId: string,
    subjectId: string,
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    const result = await this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({
        where: { id: examId },
        select: { id: true, status: true, subjects: { select: { subjectId: true } } },
      });
      if (!exam) throw new NotFoundException("Exam not found");
      if (exam.status === "ARCHIVED") {
        throw new BadRequestException("An archived exam cannot be changed.");
      }
      if (!exam.subjects.some((s) => s.subjectId === subjectId)) {
        throw new NotFoundException("That subject is not on this exam.");
      }
      if (exam.subjects.length <= 1) {
        throw new BadRequestException(
          "An exam needs at least one subject. Delete the exam instead.",
        );
      }
      const r = await removeSubjectsFromExam(tx, examId, [subjectId]);
      // What remains may now all be submitted (or not) — recompute.
      await this.refreshSubmissionStatuses(tx, schoolId, examId);
      return r;
    });

    await this.recordExamAudit(schoolId, actor, "EXAM_SUBJECT_REMOVED", examId, {
      subjects: result.removed.map((r) => r.name),
      marksRemoved: result.removed.reduce((n, r) => n + r.marksRemoved, 0),
      // [studentId, subjectId, marks] — enough to restore the marks by hand.
      marks: result.snapshot,
    });
    return { removed: result.removed };
  }

  async updateExamStatus(
    schoolId: string,
    examId: string,
    status: string,
    /** Set by a group publish, which sends one notice for the whole group. */
    quiet = false,
  ) {
    const updatedExam = await this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({ where: { id: examId } });
      if (!exam) throw new NotFoundException("Exam not found");
      if (status === "PUBLISHED" && exam.status !== "LOCKED") {
        throw new BadRequestException(
          "Only locked examinations may be published",
        );
      }
      const updated = await tx.exam.update({
        where: { id: examId },
        data: {
          status: status as never,
          publishedAt: status === "PUBLISHED" ? new Date() : exam.publishedAt,
        },
      });
      if (status === "LOCKED" || status === "PUBLISHED") {
        await tx.examSubject.updateMany({
          where: { examId },
          data: { submissionStatus: "LOCKED" },
        });
      } else if (status === "OPEN") {
        // Left LOCKED, a subject could not be handed in after the unlock.
        await this.refreshSubmissionStatuses(tx, schoolId, examId);
      }
      return updated;
    });

    if (status === "PUBLISHED" && !quiet) {
      await this.notifications.notifyEvent(
        schoolId,
        "examPublished",
        {
          title: "Examination published",
          body: `Results for ${updatedExam.name} are now published.`,
          type: "EXAM_PUBLISHED",
        },
        {
          classes: [{ classId: updatedExam.classId, sectionId: updatedExam.sectionId }],
          parents: true,
          students: true,
          teachers: true,
        },
      );
    }
    return updatedExam;
  }

  /** Assign, change, or clear the exam group on an already-created exam. */
  async assignExamGroup(
    schoolId: string,
    examId: string,
    examGroupId: string | null,
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    const updated = await this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({ where: { id: examId } });
      if (!exam) throw new NotFoundException("Exam not found");
      if (examGroupId) {
        const group = await tx.examGroup.findFirst({ where: { id: examGroupId } });
        if (!group) throw new NotFoundException("Exam group not found");
      }
      return tx.exam.update({ where: { id: examId }, data: { examGroupId } });
    });
    await this.recordExamAudit(schoolId, actor, "EXAM_GROUP_ASSIGNED", examId);
    return updated;
  }

  /** Lock (if needed) and publish every exam in a group with one action. */
  async publishExamGroup(
    schoolId: string,
    examGroupId: string,
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    const group = await this.prisma.forTenant(schoolId, (tx) =>
      tx.examGroup.findFirst({ where: { id: examGroupId } }),
    );
    if (!group) throw new NotFoundException("Exam group not found");

    const exams = await this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findMany({
        where: { examGroupId },
        select: { id: true, status: true, classId: true, sectionId: true },
      }),
    );

    let published = 0;
    let skipped = 0;
    let failed = 0;
    for (const exam of exams) {
      if (exam.status === "PUBLISHED") {
        skipped++;
        continue;
      }
      try {
        if (exam.status !== "LOCKED") {
          await this.updateExamStatus(schoolId, exam.id, "LOCKED");
        }
        await this.updateExamStatus(schoolId, exam.id, "PUBLISHED", true);
        published++;
      } catch {
        failed++;
      }
    }

    await this.audit.record({
      schoolId,
      userId: actor?.userId ?? null,
      username: actor?.username ?? null,
      role: actor?.role ?? null,
      module: "examinations",
      action: "EXAM_GROUP_PUBLISHED",
      metadata: { examGroupId, groupName: group.name, published, skipped, failed },
    });

    if (published > 0) {
      await this.notifications.notifyEvent(
        schoolId,
        "resultPublished",
        {
          title: "Results published",
          body: `Results for ${group.name} are now visible to students and parents.`,
          type: "RESULT_PUBLISHED",
        },
        {
          classes: exams.map((e) => ({ classId: e.classId, sectionId: e.sectionId })),
          parents: true,
          students: true,
          teachers: true,
        },
      );

      // The families' own copy, if the school has asked for it. Only the
      // students this group actually holds marks for — publishing a group
      // nobody sat should not text the whole school.
      const sat = await this.prisma.forTenant(schoolId, (tx) =>
        tx.examMark.findMany({
          where: { exam: { examGroupId } },
          select: { studentId: true },
          distinct: ["studentId"],
        }),
      );
      this.autoSms.resultsPublished(
        schoolId,
        sat.map((m) => m.studentId),
        group.name,
      );
    }

    return { total: exams.length, published, skipped, failed };
  }

  /**
   * Pull every published exam in a group back to LOCKED — the state it was
   * in just before publishing, so results stop showing to parents/students
   * without losing the marks or requiring the exam to be re-locked by hand.
   */
  async unpublishExamGroup(
    schoolId: string,
    examGroupId: string,
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    const group = await this.prisma.forTenant(schoolId, (tx) =>
      tx.examGroup.findFirst({ where: { id: examGroupId } }),
    );
    if (!group) throw new NotFoundException("Exam group not found");

    const exams = await this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findMany({ where: { examGroupId }, select: { id: true, status: true } }),
    );

    let unpublished = 0;
    let skipped = 0;
    let failed = 0;
    for (const exam of exams) {
      if (exam.status !== "PUBLISHED") {
        skipped++;
        continue;
      }
      try {
        await this.updateExamStatus(schoolId, exam.id, "LOCKED");
        unpublished++;
      } catch {
        failed++;
      }
    }

    await this.audit.record({
      schoolId,
      userId: actor?.userId ?? null,
      username: actor?.username ?? null,
      role: actor?.role ?? null,
      module: "examinations",
      action: "EXAM_GROUP_UNPUBLISHED",
      metadata: { examGroupId, groupName: group.name, unpublished, skipped, failed },
    });

    return { total: exams.length, unpublished, skipped, failed };
  }

  /** Excel export of a group's combined, weighted per-subject results — one class or every class that has exams in the group. */
  /** Shared weighted-combine computation behind both group export formats. */
  private async computeGroupResultsData(
    schoolId: string,
    examGroupId: string,
    classId?: string,
  ) {
    const cfg = await this.gradingConfig(schoolId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const group = await tx.examGroup.findFirst({ where: { id: examGroupId } });
      if (!group) throw new NotFoundException("Exam group not found");

      const exams = await tx.exam.findMany({
        where: { examGroupId, ...(classId ? { classId } : {}) },
        include: {
          subjects: { include: { subject: { select: { name: true } } } },
          class: { select: { name: true } },
          section: { select: { name: true } },
        },
      });
      if (exams.length === 0) {
        throw new BadRequestException("No exams found for this group/class.");
      }

      const marks = await tx.examMark.findMany({
        where: { examId: { in: exams.map((e) => e.id) } },
      });
      const markMap = new Map(marks.map((m) => [`${m.examId}_${m.studentId}_${m.subjectId}`, m.marks]));

      const cohorts = new Map<string, { classId: string; sectionId: string | null; className: string; sectionName: string | null; exams: typeof exams }>();
      for (const exam of exams) {
        const key = `${exam.classId}_${exam.sectionId ?? ""}`;
        const existing = cohorts.get(key);
        if (existing) existing.exams.push(exam);
        else
          cohorts.set(key, {
            classId: exam.classId,
            sectionId: exam.sectionId,
            className: exam.class.name,
            sectionName: exam.section?.name ?? null,
            exams: [exam],
          });
      }

      type ExportRow = Record<string, string | number>;
      const classSubjects = new Map<string, Set<string>>();
      const classRows = new Map<string, ExportRow[]>();

      for (const cohort of cohorts.values()) {
        const subjects = classSubjects.get(cohort.className) ?? new Set<string>();
        for (const exam of cohort.exams) {
          for (const es of exam.subjects) subjects.add(es.subject.name);
        }
        classSubjects.set(cohort.className, subjects);

        const students = await tx.student.findMany({
          where: {
            classId: cohort.classId,
            // A null cohort section means this exam covers the WHOLE class —
            // omitting the filter (rather than matching sectionId: null)
            // includes every student, not just the section-less ones.
            sectionId: cohort.sectionId ?? undefined,
            status: { in: ["ACTIVE", "GRADUATED"] },
          },
          select: { id: true, code: true, fullName: true },
          orderBy: { fullName: "asc" },
        }).then((rows) => byName(rows, (r) => r.fullName));

        const rows = classRows.get(cohort.className) ?? [];
        for (const student of students) {
          const row: ExportRow = {
            section: cohort.sectionName ?? "—",
            code: student.code,
            name: student.fullName,
          };

          const subjectPercents: number[] = [];
          for (const subjectName of subjects) {
            let weightSum = 0;
            let weightedPct = 0;
            let present = false;
            for (const exam of cohort.exams) {
              const es = exam.subjects.find((s) => s.subject.name === subjectName);
              if (!es) continue;
              const obtained = markMap.get(`${exam.id}_${student.id}_${es.subjectId}`);
              if (obtained == null || exam.maxMarks <= 0) continue;
              present = true;
              const pct = (obtained / exam.maxMarks) * 100;
              weightedPct += pct * exam.weightPercent;
              weightSum += exam.weightPercent;
            }
            if (present && weightSum > 0) {
              const combined = Math.round((weightedPct / weightSum) * 10) / 10;
              row[subjectName] = combined;
              subjectPercents.push(combined);
            } else {
              row[subjectName] = "—";
            }
          }

          const total =
            subjectPercents.length > 0
              ? subjectPercents.reduce((s, p) => s + p, 0) / subjectPercents.length
              : 0;
          row.total = Math.round(total * 10) / 10;
          row.grade = subjectPercents.length > 0 ? gradeFromBands(total, cfg.bands) : "—";
          row.result = subjectPercents.length > 0 ? (total >= cfg.passingPercentage ? "Pass" : "Fail") : "—";
          rows.push(row);
        }
        // A–Z over the whole class: the section is a column, not a second list.
        classRows.set(cohort.className, byName(rows, (r) => String(r.name)));
      }

      return { group, exams, classSubjects, classRows };
    });
  }

  async exportGroupResultsExcel(
    schoolId: string,
    examGroupId: string,
    classId?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { group, exams, classSubjects, classRows } =
      await this.computeGroupResultsData(schoolId, examGroupId, classId);

    const school = await this.prisma.school.findFirst({
      where: { id: schoolId },
      select: { name: true },
    });

    const buildColumns = (className: string) => {
      const subjectList = [...classSubjects.get(className)!].sort(compareNames);
      return [
        { key: "section", label: "Section" },
        { key: "code", label: "Student ID" },
        { key: "name", label: "Student Name" },
        ...subjectList.map((name) => ({ key: name, label: name })),
        { key: "total", label: "Combined %" },
        { key: "grade", label: "Grade" },
        { key: "result", label: "Result" },
      ];
    };

    const classNames = [...classRows.keys()];

    // A single class (either explicitly requested, or the group only touches one class):
    // one flat sheet. Otherwise ("All Classes" spanning several grades): one sheet each.
    if (classNames.length <= 1) {
      const className = classNames[0] ?? exams[0].class.name;
      const buffer = await this.docs.buildBrandedExcelReport({
        sheetName: "Group Results",
        headerLines: [
          school?.name ?? "School",
          `Exam Group: ${group.name}`,
          `Class: ${className}`,
          `Date: ${new Date().toLocaleDateString()}`,
        ],
        columns: buildColumns(className),
        rows: classRows.get(className) ?? [],
      });
      const filename = `${group.name}-${className}-results.xlsx`.replace(/\s+/g, "-").toLowerCase();
      return { buffer, filename };
    }

    const wb = new ExcelJS.Workbook();
    for (const className of classNames) {
      const columns = buildColumns(className);
      const ws = wb.addWorksheet(className.slice(0, 31));
      for (const line of [
        school?.name ?? "School",
        `Exam Group: ${group.name}`,
        `Class: ${className}`,
        `Date: ${new Date().toLocaleDateString()}`,
      ]) {
        const row = ws.addRow([line]);
        row.font = { bold: true, size: 12 };
      }
      ws.addRow([]);
      ws.addRow(columns.map((c) => c.label));
      ws.getRow(ws.rowCount).font = { bold: true };
      for (const row of classRows.get(className) ?? []) {
        ws.addRow(columns.map((c) => row[c.key] ?? ""));
      }
      ws.columns.forEach((col) => {
        col.width = 16;
      });
    }
    const buf = await wb.xlsx.writeBuffer();
    const filename = `${group.name}-results.xlsx`.replace(/\s+/g, "-").toLowerCase();
    return { buffer: Buffer.from(buf as ArrayBuffer), filename };
  }

  /** Branded PDF export for a group's combined, weighted results — one class per call. */
  async exportGroupResultsPdf(
    schoolId: string,
    examGroupId: string,
    classId: string,
    preparedBy?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { group, exams, classSubjects, classRows } =
      await this.computeGroupResultsData(schoolId, examGroupId, classId);

    const className = [...classRows.keys()][0] ?? exams[0].class.name;
    const subjectList = [...(classSubjects.get(className) ?? [])].sort(compareNames);
    const columns = [
      { key: "section", label: "Section", width: 50 },
      { key: "code", label: "Student ID", width: 70 },
      { key: "name", label: "Student Name", width: 120 },
      ...subjectList.map((name) => ({ key: name, label: name, width: 56 })),
      { key: "total", label: "Combined %", width: 56 },
      { key: "grade", label: "Grade", width: 40 },
      { key: "result", label: "Result", width: 48 },
    ];

    const { school, logoBuffer, bannerBuffer, bannerHeightMm } =
      await this.printBranding(schoolId);

    const buffer = await this.docs.buildBrandedPdfReport({
      schoolName: school?.name,
      logoBuffer,
      bannerBuffer,
      bannerHeightMm,
      title: "Combined Examination Results",
      headerLines: [`Exam Group: ${group.name}`, `Class: ${className}`],
      columns,
      rows: classRows.get(className) ?? [],
      footer: school?.resultFooter ?? undefined,
      preparedBy,
      signatures: ['Class Teacher', 'Principal', 'School Stamp'],
    });

    const filename = `${group.name}-${className}-results.pdf`
      .replace(/\s+/g, "-")
      .toLowerCase();
    return { buffer, filename };
  }

  /** Toggle teacher lock — prevents teachers from editing marks. */
  async setTeacherLock(
    schoolId: string,
    examId: string,
    locked: boolean,
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    if (locked) {
      await this.assertToggle(
        schoolId,
        "resultLocking",
        "Teacher result locking is switched off for this school (Settings → Examinations).",
      );
      const exam = await this.prisma.forTenant(schoolId, (tx) =>
        tx.exam.findFirst({ where: { id: examId }, select: { status: true } }),
      );
      if (!exam) throw new NotFoundException("Exam not found");
      if (exam.status === "PUBLISHED") {
        throw new BadRequestException(
          "Unpublish results before changing teacher lock on a published exam.",
        );
      }
      const result = await this.updateExamStatus(schoolId, examId, "LOCKED");
      await this.recordExamAudit(schoolId, actor, "EXAM_TEACHER_LOCKED", examId);
      return result;
    }
    const exam = await this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findFirst({ where: { id: examId }, select: { status: true } }),
    );
    if (!exam) throw new NotFoundException("Exam not found");
    if (exam.status === "PUBLISHED") {
      throw new BadRequestException("Unpublish before unlocking teachers.");
    }
    const result = await this.updateExamStatus(schoolId, examId, "OPEN");
    await this.recordExamAudit(schoolId, actor, "EXAM_TEACHER_UNLOCKED", examId);
    return result;
  }

  /** Toggle student/parent portal visibility (separate from teacher lock). */
  async setStudentPortalPublish(
    schoolId: string,
    examId: string,
    published: boolean,
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    if (published) {
      await this.assertToggle(
        schoolId,
        "resultPublishing",
        "Result publishing is switched off for this school (Settings → Examinations).",
      );
      const exam = await this.prisma.forTenant(schoolId, (tx) =>
        tx.exam.findFirst({ where: { id: examId }, select: { status: true } }),
      );
      if (!exam) throw new NotFoundException("Exam not found");
      if (exam.status !== "LOCKED" && exam.status !== "PUBLISHED") {
        throw new BadRequestException(
          "Enable teacher lock before publishing results to the student portal.",
        );
      }
      const result = await this.updateExamStatus(schoolId, examId, "PUBLISHED");
      await this.recordExamAudit(schoolId, actor, "EXAM_RESULTS_PUBLISHED", examId);
      return result;
    }
    const exam = await this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findFirst({ where: { id: examId }, select: { status: true } }),
    );
    if (!exam) throw new NotFoundException("Exam not found");
    if (exam.status !== "PUBLISHED") {
      return exam;
    }
    const result = await this.updateExamStatus(schoolId, examId, "LOCKED");
    await this.recordExamAudit(schoolId, actor, "EXAM_RESULTS_UNPUBLISHED", examId);
    return result;
  }

  async upsertMarks(
    schoolId: string,
    dto: UpsertExamMarksInput,
    userId?: string,
    role?: string,
  ) {
    // Read the exam and run authorization OUTSIDE the write transaction:
    // assertOwnsAssignment opens its own tenant transaction, so calling it
    // inside forTenant would nest transactions and deadlock/expire on a pooler.
    const exam = await this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findFirst({
        where: { id: dto.examId },
        select: {
          id: true,
          maxMarks: true,
          status: true,
          classId: true,
          sectionId: true,
          academicYearId: true,
        },
      }),
    );
    if (!exam) throw new NotFoundException("Exam not found");
    if (teacherMarksBlocked(exam.status, role)) {
      throw new BadRequestException("Exam is locked");
    }
    if (role === "TEACHER" && userId) {
      const subjectIds = [...new Set(dto.records.map((r) => r.subjectId))];
      for (const subjectId of subjectIds) {
        await this.teachers.assertOwnsAssignment(schoolId, userId, {
          classId: exam.classId,
          sectionId: exam.sectionId,
          subjectId,
          academicYearId: exam.academicYearId,
        });
      }
    }
    for (const rec of dto.records) {
      if (rec.marks !== null && rec.marks > exam.maxMarks) {
        throw new BadRequestException(`Marks cannot exceed ${exam.maxMarks}`);
      }
    }

    const done = await this.prisma.forTenant(schoolId, async (tx) => {
      let saved = 0;
      for (const rec of dto.records) {
        await tx.examMark.upsert({
          where: {
            schoolId_examId_studentId_subjectId: {
              schoolId,
              examId: dto.examId,
              studentId: rec.studentId,
              subjectId: rec.subjectId,
            },
          },
          create: {
            schoolId,
            examId: dto.examId,
            studentId: rec.studentId,
            subjectId: rec.subjectId,
            marks: rec.marks,
            enteredByUserId: userId ?? null,
            enteredAt: new Date(),
          },
          update: {
            marks: rec.marks,
            enteredByUserId: userId ?? null,
            enteredAt: new Date(),
          },
        });
        saved++;
      }

      await this.refreshSubmissionStatuses(tx, schoolId, dto.examId);
      if (exam.status === "DRAFT") {
        await tx.exam.update({
          where: { id: dto.examId },
          data: { status: "OPEN" },
        });
      }
      const corrected =
        !!role &&
        role !== "TEACHER" &&
        (exam.status === "LOCKED" || exam.status === "PUBLISHED");
      return { saved, corrected };
    }, { timeout: 60_000, maxWait: 30_000 });
    // Written once the marks are in: the record opens a transaction of its
    // own, and doing that from inside this one held two connections a save.
    if (done.corrected) {
      await this.recordExamAudit(
        schoolId,
        userId ? { userId, username: userId, role: role as UserRole } : undefined,
        "EXAM_MARKS_CORRECTED",
        dto.examId,
        { records: dto.records.length },
      );
    }
    return { saved: done.saved };
  }

  /** Teacher explicitly submits marks for one subject (locks further edits until admin unlocks). */
  async submitSubject(
    schoolId: string,
    examId: string,
    subjectId: string,
    userId: string,
    role: string,
  ) {
    if (role === "TEACHER") {
      const exam = await this.prisma.forTenant(schoolId, (tx) =>
        tx.exam.findFirst({
          where: { id: examId },
          select: {
            classId: true,
            sectionId: true,
            academicYearId: true,
            status: true,
          },
        }),
      );
      if (!exam) throw new NotFoundException("Exam not found");
      if (teacherMarksBlocked(exam.status, role)) {
        throw new BadRequestException("Exam is locked");
      }
      await this.teachers.assertOwnsAssignment(schoolId, userId, {
        classId: exam.classId,
        sectionId: exam.sectionId,
        subjectId,
        academicYearId: exam.academicYearId,
      });
    }

    return this.prisma.forTenant(schoolId, async (tx) => {
      const es = await tx.examSubject.findFirst({
        where: { examId, subjectId },
      });
      if (!es) throw new NotFoundException("Exam subject not found");
      if (es.submissionStatus === "LOCKED") {
        throw new BadRequestException("Submission is locked");
      }
      const entered = await tx.examMark.count({
        where: { examId, subjectId, marks: { not: null } },
      });
      if (entered === 0) {
        throw new BadRequestException("Enter and save the marks before submitting them.");
      }
      const updated = await tx.examSubject.update({
        where: { id: es.id },
        data: {
          submissionStatus: "SUBMITTED",
          submittedAt: new Date(),
        },
      });
      const parentExam = await tx.exam.findFirst({
        where: { id: examId },
        select: { status: true },
      });
      if (parentExam?.status === "DRAFT") {
        await tx.exam.update({
          where: { id: examId },
          data: { status: "OPEN" },
        });
      }
      return updated;
    });
  }

  private async refreshSubmissionStatuses(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    schoolId: string,
    examId: string,
  ) {
    const exam = await tx.exam.findFirst({
      where: { id: examId },
      select: { classId: true, sectionId: true },
    });
    if (!exam) return;

    const studentCount = await tx.student.count({
      where: {
        // A null exam.sectionId means "whole class" (every section), not
        // "only students with no section" — studentInClassWhere treats those
        // two cases differently, so the null must become undefined here.
        ...studentInClassWhere(exam.classId, exam.sectionId ?? undefined),
        status: "ACTIVE",
      },
    });
    if (!studentCount) return;

    const examSubjects = await tx.examSubject.findMany({
      where: { examId },
      select: { id: true, subjectId: true, submissionStatus: true, submittedAt: true },
    });

    // Count entered marks for all subjects in ONE groupBy, then apply status in
    // at most two updateMany calls — a per-subject count+update loop here runs
    // 2×N round-trips inside the transaction and times out on a slow pooler.
    const counts = await tx.examMark.groupBy({
      by: ["subjectId"],
      where: { examId, marks: { not: null } },
      _count: { _all: true },
    });
    const countBySubject = new Map(
      counts.map((c) => [c.subjectId, c._count._all]),
    );
    const submittedIds: string[] = [];
    const pendingIds: string[] = [];
    for (const es of examSubjects) {
      const marksCount = countBySubject.get(es.subjectId) ?? 0;
      // A teacher may hand in a sheet with blanks: a child who was away. Every
      // save in the exam comes through here, whoever makes it and whatever the
      // subject, so handing in is only undone when the sheet is empty again.
      const handedIn = es.submittedAt !== null && marksCount > 0;
      if (handedIn && es.submissionStatus === "SUBMITTED") continue;
      if (handedIn || marksCount >= studentCount) submittedIds.push(es.id);
      else pendingIds.push(es.id);
    }
    if (submittedIds.length) {
      await tx.examSubject.updateMany({
        where: { id: { in: submittedIds } },
        data: { submissionStatus: "SUBMITTED" as never, submittedAt: new Date() },
      });
    }
    if (pendingIds.length) {
      await tx.examSubject.updateMany({
        where: { id: { in: pendingIds } },
        data: { submissionStatus: "PENDING" as never, submittedAt: null },
      });
    }
  }

  getMarks(schoolId: string, examId: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.examMark.findMany({
        where: { examId },
        include: {
          student: { select: { id: true, code: true, fullName: true } },
          subject: { select: { id: true, name: true } },
        },
      }),
    );
  }

  /** Active students for an exam's class/section (mark entry roster). */
  async examRoster(
    schoolId: string,
    examId: string,
    userId?: string,
    role?: string,
  ) {
    // Read before the transaction opens: it takes a connection of its own.
    const teacher =
      role === "TEACHER" && userId
        ? await this.teachers.findByUserId(schoolId, userId)
        : null;
    return this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({
        where: { id: examId },
        select: {
          id: true,
          classId: true,
          sectionId: true,
          academicYearId: true,
        },
      });
      if (!exam) throw new NotFoundException("Exam not found");

      if (teacher) {
        const allowed = teacher.assignments.some(
          (a) =>
            a.academicYearId === exam.academicYearId &&
            a.classId === exam.classId &&
            (a.sectionId === null || a.sectionId === exam.sectionId),
        );
        if (!allowed) {
          throw new BadRequestException(
            "You are not assigned to this exam's class and section",
          );
        }
      }

      return this.examStudents(tx, exam);
    });
  }

  /**
   * Load an exam for a marks operation and enforce that the subject belongs to
   * it and (for teachers) that the caller is assigned to teach it.
   */
  private async loadExamSubjectForMarks(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    schoolId: string,
    examId: string,
    subjectId: string,
    userId: string | undefined,
    role: string | undefined,
  ) {
    const exam = await tx.exam.findFirst({
      where: { id: examId },
      include: {
        class: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
        subjects: { include: { subject: { select: { id: true, name: true } } } },
      },
    });
    if (!exam) throw new NotFoundException("Exam not found");
    const examSubject = exam.subjects.find((s) => s.subject.id === subjectId);
    if (!examSubject) {
      throw new BadRequestException("This subject is not part of this exam");
    }
    if (role === "TEACHER" && userId) {
      // Throws ForbiddenException if the teacher isn't assigned this subject
      // for the exam's class/section — prevents marks for unassigned subjects.
      await this.teachers.assertOwnsAssignment(schoolId, userId, {
        classId: exam.classId,
        sectionId: exam.sectionId,
        subjectId,
        academicYearId: exam.academicYearId,
      });
    }
    return { exam, examSubject };
  }

  /**
   * Active students in the exam's class + section, A–Z with
   * each one's S/N — the number the students page and the attendance sheet
   * show, so a teacher entering marks sees the same order and numbers.
   */
  private async examStudents(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    exam: { classId: string; sectionId: string | null },
  ) {
    return inNameOrder(
      await tx.student.findMany({
        where: {
          // Same null-vs-undefined distinction as refreshSubmissionStatuses —
          // a whole-class exam's roster must include every section.
          ...studentInClassWhere(exam.classId, exam.sectionId ?? undefined),
          status: "ACTIVE",
        },
        select: { id: true, code: true, altCode: true, fullName: true },
      }),
    );
  }

  /**
   * The school's printed identity for a PDF: its name, logo, and — when it has
   * switched one on in Settings — its own letterhead banner, so a results sheet
   * looks like every other document the school prints.
   */
  async printBranding(schoolId: string) {
    const school = await this.prisma.school.findFirst({
      where: { id: schoolId },
      select: {
        name: true,
        motto: true,
        logoKey: true,
        resultFooter: true,
        headerImageKey: true,
        headerImageEnabled: true,
        headerImageHeightMm: true,
      },
    });
    const bucket = this.config.get<string>("MINIO_BUCKET") ?? "ekulmis";
    const load = async (key: string | null | undefined) => {
      if (!key) return null;
      try {
        return await this.storage.getObject(bucket, key);
      } catch {
        return null;
      }
    };
    const [logoBuffer, bannerBuffer] = await Promise.all([
      load(school?.logoKey),
      school?.headerImageEnabled ? load(school.headerImageKey) : Promise.resolve(null),
    ]);
    return {
      school,
      logoBuffer,
      bannerBuffer,
      bannerHeightMm: school?.headerImageHeightMm ?? 0,
    };
  }

  /**
   * A printable exam sheet for one exam's class: every student in register
   * order, a blank column per chosen subject (all of the exam's subjects when
   * none are chosen), on the school's letterhead. Teachers write marks on it
   * in the hall and type them in later.
   */
  async examSheetPdf(
    schoolId: string,
    examId: string,
    opts: {
      subjectIds?: string[];
      withTotal?: boolean;
      portrait?: boolean;
      userId?: string;
      role?: string;
      preparedBy?: string;
    },
  ): Promise<{ buffer: Buffer; filename: string }> {
    const teacher =
      opts.role === "TEACHER" && opts.userId
        ? await this.teachers.findByUserId(schoolId, opts.userId)
        : null;
    const { exam, students } = await this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({
        where: { id: examId },
        include: {
          class: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } },
          academicYear: { select: { name: true } },
          subjects: { include: { subject: { select: { id: true, name: true } } } },
        },
      });
      if (!exam) throw new NotFoundException("Exam not found");
      if (teacher) {
        const allowed = teacher.assignments.some(
          (a) =>
            a.academicYearId === exam.academicYearId &&
            a.classId === exam.classId &&
            (a.sectionId === null || a.sectionId === exam.sectionId),
        );
        if (!allowed) {
          throw new BadRequestException("You are not assigned to this exam's class and section");
        }
      }
      return { exam, students: await this.examStudents(tx, exam) };
    });

    const all = exam.subjects.map((s) => s.subject);
    // Chosen by id or by name (the web keeps an exam's subjects by name).
    const wanted = opts.subjectIds?.length
      ? new Set(opts.subjectIds.map((x) => x.trim().toLowerCase()))
      : null;
    const subjects = wanted
      ? all.filter((s) => wanted.has(s.id.toLowerCase()) || wanted.has(s.name.trim().toLowerCase()))
      : all;
    if (subjects.length === 0) {
      throw new BadRequestException("Choose at least one subject of this exam");
    }

    const columns: { key: string; label: string; width?: number }[] = [
      { key: "sn", label: "#", width: 20 },
      { key: "code", label: "Student ID", width: 56 },
      { key: "name", label: "Student Name", width: subjects.length > 8 ? 120 : 140 },
      // The max marks are in the heading, so a subject's column carries just its name.
      ...subjects.map((s) => ({
        key: `s_${s.id}`,
        label: s.name,
        width: Math.max(56, Math.min(90, s.name.length * 6 + 14)),
      })),
      ...(opts.withTotal === false ? [] : [{ key: "total", label: "Total", width: 44 }]),
    ];
    const rows = students.map((st) => ({
      sn: st.serialNo,
      code: st.code,
      name: st.fullName,
    })) as Record<string, string | number>[];

    const { school, logoBuffer, bannerBuffer, bannerHeightMm } =
      await this.printBranding(schoolId);
    const section = exam.section?.name ? ` · Section ${exam.section.name}` : "";
    const buffer = await this.docs.buildBrandedPdfReport({
      schoolName: school?.name,
      logoBuffer,
      bannerBuffer,
      bannerHeightMm,
      title: exam.name,
      headerLines: [
        `${exam.academicYear?.name ?? ""} · ${exam.term} · ${exam.class.name}${section}`,
        `${students.length} student(s) · ${subjects.length} subject(s) · Max marks ${exam.maxMarks}`,
      ],
      columns,
      rows,
      preparedBy: opts.preparedBy,
      signatures: ["Subject Teacher", "Exam Officer", "Principal"],
      rowHeight: 18,
      fitOnePage: true,
      minRowHeight: 11,
      portrait: opts.portrait,
    });
    const safe = `${exam.name}-${exam.class.name}-${exam.section?.name ?? "All"}`
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "");
    return { buffer, filename: `${safe || "exam"}-sheet.pdf` };
  }

  /**
   * Build an .xlsx mark-entry template for one exam + subject. Only students of
   * the exam's class/section appear (A→Z); the header starts at cell A1.
   */
  async marksTemplate(
    schoolId: string,
    examId: string,
    subjectId: string,
    userId?: string,
    role?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const { exam } = await this.loadExamSubjectForMarks(
        tx,
        schoolId,
        examId,
        subjectId,
        userId,
        role,
      );
      const subjectName =
        exam.subjects.find((s) => s.subject.id === subjectId)?.subject.name ??
        "Subject";
      const students = await this.examStudents(tx, exam);
      const existing = await tx.examMark.findMany({
        where: { examId, subjectId },
        select: { studentId: true, marks: true },
      });
      const marksByStudent = new Map(existing.map((m) => [m.studentId, m.marks]));

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Marks");
      ws.columns = [
        { header: "Student ID", key: "code", width: 16 },
        { header: "Student Name", key: "name", width: 30 },
        { header: "Class", key: "class", width: 14 },
        { header: "Section", key: "section", width: 12 },
        { header: "Subject", key: "subject", width: 18 },
        { header: `Marks (max ${exam.maxMarks})`, key: "marks", width: 16 },
      ];
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).eachCell((c) => {
        c.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFEFEFEF" },
        };
      });
      for (const s of students) {
        ws.addRow({
          code: s.code,
          name: s.fullName,
          class: exam.class.name,
          section: exam.section?.name ?? "All",
          subject: subjectName,
          marks: marksByStudent.get(s.id) ?? null,
        });
      }
      // Lock the identity columns so graders only fill the Marks column.
      ws.eachRow((row, n) => {
        if (n === 1) return;
        for (let c = 1; c <= 5; c++) row.getCell(c).protection = { locked: true };
      });

      const arrayBuffer = await wb.xlsx.writeBuffer();
      const safe = `${exam.class.name}-${exam.section?.name ?? "All"}-${subjectName}`
        .replace(/[^a-z0-9]+/gi, "_");
      return {
        buffer: Buffer.from(arrayBuffer),
        filename: `marks-template-${safe}.xlsx`,
      };
    });
  }

  /**
   * Import a completed marks template. Reuses every validation rule (locked
   * exam, subject ownership, max marks, class/section membership) and returns a
   * per-row summary instead of failing the whole batch on the first bad row.
   */
  async importMarks(
    schoolId: string,
    examId: string,
    subjectId: string,
    buffer: Buffer,
    userId?: string,
    role?: string,
  ): Promise<MarksImportSummary> {
    // Parse the workbook outside the DB transaction (CPU-only work).
    const wb = new ExcelJS.Workbook();
    // A file that is not an .xlsx (an old .xls, a CSV, a PDF renamed) is the
    // teacher's to fix, not a server fault: Daarusalaam's import came back
    // as a 500 "Can't find end of central directory".
    try {
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw new BadRequestException(
        "That file could not be opened as an Excel workbook. Save it as .xlsx (Excel Workbook) and upload it again — an older .xls, a .csv or a PDF will not open.",
      );
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BadRequestException("The uploaded file has no sheet");

    // Locate the "Student ID" and "Marks" columns from the header row so
    // manually reordered templates still import correctly.
    const header = ws.getRow(1);
    let idCol = 0;
    let marksCol = 0;
    header.eachCell((cell, col) => {
      const v = String(cell.value ?? "").trim().toLowerCase();
      if (v === "student id" || v === "id") idCol = col;
      if (v.startsWith("marks")) marksCol = col;
    });
    if (!idCol || !marksCol) {
      throw new BadRequestException(
        'Template is missing a "Student ID" or "Marks" column',
      );
    }

    const parsed: { row: number; code: string; raw: unknown }[] = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const code = String(row.getCell(idCol).value ?? "").trim();
      if (!code) return; // blank line
      parsed.push({ row: rowNumber, code, raw: row.getCell(marksCol).value });
    });

    return this.prisma.forTenant(
      schoolId,
      async (tx) => {
        const { exam } = await this.loadExamSubjectForMarks(
          tx,
          schoolId,
          examId,
          subjectId,
          userId,
          role,
        );
        if (teacherMarksBlocked(exam.status, role)) {
          throw new BadRequestException("Exam is locked");
        }

        const students = await this.examStudents(tx, exam);
        // Old IDs are read too (a sheet from before the school changed its ID
        // letters), but never ahead of an ID in use today.
        const byCode = new Map([
          ...students.flatMap((s) =>
            s.altCode ? [[s.altCode.trim().toUpperCase(), s] as const] : [],
          ),
          ...students.map((s) => [s.code.trim().toUpperCase(), s] as const),
        ]);
        const alreadyMarked = new Set(
          (
            await tx.examMark.findMany({
              where: { examId, subjectId, marks: { not: null } },
              select: { studentId: true },
            })
          ).map((m) => m.studentId),
        );

        const summary: MarksImportSummary = {
          total: parsed.length,
          imported: 0,
          updated: 0,
          failed: 0,
          errors: [],
        };

        for (const p of parsed) {
          const student = byCode.get(p.code.toUpperCase());
          if (!student) {
            summary.failed++;
            summary.errors.push({
              row: p.row,
              studentId: p.code,
              message: "Not a student of this class/section",
            });
            continue;
          }
          // Resolve the numeric mark value (Excel cells can be number/formula).
          let value: unknown = p.raw;
          if (value && typeof value === "object" && "result" in value) {
            value = (value as { result: unknown }).result;
          }
          if (value === null || value === undefined || value === "") {
            continue; // no mark supplied — leave unchanged
          }
          const marks = Number(value);
          if (Number.isNaN(marks) || marks < 0) {
            summary.failed++;
            summary.errors.push({
              row: p.row,
              studentId: p.code,
              message: `Invalid marks "${String(value)}"`,
            });
            continue;
          }
          if (marks > exam.maxMarks) {
            summary.failed++;
            summary.errors.push({
              row: p.row,
              studentId: p.code,
              message: `Marks ${marks} exceed the maximum of ${exam.maxMarks}`,
            });
            continue;
          }
          await tx.examMark.upsert({
            where: {
              schoolId_examId_studentId_subjectId: {
                schoolId,
                examId,
                studentId: student.id,
                subjectId,
              },
            },
            create: {
              schoolId,
              examId,
              studentId: student.id,
              subjectId,
              marks,
              enteredByUserId: userId ?? null,
              enteredAt: new Date(),
            },
            update: {
              marks,
              enteredByUserId: userId ?? null,
              enteredAt: new Date(),
            },
          });
          if (alreadyMarked.has(student.id)) summary.updated++;
          else summary.imported++;
        }

        await this.refreshSubmissionStatuses(tx, schoolId, examId);
        // Same as entering marks by hand: an exam with marks is no longer a
        // draft. Left as DRAFT, the Results page — which never lists drafts —
        // hid every mark the import had just saved.
        if (exam.status === "DRAFT" && summary.imported + summary.updated > 0) {
          await tx.exam.update({ where: { id: examId }, data: { status: "OPEN" } });
        }
        return summary;
      },
      { timeout: 60_000, maxWait: 60_000 },
    );
  }

  monitoring(schoolId: string, examId?: string) {
    return this.buildMonitoringRows(schoolId, { examId }).then((rows) =>
      rows.map((r) => ({
        examId: r.examId,
        examName: r.examName,
        className: r.className,
        section: r.section,
        subject: r.subject,
        teacherName: r.teacherName,
        status: r.status,
      })),
    );
  }

  /** Whether an academic year is the one the school is currently running. */
  private async isCurrentYear(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    academicYearId: string,
  ): Promise<boolean> {
    const year = await tx.academicYear.findFirst({
      where: { id: academicYearId },
      select: { isActive: true },
    });
    return year?.isActive ?? true;
  }

  /**
   * How many students a class held *for the exams being looked at*.
   *
   * Counting who sits in the class right now is only right for the current
   * year. Once a school promotes, last year's classes empty out and every past
   * year's results page reports 0 students against exams that plainly have
   * marks in them — the roll moved on, the history did not. So the year
   * decides: the live class while it is still running (a student nobody has
   * marked yet is still in the class), the students who actually sat the exams
   * once it has ended.
   */
  private examRosterCount(
    schoolId: string,
    classId: string,
    examIds: string[],
    /** An open transaction to count in, instead of opening another beside it. */
    within?: Prisma.TransactionClient,
  ): Promise<number> {
    const count = async (tx: Prisma.TransactionClient): Promise<number> => {
      const cls = await tx.class.findFirst({
        where: { id: classId },
        select: { academicYear: { select: { isActive: true } } },
      });
      if (cls?.academicYear.isActive ?? true) {
        return tx.student.count({
          where: { ...studentInClassWhere(classId), status: "ACTIVE" },
        });
      }
      if (examIds.length === 0) return 0;
      const sat = await tx.examMark.findMany({
        where: { examId: { in: examIds } },
        distinct: ["studentId"],
        select: { studentId: true },
      });
      return sat.length;
    };
    return within ? count(within) : this.prisma.forTenant(schoolId, count);
  }

  /** Class-level monitoring overview — one row per class. */
  async monitoringClassesOverview(
    schoolId: string,
    academicYearId?: string,
    examId?: string,
  ) {
    const rows = await this.buildMonitoringRows(schoolId, {
      examId,
      academicYearId,
    });
    const byClass = new Map<
      string,
      {
        classId: string;
        className: string;
        sections: Set<string>;
        subjects: Set<string>;
        examIds: Set<string>;
        submitted: number;
        pending: number;
      }
    >();

    for (const row of rows) {
      let entry = byClass.get(row.classId);
      if (!entry) {
        entry = {
          classId: row.classId,
          className: row.className,
          sections: new Set(),
          subjects: new Set(),
          examIds: new Set(),
          submitted: 0,
          pending: 0,
        };
        byClass.set(row.classId, entry);
      }
      if (row.sectionId) entry.sections.add(row.sectionId);
      entry.subjects.add(row.subjectId);
      entry.examIds.add(row.examId);
      if (row.status === "SUBMITTED" || row.status === "LOCKED") {
        entry.submitted += 1;
      } else {
        entry.pending += 1;
      }
    }

    const result = [];
    for (const entry of byClass.values()) {
      const [studentCount, sectionCount] = await Promise.all([
        this.examRosterCount(schoolId, entry.classId, [...entry.examIds]),
        this.prisma.forTenant(schoolId, (tx) =>
          tx.section.count({ where: { classId: entry.classId } }),
        ),
      ]);
      const totalSubjects = entry.subjects.size;
      const submitted = entry.submitted;
      const pending = entry.pending;
      result.push({
        classId: entry.classId,
        className: entry.className,
        sectionCount: sectionCount || entry.sections.size || 1,
        studentCount,
        subjectCount: totalSubjects,
        submitted,
        pending,
        status:
          totalSubjects > 0 && pending === 0 ? "Complete" : "In Progress",
      });
    }

    return result.sort((a, b) => compareNames(a.className, b.className));
  }

  /** Subject-level monitoring for one class with optional section filter. */
  async monitoringClassDetail(
    schoolId: string,
    classId: string,
    opts: { academicYearId?: string; examId?: string; sectionId?: string },
  ) {
    const { examId, sectionId } = opts;
    const rows = await this.buildMonitoringRows(schoolId, {
      examId:
        examId && sectionId
          ? await this.prisma.forTenant(schoolId, (tx) =>
              this.examForSection(tx, examId, sectionId),
            )
          : examId,
      academicYearId: opts.academicYearId,
      classId,
      sectionId: opts.sectionId,
    });

    const sections = await this.prisma.forTenant(schoolId, (tx) =>
      tx.section.findMany({
        where: { classId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
    );

    const submitted = rows.filter(
      (r) => r.status === "SUBMITTED" || r.status === "LOCKED",
    ).length;
    const pending = rows.filter((r) => r.status === "PENDING").length;
    const total = rows.length;

    return {
      summary: {
        totalSubjects: total,
        submittedSubjects: submitted,
        pendingSubjects: pending,
        completionPercent: total ? Math.round((submitted / total) * 100) : 0,
      },
      sections,
      subjects: rows.map((r) => ({
        examId: r.examId,
        examName: r.examName,
        examSubjectId: r.examSubjectId,
        subjectId: r.subjectId,
        subject: r.subject,
        teacherId: r.teacherId,
        teacherName: r.teacherName ?? "Unassigned",
        className: r.className,
        section: r.section ?? "All",
        sectionId: r.sectionId,
        submissionStatus: r.status,
        submittedAt: r.submittedAt,
      })),
    };
  }

  /** Notify assigned teacher about a pending submission. */
  async sendSubmissionReminder(
    schoolId: string,
    examId: string,
    subjectId: string,
    opts: { sms?: boolean; email?: boolean },
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    const row = (
      await this.buildMonitoringRows(schoolId, { examId, subjectId })
    )[0];
    if (!row) throw new NotFoundException("Exam subject not found");
    if (row.status !== "PENDING") {
      throw new BadRequestException("Only pending submissions can be reminded.");
    }
    if (!row.teacherUserId) {
      throw new BadRequestException("No teacher assigned to this subject.");
    }

    const title = "Exam marks submission reminder";
    const body = `Please submit marks for ${row.subject} — ${row.examName} (${row.className}${row.section ? ` · ${row.section}` : ""}).`;

    await this.notifications.create(schoolId, {
      title,
      body,
      type: "EXAM_REMINDER",
      userId: row.teacherUserId,
    });

    // A school can switch these channels off in Settings → Notifications;
    // asking for a reminder by a channel it disabled sends nothing.
    const notifyPolicy = await this.notifications.policyFor(schoolId);

    let smsSent = false;
    if (opts.sms && notifyPolicy.sms && row.teacherId) {
      const teacher = await this.prisma.forTenant(schoolId, (tx) =>
        tx.teacher.findFirst({
          where: { id: row.teacherId! },
          select: { phone: true, fullName: true },
        }),
      );
      if (teacher?.phone) {
        try {
          const school = await this.prisma.school.findFirst({
            where: { id: schoolId },
            select: { name: true },
          });
          await this.sms.sendDirect(schoolId, actor?.userId, {
            category: "EXAM_ANNOUNCEMENT",
            body: `${school?.name ?? "School"}: Please submit ${row.subject} marks for ${row.examName} (${row.className}).`,
            recipients: [
              {
                phone: teacher.phone,
                name: teacher.fullName,
                type: "TEACHER",
                refId: row.teacherId!,
              },
            ],
          });
          smsSent = true;
        } catch {
          /* SMS optional — in-app reminder still delivered */
        }
      }
    }

    let emailSent = false;
    if (opts.email && notifyPolicy.email && row.teacherId) {
      const teacher = await this.prisma.forTenant(schoolId, (tx) =>
        tx.teacher.findFirst({
          where: { id: row.teacherId! },
          select: { email: true },
        }),
      );
      if (teacher?.email) {
        await this.notifications.create(schoolId, {
          title: `[Email] ${title}`,
          body: `${body}\n\nSent to: ${teacher.email}`,
          type: "EXAM_REMINDER_EMAIL",
          userId: row.teacherUserId,
        });
        emailSent = true;
      }
    }

    await this.recordExamAudit(schoolId, actor, "EXAM_REMINDER_SENT", examId, {
      subjectId,
      subject: row.subject,
      teacherName: row.teacherName,
      sms: smsSent,
      email: emailSent,
    });

    return {
      success: true,
      channels: {
        inApp: true,
        sms: smsSent,
        email: emailSent,
      },
      teacherName: row.teacherName,
    };
  }

  /** Class-level result management overview. */
  async resultsClassesOverview(schoolId: string, academicYearId?: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      // Must match the status filter classResultsMatrix/classResultsMatrixCombined
      // use to actually serve results — otherwise this overview offers an exam
      // (or a "Combined" group) that those endpoints then find nothing for and
      // reject with a 400, because every exam in it is still DRAFT.
      const exams = await tx.exam.findMany({
        where: {
          ...(academicYearId ? { academicYearId } : {}),
          status: { notIn: ["DRAFT", "ARCHIVED"] },
        },
        include: {
          class: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } },
          examGroup: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
      });

      // How many marks each exam actually carries. One grouped query rather
      // than one per exam — the pooler is slow enough that a loop here would
      // be felt on a school with a term's worth of exams.
      //
      // This exists because two exams in one class can share a name: a school
      // created a September test with the same title as an August one that was
      // already marked and published, and the results screen — which simply
      // took the newest — opened the empty one. To them the completed exam had
      // vanished. It had not; nothing on the screen said which was which.
      const markCounts = exams.length
        ? await tx.examMark.groupBy({
            by: ["examId"],
            where: { examId: { in: exams.map((e) => e.id) }, marks: { not: null } },
            _count: { _all: true },
          })
        : [];
      const marksOf = new Map(markCounts.map((m) => [m.examId, m._count._all]));

      const byClass = new Map<
        string,
        {
          classId: string;
          className: string;
          sectionIds: Set<string>;
          exams: typeof exams;
        }
      >();

      for (const exam of exams) {
        let entry = byClass.get(exam.classId);
        if (!entry) {
          entry = {
            classId: exam.classId,
            className: exam.class.name,
            sectionIds: new Set(),
            exams: [],
          };
          byClass.set(exam.classId, entry);
        }
        if (exam.sectionId) entry.sectionIds.add(exam.sectionId);
        entry.exams.push(exam);
      }

      const result = [];
      for (const entry of byClass.values()) {
        // See examRosterCount: the live class while the year is running, the
        // students who sat the exams once it has ended.
        const [studentCount, sectionCount] = await Promise.all([
          this.examRosterCount(
            schoolId,
            entry.classId,
            entry.exams.map((e) => e.id),
            tx,
          ),
          tx.section.count({ where: { classId: entry.classId } }),
        ]);
        const published = entry.exams.some((e) => e.status === "PUBLISHED");
        const teacherLocked = entry.exams.some(
          (e) => e.status === "LOCKED" || e.status === "PUBLISHED",
        );
        result.push({
          classId: entry.classId,
          className: entry.className,
          sectionCount: sectionCount || entry.sectionIds.size || 1,
          studentCount,
          published,
          teacherLocked,
          studentPortalOpen: published,
          examCount: entry.exams.length,
          exams: entry.exams
            .map((e) => ({
              id: e.id,
              name: e.name,
              status: e.status,
              section: e.section?.name ?? null,
              examGroupId: e.examGroupId,
              examGroupName: e.examGroup?.name ?? null,
              startDate: e.startDate,
              marksEntered: marksOf.get(e.id) ?? 0,
            }))
            // Exams that have been marked come first, newest among them. An
            // empty exam created this morning is almost never what someone
            // opening "Results" came to look at.
            .sort((a, b) => {
              if ((a.marksEntered > 0) !== (b.marksEntered > 0)) {
                return a.marksEntered > 0 ? -1 : 1;
              }
              return 0;
            }),
        });
      }

      return result.sort((a, b) => compareNames(a.className, b.className));
    });
  }

  /**
   * The exam that holds a section's marks.
   *
   * A test given to five sections is five exams with one name. Asking for
   * section B while section A's exam is the one open used to answer with B's
   * students against A's marks: a blank sheet, as if the teacher had handed
   * nothing in, and one that saved B's marks into A's exam when typed over.
   */
  private async examForSection(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    examId: string,
    sectionId?: string,
  ): Promise<string> {
    if (!sectionId) return examId;
    const exam = await tx.exam.findFirst({
      where: { id: examId },
      select: { name: true, term: true, classId: true, sectionId: true, startDate: true },
    });
    // An exam of the whole class holds every section's marks itself.
    if (!exam || !exam.sectionId || exam.sectionId === sectionId) return examId;
    const others = await tx.exam.findMany({
      where: {
        classId: exam.classId,
        name: { equals: exam.name, mode: "insensitive" },
        status: { notIn: ["DRAFT", "ARCHIVED"] },
        OR: [{ sectionId }, { sectionId: null }],
      },
      select: { id: true, sectionId: true, term: true, startDate: true },
    });
    const apart = (o: (typeof others)[number]) =>
      Math.abs(o.startDate.getTime() - exam.startDate.getTime());
    others.sort(
      (a, b) =>
        Number(b.sectionId === sectionId) - Number(a.sectionId === sectionId) ||
        Number(b.term === exam.term) - Number(a.term === exam.term) ||
        apart(a) - apart(b),
    );
    if (!others[0]) {
      throw new NotFoundException(
        `"${exam.name}" was not set for that section. Choose another exam.`,
      );
    }
    return others[0].id;
  }

  /** Student result matrix for one class + exam (+ optional section). */
  async classResultsMatrix(
    schoolId: string,
    opts: {
      classId: string;
      examId: string;
      sectionId?: string;
      search?: string;
      sortBy?: string;
      sortDir?: "asc" | "desc";
      /** Open the chosen section's own exam when another section's is named. */
      followSection?: boolean;
    },
  ) {
    const cfg = await this.gradingConfig(schoolId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const examId = opts.followSection
        ? await this.examForSection(tx, opts.examId, opts.sectionId)
        : opts.examId;
      const exam = await tx.exam.findFirst({
        where: { id: examId, classId: opts.classId },
        include: {
          class: { select: { name: true } },
          section: { select: { name: true } },
          academicYear: { select: { id: true, name: true } },
          subjects: {
            include: { subject: { select: { id: true, name: true } } },
            orderBy: { subject: { name: "asc" } },
          },
        },
      });
      if (!exam) throw new NotFoundException("Exam not found for this class");

      const sectionFilter = opts.sectionId ?? exam.sectionId ?? undefined;

      const marks = await tx.examMark.findMany({
        where: { examId: exam.id },
      });

      // Whose sheet this is depends on the exam's year, not on whether marks
      // have been entered. In the current year the roll is the class as it
      // stands, so a student nobody has marked yet still appears with their
      // subjects blank — which is the whole point of the missing-marks column.
      // In a year that has ended the class has been refilled by the one below,
      // so the sheet belongs to whoever actually sat the exam.
      const currentYear = await this.isCurrentYear(tx, exam.academicYear.id);
      const satIds = [...new Set(marks.map((m) => m.studentId))];
      const students = await tx.student.findMany({
        where: currentYear
          ? {
              classId: opts.classId,
              ...(sectionFilter ? { sectionId: sectionFilter } : {}),
              status: "ACTIVE",
            }
          : { id: { in: satIds } },
        select: { id: true, code: true, fullName: true, sectionId: true },
        orderBy: { fullName: "asc" },
      });
      const markMap = new Map(
        marks.map((m) => [`${m.studentId}_${m.subjectId}`, m.marks]),
      );

      const subjectCols = exam.subjects.map((es) => ({
        subjectId: es.subjectId,
        name: es.subject.name,
      }));

      let rows = examRows(students, subjectCols, exam.maxMarks, markMap, cfg);

      // Class position by total, over the whole class or section — searching
      // for one student must not make them 1st.
      const positionOf = classPositions(rows);
      const q = opts.search?.trim().toLowerCase();
      if (q) {
        rows = rows.filter(
          (r) =>
            r.studentCode.toLowerCase().includes(q) ||
            r.studentName.toLowerCase().includes(q),
        );
      }

      const dir = opts.sortDir === "desc" ? -1 : 1;
      const sortBy = opts.sortBy ?? "name";
      rows.sort((a, b) => {
        switch (sortBy) {
          case "rank":
            // 1st first when ascending; ties keep A→Z order.
            return (
              ((positionOf.get(a.studentId) ?? 0) - (positionOf.get(b.studentId) ?? 0)) * dir ||
              compareNames(a.studentName, b.studentName)
            );
          case "total":
            return (a.totalObtained - b.totalObtained) * dir;
          case "average":
            return (a.average - b.average) * dir;
          case "grade":
            return a.grade.localeCompare(b.grade) * dir;
          case "name":
          default:
            return (
              (compareNames(a.studentName, b.studentName) ||
                compareNames(a.studentCode, b.studentCode)) * dir
            );
        }
      });

      const completed = rows.filter((r) => r.complete).length;
      const incomplete = rows.length - completed;

      return {
        exam: {
          id: exam.id,
          name: exam.name,
          status: exam.status,
          maxMarks: exam.maxMarks,
          className: exam.class.name,
          sectionName: exam.section?.name ?? null,
          academicYear: exam.academicYear.name,
          teacherLocked: exam.status === "LOCKED" || exam.status === "PUBLISHED",
          studentPortalOpen: exam.status === "PUBLISHED",
        },
        subjects: subjectCols,
        summary: {
          totalStudents: rows.length,
          completed,
          incomplete,
          completionPercent: rows.length
            ? Math.round((completed / rows.length) * 100)
            : 0,
        },
        rows: rows.map((r) => ({ ...r, position: positionOf.get(r.studentId) ?? 0 })),
      };
    });
  }

  /**
   * Same shape as classResultsMatrix, but instead of one exam it weighs
   * together several exams into one combined picture. Pass `examGroupId` to
   * scope this to exactly that Exam Group's terms (the "All Terms
   * (Combined)" option in a report's term selector) — the mandatory,
   * weight-configured behaviour. Omit it and every non-draft exam the class
   * has is combined instead, for schools that haven't set up a group.
   * Subject marks come out as a 0-100 weighted percentage (exams can have
   * different maxMarks), not raw marks.
   */
  async classResultsMatrixCombined(
    schoolId: string,
    opts: {
      classId: string;
      examGroupId?: string;
      sectionId?: string;
      search?: string;
      sortBy?: string;
      sortDir?: "asc" | "desc";
    },
  ) {
    const cfg = await this.gradingConfig(schoolId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const cls = await tx.class.findFirst({
        where: { id: opts.classId },
        include: { academicYear: { select: { name: true } } },
      });
      if (!cls) throw new NotFoundException("Class not found");

      const exams = await tx.exam.findMany({
        where: {
          classId: opts.classId,
          status: { notIn: ["DRAFT", "ARCHIVED"] },
          ...(opts.examGroupId ? { examGroupId: opts.examGroupId } : {}),
        },
        include: {
          section: { select: { name: true } },
          subjects: { include: { subject: { select: { id: true, name: true } } } },
        },
      });
      if (exams.length === 0) {
        throw new BadRequestException("No exams found for this class.");
      }

      const sectionFilter = opts.sectionId ?? undefined;

      const marks = await tx.examMark.findMany({
        where: { examId: { in: exams.map((e) => e.id) } },
      });

      // Same rule as classResultsMatrix: the live class for a year still
      // running, the students who sat the exams for one that has ended.
      const currentYear = await this.isCurrentYear(tx, cls.academicYearId);
      const satIds = [...new Set(marks.map((m) => m.studentId))];
      const students = await tx.student.findMany({
        where: currentYear
          ? {
              classId: opts.classId,
              ...(sectionFilter ? { sectionId: sectionFilter } : {}),
              status: "ACTIVE",
            }
          : { id: { in: satIds } },
        select: { id: true, code: true, fullName: true },
        orderBy: { fullName: "asc" },
      });
      const markMap = new Map(
        marks.map((m) => [`${m.examId}_${m.studentId}_${m.subjectId}`, m.marks]),
      );

      const subjectNames = [
        ...new Set(exams.flatMap((e) => e.subjects.map((es) => es.subject.name))),
      ].sort(compareNames);
      const subjectCols = subjectNames.map((name, i) => ({
        subjectId: `combined-${i}`,
        name,
      }));

      let rows = combinedRows(students, subjectCols, exams, markMap, cfg);

      // Class position by total, over the whole class or section — searching
      // for one student must not make them 1st.
      const positionOf = classPositions(rows);
      const q = opts.search?.trim().toLowerCase();
      if (q) {
        rows = rows.filter(
          (r) =>
            r.studentCode.toLowerCase().includes(q) ||
            r.studentName.toLowerCase().includes(q),
        );
      }

      const dir = opts.sortDir === "desc" ? -1 : 1;
      const sortBy = opts.sortBy ?? "name";
      rows.sort((a, b) => {
        switch (sortBy) {
          case "rank":
            // 1st first when ascending; ties keep A→Z order.
            return (
              ((positionOf.get(a.studentId) ?? 0) - (positionOf.get(b.studentId) ?? 0)) * dir ||
              compareNames(a.studentName, b.studentName)
            );
          case "total":
            return (a.totalObtained - b.totalObtained) * dir;
          case "average":
            return (a.average - b.average) * dir;
          case "grade":
            return a.grade.localeCompare(b.grade) * dir;
          case "name":
          default:
            return (
              (compareNames(a.studentName, b.studentName) ||
                compareNames(a.studentCode, b.studentCode)) * dir
            );
        }
      });

      const completed = rows.filter((r) => r.complete).length;
      const incomplete = rows.length - completed;
      const sectionNames = [...new Set(exams.map((e) => e.section?.name).filter(Boolean))];

      return {
        exam: {
          id: "combined",
          name: "All Terms (Combined)",
          status: "COMBINED",
          maxMarks: 100,
          className: cls.name,
          sectionName: sectionFilter
            ? (exams.find((e) => e.sectionId === sectionFilter)?.section?.name ?? null)
            : sectionNames.length === 1
              ? (sectionNames[0] as string)
              : null,
          academicYear: cls.academicYear.name,
          teacherLocked: true,
          studentPortalOpen: false,
        },
        subjects: subjectCols,
        summary: {
          totalStudents: rows.length,
          completed,
          incomplete,
          completionPercent: rows.length
            ? Math.round((completed / rows.length) * 100)
            : 0,
        },
        rows: rows.map((r) => ({ ...r, position: positionOf.get(r.studentId) ?? 0 })),
      };
    });
  }

  /** Branded PDF export for the "All Terms (Combined)" matrix. */
  async exportClassResultsCombinedPdf(
    schoolId: string,
    opts: {
      classId: string;
      examGroupId?: string;
      sectionId?: string;
      sortBy?: string;
      sortDir?: "asc" | "desc";
    } & ResultSheetOptions,
    preparedBy?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const matrix = await this.classResultsMatrixCombined(schoolId, opts);
    const { school, logoBuffer, bannerBuffer, bannerHeightMm } =
      await this.printBranding(schoolId);

    const columns = [
      { key: "sn", label: "No" },
      { key: "code", label: "Student ID", width: 70 },
      { key: "name", label: "Student Name", width: 120 },
      ...matrix.subjects.map((s) => ({ key: s.subjectId, label: s.name, width: 56 })),
      { key: "total", label: "Combined %", width: 56 },
      { key: "average", label: "Avg", width: 40 },
      { key: "grade", label: "Grade", width: 40 },
      // "Pos" rather than "Position", and no Pass/Fail column (the grade says
      // it): a seven-subject class then fits upright A4, the way schools
      // here print and file a results sheet.
      ...(opts.showPosition === false ? [] : [{ key: "pos", label: "Pos" }]),
    ];

    const rows = sheetRows(matrix.rows, opts).map((r, i) => {
      const row: Record<string, string | number> = {
        sn: i + 1,
        pos: ordinal(r.position),
        code: r.studentCode,
        name: r.studentName,
        total: r.totalObtained,
        average: r.average.toFixed(1),
        grade: r.grade,
        remark: r.remark,
      };
      for (const s of matrix.subjects) {
        row[s.subjectId] = r.subjectMarks[s.subjectId] ?? "—";
      }
      return row;
    });

    const sectionLabel = matrix.exam.sectionName ? ` · Section ${matrix.exam.sectionName}` : "";
    const buffer = await this.docs.buildBrandedPdfReport({
      schoolName: school?.name,
      logoBuffer,
      bannerBuffer,
      bannerHeightMm,
      title: "Combined Term Examination Results",
      portrait: sheetPortrait(opts.orientation),
      headerLines: [
        `${matrix.exam.academicYear} · All Terms (Combined)`,
        `${matrix.exam.className}${sectionLabel}`,
        `Completion: ${matrix.summary.completionPercent}% (${matrix.summary.completed}/${matrix.summary.totalStudents} students)`,
      ],
      columns,
      rows,
      footer: school?.resultFooter ?? undefined,
      preparedBy,
      signatures: ['Class Teacher', 'Principal', 'School Stamp'],
    });

    const filename = `${matrix.exam.className}-combined-results.pdf`
      .replace(/\s+/g, "-")
      .toLowerCase();
    return { buffer, filename };
  }

  /** Branded Excel export for the "All Terms (Combined)" matrix. */
  async exportClassResultsCombinedExcel(
    schoolId: string,
    opts: { classId: string; examGroupId?: string; sectionId?: string },
    preparedBy?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const matrix = await this.classResultsMatrixCombined(schoolId, opts);
    const school = await this.prisma.school.findFirst({
      where: { id: schoolId },
      select: { name: true, resultFooter: true },
    });

    const sectionLabel = matrix.exam.sectionName ? ` · Section ${matrix.exam.sectionName}` : "";
    const columns = [
      { key: "code", label: "Student ID" },
      { key: "name", label: "Student Name" },
      ...matrix.subjects.map((s) => ({ key: s.subjectId, label: s.name })),
      { key: "total", label: "Combined %" },
      { key: "average", label: "Average" },
      { key: "grade", label: "Grade" },
      { key: "remark", label: "Remark" },
    ];

    const rows = matrix.rows.map((r) => {
      const row: Record<string, string | number> = {
        code: r.studentCode,
        name: r.studentName,
        total: r.totalObtained,
        average: r.average.toFixed(1),
        grade: r.grade,
        remark: r.remark,
      };
      for (const s of matrix.subjects) {
        row[s.subjectId] = r.subjectMarks[s.subjectId] ?? "";
      }
      return row;
    });

    const buffer = await this.docs.buildBrandedExcelReport({
      sheetName: "Combined Results",
      headerLines: [
        school?.name ?? "School",
        `${matrix.exam.academicYear} · All Terms (Combined)`,
        `${matrix.exam.className}${sectionLabel}`,
        preparedBy ? `Prepared by: ${preparedBy}` : "",
        `Date: ${new Date().toLocaleDateString()}`,
      ].filter(Boolean),
      columns,
      rows,
    });

    const filename = `${matrix.exam.className}-combined-results.xlsx`
      .replace(/\s+/g, "-")
      .toLowerCase();
    return { buffer, filename };
  }

  private async buildMonitoringRows(
    schoolId: string,
    opts: {
      examId?: string;
      academicYearId?: string;
      classId?: string;
      sectionId?: string;
      subjectId?: string;
    },
  ): Promise<MonitoringDetailRow[]> {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const exams = await tx.exam.findMany({
        where: {
          ...(opts.examId ? { id: opts.examId } : {}),
          ...(opts.academicYearId ? { academicYearId: opts.academicYearId } : {}),
          ...(opts.classId ? { classId: opts.classId } : {}),
          // An exam of the whole class is this section's exam too.
          ...(opts.sectionId
            ? { OR: [{ sectionId: opts.sectionId }, { sectionId: null }] }
            : {}),
          status: { notIn: ["ARCHIVED", "DRAFT"] },
        },
        include: {
          class: { select: { name: true, id: true } },
          section: { select: { name: true, id: true } },
          academicYear: { select: { id: true } },
          subjects: {
            ...(opts.subjectId ? { where: { subjectId: opts.subjectId } } : {}),
            include: {
              subject: { select: { name: true, id: true } },
            },
          },
        },
      });

      const rows: MonitoringDetailRow[] = [];
      for (const exam of exams) {
        for (const sub of exam.subjects) {
          let teacherId: string | null = sub.teacherId;
          let teacherName: string | null = null;
          let teacherUserId: string | null = null;

          if (teacherId) {
            const teacher = await tx.teacher.findFirst({
              where: { id: teacherId },
              select: { fullName: true, userId: true },
            });
            teacherName = teacher?.fullName ?? null;
            teacherUserId = teacher?.userId ?? null;
          }
          if (!teacherName) {
            const assignment = await tx.teacherAssignment.findFirst({
              where: {
                academicYearId: exam.academicYear.id,
                classId: exam.class.id,
                subjectId: sub.subject.id,
                OR: [
                  { sectionId: exam.section?.id ?? null },
                  { sectionId: null },
                ],
              },
              orderBy: { sectionId: "desc" },
              include: {
                teacher: { select: { id: true, fullName: true, userId: true } },
              },
            });
            teacherId = assignment?.teacher.id ?? null;
            teacherName = assignment?.teacher.fullName ?? null;
            teacherUserId = assignment?.teacher.userId ?? null;
          }

          rows.push({
            examId: exam.id,
            examName: exam.name,
            classId: exam.class.id,
            className: exam.class.name,
            sectionId: exam.section?.id ?? null,
            section: exam.section?.name ?? null,
            subjectId: sub.subject.id,
            subject: sub.subject.name,
            examSubjectId: sub.id,
            teacherId,
            teacherName,
            teacherUserId,
            status: sub.submissionStatus,
            submittedAt: sub.submittedAt,
          });
        }
      }
      return rows;
    });
  }

  async blockStudent(schoolId: string, dto: BlockStudentInput, userId?: string) {
    await this.assertToggle(
      schoolId,
      "blockResultFeature",
      "Blocking results is switched off for this school (Settings → Examinations).",
    );
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.blockedStudent.create({
        data: {
          schoolId,
          studentId: dto.studentId,
          examId: dto.examId ?? null,
          academicYearId: dto.academicYearId,
          reason: dto.reason,
          blockedByUserId: userId ?? null,
        },
      }),
    );
  }

  listBlocked(schoolId: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.blockedStudent.findMany({
        include: {
          student: { select: { code: true, fullName: true } },
          exam: { select: { name: true } },
        },
        orderBy: { blockedAt: "desc" },
      }),
    );
  }

  async unblockStudent(schoolId: string, blockId: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const row = await tx.blockedStudent.findFirst({
        where: { id: blockId },
        select: { id: true },
      });
      if (!row) throw new NotFoundException("Block record not found");
      await tx.blockedStudent.delete({ where: { id: blockId } });
      return { success: true };
    });
  }

  async studentResults(schoolId: string, studentId: string, academicYearId?: string) {
    const cfg = await this.gradingConfig(schoolId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const student = await tx.student.findFirst({
        where: { id: studentId },
        include: {
          class: { select: { name: true, academicYearId: true } },
          section: { select: { name: true } },
        },
      });
      if (!student) throw new NotFoundException("Student not found");
      const photoUrl = await this.studentPhotoUrl(student.photoKey);

      const yearId = academicYearId ?? student.class.academicYearId;

      const marks = await tx.examMark.findMany({
        where: { studentId, exam: { academicYearId: yearId, status: "PUBLISHED" } },
      });

      // Asking for an earlier year means asking about the class this student
      // was in then, which is not the one they sit in now — after a promotion
      // `student.classId` points at the new year entirely, so filtering on it
      // returned nothing for every year but the current one. Their own marks
      // name the exams they actually sat. For the year still running the class
      // stays the source, so an exam they have yet to be marked in still shows.
      const currentYear = await this.isCurrentYear(tx, yearId);
      const satExamIds = [...new Set(marks.map((m) => m.examId))];
      const exams = await tx.exam.findMany({
        where: {
          academicYearId: yearId,
          status: "PUBLISHED",
          ...(!currentYear
            ? { id: { in: satExamIds } }
            : {
                classId: student.classId,
                // An exam with no section is scoped to the WHOLE class — every
                // section, including this student's. An exact-match filter here
                // silently hid every whole-class exam from any student who had a
                // real section assigned (the common case), while a sectionless
                // student still matched by accident. Prisma's `in` can't express
                // "or NULL" (SQL IN never matches NULL), hence the explicit OR.
                OR: [{ sectionId: student.sectionId }, { sectionId: null }],
              }),
        },
        include: {
          subjects: { include: { subject: { select: { name: true } } } },
          examGroup: { select: { id: true, name: true } },
        },
      });
      const markMap = new Map(
        marks.map((m) => [`${m.examId}_${m.subjectId}`, m.marks]),
      );

      const termResults = exams.map((exam) => {
        const subjects = exam.subjects.map((es) => {
          const obtained = markMap.get(`${exam.id}_${es.subjectId}`) ?? null;
          return {
            subject: es.subject.name,
            maxMarks: exam.maxMarks,
            marksObtained: obtained,
            grade: obtained !== null ? gradeFromBands((obtained / exam.maxMarks) * 100, cfg.bands) : "—",
          };
        });
        const valid = subjects.filter((s) => s.marksObtained !== null);
        const totalObtained = valid.reduce((s, x) => s + (x.marksObtained ?? 0), 0);
        const totalMax = valid.length * exam.maxMarks;
        const average = totalMax ? (totalObtained / totalMax) * 100 : 0;
        return {
          examId: exam.id,
          examName: exam.name,
          term: exam.term,
          weightPercent: exam.weightPercent,
          examGroupId: exam.examGroupId,
          examGroupName: exam.examGroup?.name ?? null,
          subjects,
          totalObtained,
          totalMax,
          average: Math.round(average * 10) / 10,
          grade: gradeFromBands(average, cfg.bands),
          passed: average >= cfg.passingPercentage,
        };
      });

      const finalAverage =
        termResults.length === 0
          ? 0
          : termResults.reduce((s, t) => s + t.average, 0) / termResults.length;

      return {
        studentId: student.id,
        studentCode: student.code,
        studentName: student.fullName,
        studentPhotoUrl: photoUrl,
        className: student.class.name,
        section: student.section?.name ?? null,
        academicYearId: yearId,
        termResults,
        finalAverage: Math.round(finalAverage * 10) / 10,
        finalGrade: gradeFromBands(finalAverage, cfg.bands),
        passed: finalAverage >= cfg.passingPercentage,
      };
    });
  }

  /**
   * What anyone holding a student's ID may learn: that the school issued it,
   * to whom, and whether they are studying or have graduated. Nothing that
   * reaches the family or the child — no phone, parent, birth date or address.
   */
  async publicVerifyStudent(schoolId: string, code: string) {
    await this.assertToggle(
      schoolId,
      "publicStudentVerification",
      "This school has switched off ID verification.",
    );
    return this.prisma.forTenant(schoolId, async (tx) => {
      const same = { equals: code, mode: "insensitive" as const };
      const select = {
        code: true,
        fullName: true,
        status: true,
        section: { select: { name: true } },
        class: { select: { name: true, academicYear: { select: { name: true } } } },
      } as const;
      // The school's own ID wins over another student's second number.
      const student =
        (await tx.student.findFirst({ where: { code: same }, select })) ??
        (await tx.student.findFirst({ where: { altCode: same }, select }));
      if (!student) throw new NotFoundException("Student not found");
      return {
        studentCode: student.code,
        fullName: student.fullName,
        status: student.status,
        className: student.class.name,
        section: student.section?.name ?? null,
        academicYear: student.class.academicYear.name,
      };
    });
  }

  async publicResultByCode(schoolId: string, code: string, academicYearName?: string) {
    await this.assertToggle(
      schoolId,
      "publicResultPortal",
      "This school has switched off public result lookup.",
    );
    const { studentId, yearId, block } = await this.prisma.forTenant(
      schoolId,
      async (tx) => {
        const student = await tx.student.findFirst({
          where: { ...(await whereStudentCode(tx, code)), status: { in: ["ACTIVE", "GRADUATED"] } },
          select: { id: true },
        });
        if (!student) throw new NotFoundException("Student not found");

        let yearId: string | undefined;
        if (academicYearName) {
          const year = await tx.academicYear.findFirst({
            where: { name: academicYearName },
            select: { id: true },
          });
          yearId = year?.id;
        }

        const block = await tx.blockedStudent.findFirst({
          where: { studentId: student.id },
          orderBy: { blockedAt: "desc" },
          select: { reason: true },
        });

        return { studentId: student.id, yearId, block };
      },
    );

    if (block) {
      return { blocked: true as const, reason: block.reason };
    }
    const result = await this.studentResults(schoolId, studentId, yearId);
    return { blocked: false as const, ...result };
  }

  dashboard(schoolId: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      // "Pending submissions" is meant to read as work the school still owes.
      // Counting every exam_subject regardless of its exam made an archived
      // mistake and an unstarted draft look like outstanding marking: one
      // school archived an accidental exam and its twelve untouched subjects
      // kept showing as pending, so the exam appeared not to have gone away.
      const liveExam: Prisma.ExamWhereInput = {
        status: { notIn: ["ARCHIVED", "DRAFT"] },
      };
      const [total, draft, active, locked, published, groups, pending, completed] =
        await Promise.all([
          tx.exam.count({ where: { status: { not: "ARCHIVED" } } }),
          tx.exam.count({ where: { status: "DRAFT" } }),
          tx.exam.count({
            where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
          }),
          tx.exam.count({ where: { status: "LOCKED" } }),
          tx.exam.count({ where: { status: "PUBLISHED" } }),
          tx.examGroup.count(),
          tx.examSubject.count({
            where: { submissionStatus: "PENDING", exam: liveExam },
          }),
          tx.examSubject.count({
            where: { submissionStatus: "SUBMITTED", exam: liveExam },
          }),
        ]);
      return {
        totalExams: total,
        draftExams: draft,
        activeExams: active,
        lockedExams: locked,
        publishedExams: published,
        examGroups: groups,
        pendingSubmissions: pending,
        completedSubmissions: completed,
        resultPublications: published,
      };
    });
  }

  /**
   * School-wide examination performance for the Reports Center.
   *
   * Counts each student once, not once per exam: every published exam they
   * sat is folded into a single weighted percentage (exams can have different
   * maxMarks and weights), then graded. Everything is derived from three bulk
   * queries and computed in memory — a per-student query loop here would be a
   * few thousand round trips on a real school.
   */
  async reportsOverview(
    schoolId: string,
    academicYearId?: string,
    /** The chosen division's classes; null means the whole school. */
    division: string[] | null = null,
  ) {
    const cfg = await this.gradingConfig(schoolId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const yearWhere = {
        ...(academicYearId ? { academicYearId } : {}),
        ...(division ? { classId: { in: division } } : {}),
      };

      const [totalExams, draftExams, publishedExams, examGroups] =
        await Promise.all([
          tx.exam.count({ where: yearWhere }),
          tx.exam.count({ where: { ...yearWhere, status: "DRAFT" } }),
          tx.exam.count({ where: { ...yearWhere, status: "PUBLISHED" } }),
          tx.examGroup.count(),
        ]);

      const exams = await tx.exam.findMany({
        where: { ...yearWhere, status: "PUBLISHED" },
        include: {
          subjects: { select: { subjectId: true } },
          class: { select: { id: true, name: true } },
        },
      });

      const empty = {
        totalExams,
        draftExams,
        publishedExams,
        examGroups,
        gradedStudents: 0,
        studentsPassed: 0,
        studentsFailed: 0,
        averagePercent: 0,
        passRate: 0,
        gradeDistribution: [] as { grade: string; count: number }[],
        byClass: [] as {
          classId: string;
          className: string;
          gradedStudents: number;
          averagePercent: number;
          passed: number;
          failed: number;
          passRate: number;
        }[],
      };
      if (exams.length === 0) return empty;

      const marks = await tx.examMark.findMany({
        where: { examId: { in: exams.map((e) => e.id) } },
        select: { examId: true, studentId: true, marks: true },
      });
      if (marks.length === 0) return empty;

      const examById = new Map(exams.map((e) => [e.id, e]));

      // studentId -> weighted percentage accumulator
      const acc = new Map<
        string,
        { classId: string; className: string; weighted: number; weight: number }
      >();
      for (const m of marks) {
        if (m.marks == null) continue;
        const exam = examById.get(m.examId);
        if (!exam || exam.maxMarks <= 0) continue;
        const pct = (m.marks / exam.maxMarks) * 100;
        const entry = acc.get(m.studentId) ?? {
          classId: exam.classId,
          className: exam.class.name,
          weighted: 0,
          weight: 0,
        };
        entry.weighted += pct * exam.weightPercent;
        entry.weight += exam.weightPercent;
        acc.set(m.studentId, entry);
      }

      const grades = new Map<string, number>();
      const classAgg = new Map<
        string,
        { className: string; sum: number; n: number; passed: number; failed: number }
      >();
      let sum = 0;
      let passed = 0;

      for (const entry of acc.values()) {
        if (entry.weight <= 0) continue;
        const avg = entry.weighted / entry.weight;
        sum += avg;
        const isPass = avg >= cfg.passingPercentage;
        if (isPass) passed++;

        const g = gradeFromBands(avg, cfg.bands);
        grades.set(g, (grades.get(g) ?? 0) + 1);

        const c = classAgg.get(entry.classId) ?? {
          className: entry.className,
          sum: 0,
          n: 0,
          passed: 0,
          failed: 0,
        };
        c.sum += avg;
        c.n += 1;
        if (isPass) c.passed += 1;
        else c.failed += 1;
        classAgg.set(entry.classId, c);
      }

      const graded = acc.size;
      const round1 = (n: number) => Math.round(n * 10) / 10;

      return {
        totalExams,
        draftExams,
        publishedExams,
        examGroups,
        gradedStudents: graded,
        studentsPassed: passed,
        studentsFailed: graded - passed,
        averagePercent: graded ? round1(sum / graded) : 0,
        passRate: graded ? round1((passed / graded) * 100) : 0,
        gradeDistribution: [...grades.entries()]
          .map(([grade, count]) => ({ grade, count }))
          .sort((a, b) => a.grade.localeCompare(b.grade)),
        byClass: [...classAgg.entries()]
          .map(([classId, c]) => ({
            classId,
            className: c.className,
            gradedStudents: c.n,
            averagePercent: c.n ? round1(c.sum / c.n) : 0,
            passed: c.passed,
            failed: c.failed,
            passRate: c.n ? round1((c.passed / c.n) * 100) : 0,
          }))
          .sort((a, b) => compareNames(a.className, b.className)),
      };
    });
  }

  async transcriptPdf(
    schoolId: string,
    studentId: string,
    academicYearId?: string,
  ): Promise<Buffer> {
    const results = await this.studentResults(schoolId, studentId, academicYearId);
    const rows: Record<string, string | number>[] = [];
    for (const term of results.termResults) {
      for (const sub of term.subjects) {
        rows.push({
          exam: term.examName,
          term: term.term,
          subject: sub.subject,
          marks: sub.marksObtained ?? "—",
          max: sub.maxMarks,
          grade: sub.grade,
        });
      }
    }
    return this.docs.buildPdfReport({
      title: "Academic Transcript",
      subtitle: `${results.studentName} (${results.studentCode}) — ${results.className}${results.section ? ` / ${results.section}` : ""}`,
      columns: [
        { key: "exam", label: "Exam", width: 110 },
        { key: "term", label: "Term", width: 60 },
        { key: "subject", label: "Subject", width: 100 },
        { key: "marks", label: "Marks", width: 50 },
        { key: "max", label: "Max", width: 40 },
        { key: "grade", label: "Grade", width: 50 },
      ],
      rows,
    });
  }

  /** Subjects assigned via TeacherAssignment for a class/section/year. */
  private async assignmentSubjects(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    schoolId: string,
    academicYearId: string,
    classId: string,
    sectionId: string | null,
  ) {
    const assignments = await tx.teacherAssignment.findMany({
      where: {
        schoolId,
        academicYearId,
        classId,
        OR: [
          { sectionId: sectionId ?? null },
          { sectionId: null },
        ],
      },
      include: {
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, fullName: true } },
      },
      orderBy: { sectionId: "desc" },
    });
    const seen = new Set<string>();
    const subjects: {
      subjectId: string;
      subjectName: string;
      teacherId: string | null;
      teacherName: string | null;
    }[] = [];
    for (const a of assignments) {
      if (seen.has(a.subjectId)) continue;
      seen.add(a.subjectId);
      subjects.push({
        subjectId: a.subjectId,
        subjectName: a.subject.name,
        teacherId: a.teacher?.id ?? null,
        teacherName: a.teacher?.fullName ?? null,
      });
    }
    return subjects;
  }

  /** Expand targets and build a creation preview with validation. */
  async previewBulkCreation(schoolId: string, dto: ExamCreationBulkInput) {
    return this.prisma.forTenant(
      schoolId,
      async (tx) => {
      const year = await tx.academicYear.findFirst({
        where: { id: dto.academicYearId },
      });
      if (!year) throw new NotFoundException("Academic year not found");

      const instances: {
        classId: string;
        className: string;
        sectionId: string | null;
        sectionName: string | null;
        studentCount: number;
        subjects: {
          subjectId: string;
          subjectName: string;
          teacherName: string | null;
        }[];
        excludedSubjects: {
          subjectId: string;
          subjectName: string;
          teacherName: string | null;
        }[];
        duplicate: boolean;
        skipped: boolean;
        skipReason?: string;
      }[] = [];

      let totalStudents = 0;
      // Left out for every class, as well as per class.
      const leftOutEverywhere = new Set(dto.excludedSubjectIds ?? []);

      // Batch every lookup up-front. A per-target query loop here runs ~5×N
      // round-trips inside one transaction and expires on a slow pooler once the
      // admin selects many classes/sections ("Could not load preview").
      const classIds = [...new Set(dto.targets.map((t) => t.classId))];
      const sectionIds = [
        ...new Set(
          dto.targets
            .map((t) => t.sectionId)
            .filter((id): id is string => !!id),
        ),
      ];

      const [clsRows, secRows, assignments, studentGroups, existingExams] =
        await Promise.all([
          tx.class.findMany({
            where: { id: { in: classIds } },
            select: { id: true, name: true },
          }),
          sectionIds.length
            ? tx.section.findMany({
                where: { id: { in: sectionIds } },
                select: { id: true, name: true },
              })
            : Promise.resolve([] as { id: string; name: string }[]),
          tx.teacherAssignment.findMany({
            where: {
              academicYearId: dto.academicYearId,
              classId: { in: classIds },
            },
            include: {
              subject: { select: { id: true, name: true } },
              teacher: { select: { id: true, fullName: true } },
            },
            orderBy: { sectionId: "desc" },
          }),
          tx.student.groupBy({
            by: ["classId", "sectionId"],
            where: { status: "ACTIVE", classId: { in: classIds } },
            _count: { _all: true },
          }),
          tx.exam.findMany({
            where: {
              academicYearId: dto.academicYearId,
              name: dto.name,
              term: dto.term,
              classId: { in: classIds },
            },
            select: { classId: true, sectionId: true },
          }),
        ]);

      const classById = new Map(clsRows.map((c) => [c.id, c]));
      const sectionById = new Map(secRows.map((s) => [s.id, s]));

      const sectionCount = new Map<string, number>();
      const classCount = new Map<string, number>();
      for (const g of studentGroups) {
        const n = g._count._all;
        classCount.set(g.classId, (classCount.get(g.classId) ?? 0) + n);
        if (g.sectionId) sectionCount.set(`${g.classId}|${g.sectionId}`, n);
      }

      const assignmentsByClass = new Map<string, typeof assignments>();
      for (const a of assignments) {
        const list = assignmentsByClass.get(a.classId) ?? [];
        list.push(a);
        assignmentsByClass.set(a.classId, list);
      }
      const subjectsFor = (classId: string, sectionId: string | null) => {
        const seen = new Set<string>();
        const out: { subjectId: string; subjectName: string; teacherName: string | null }[] = [];
        for (const a of assignmentsByClass.get(classId) ?? []) {
          if (a.sectionId !== sectionId && a.sectionId !== null) continue;
          if (seen.has(a.subjectId)) continue;
          seen.add(a.subjectId);
          out.push({
            subjectId: a.subjectId,
            subjectName: a.subject.name,
            teacherName: a.teacher?.fullName ?? null,
          });
        }
        return out;
      };

      const existingSet = new Set(
        existingExams.map((e) => `${e.classId}|${e.sectionId ?? ""}`),
      );

      for (const target of dto.targets) {
        const cls = classById.get(target.classId);
        if (!cls) continue;

        const section = target.sectionId
          ? sectionById.get(target.sectionId)
          : null;
        // A subject a teacher is assigned to is still one the school may not
        // examine this time. Left out here, it is never put on the exam, so
        // nobody is asked for marks that will never exist.
        const leftOut = new Set(target.excludedSubjectIds ?? []);
        const assigned = subjectsFor(target.classId, target.sectionId ?? null);
        const isLeftOut = (id: string) => leftOutEverywhere.has(id) || leftOut.has(id);
        const subjects = assigned.filter((x) => !isLeftOut(x.subjectId));
        const excludedSubjects = assigned.filter((x) => isLeftOut(x.subjectId));
        const studentCount = target.sectionId
          ? sectionCount.get(`${target.classId}|${target.sectionId}`) ?? 0
          : classCount.get(target.classId) ?? 0;
        const duplicate = existingSet.has(
          `${target.classId}|${target.sectionId ?? ""}`,
        );

        const skipped = subjects.length === 0;
        instances.push({
          classId: target.classId,
          className: cls.name,
          sectionId: target.sectionId,
          sectionName: section?.name ?? (target.sectionId ? null : "All"),
          studentCount,
          subjects,
          excludedSubjects,
          duplicate,
          skipped,
          skipReason: skipped
            ? assigned.length > 0
              ? "Every subject of this class was left out"
              : "No assigned subjects for this class/section"
            : duplicate
              ? "Duplicate exam already exists for this year and term"
              : undefined,
        });
        if (!skipped && !duplicate) totalStudents += studentCount;
      }

      const creatable = instances.filter((i) => !i.skipped && !i.duplicate);

      return {
        academicYear: year.name,
        name: dto.name,
        examType: dto.examType,
        term: dto.term,
        examGroupId: dto.examGroupId,
        maxMarks: dto.maxMarks,
        weightPercent: dto.weightPercent,
        startDate: dto.startDate,
        endDate: dto.endDate,
        instances,
        creatableCount: creatable.length,
        totalStudents,
        subjectCount: creatable.reduce((n, i) => n + i.subjects.length, 0),
        canCreate: creatable.length > 0,
      };
    },
      { timeout: 120_000, maxWait: 60_000 },
    );
  }

  /** Create exams for many class/section targets; subjects auto-loaded. */
  async createExamsBulk(
    schoolId: string,
    dto: ExamCreationBulkInput,
    userId?: string,
    role?: string,
  ) {
    if (role === "TEACHER") {
      throw new ForbiddenException(
        "Teachers cannot create official school examinations",
      );
    }
    const preview = await this.previewBulkCreation(schoolId, dto);
    if (!preview.canCreate) {
      throw new BadRequestException(
        "No valid exam instances to create. Check subjects and duplicates.",
      );
    }

    const created = [];
    for (const inst of preview.instances) {
      if (inst.skipped || inst.duplicate) continue;

      const exam = await this.createExam(
        schoolId,
        {
          name: dto.name,
          academicYearId: dto.academicYearId,
          examGroupId: dto.examGroupId ?? null,
          examType: dto.examType,
          term: dto.term,
          maxMarks: dto.maxMarks,
          weightPercent: dto.weightPercent,
          startDate: dto.startDate,
          endDate: dto.endDate,
          classId: inst.classId,
          sectionId: inst.sectionId,
          subjectIds: inst.subjects.map((s) => s.subjectId),
        },
        userId,
        role,
      );
      created.push(exam);
    }

    return { created, count: created.length };
  }

  /**
   * Delete an exam. By default only DRAFT exams with no submitted marks can
   * be deleted (everyday, no-confirmation action). `force` bypasses both
   * checks for the Danger Zone bulk-delete, which already gated the action
   * behind a typed "DELETE" confirmation — it cascades to that exam's own
   * ExamSubject/ExamMark/BlockedStudent rows only, never touching Student,
   * Class, or Section records.
   */
  async deleteExam(
    schoolId: string,
    examId: string,
    force = false,
    actor?: Pick<AuthUser, "userId" | "username" | "role">,
  ) {
    // Recorded BEFORE the row goes, because afterwards there is nothing left
    // to describe. Deleting an exam took its subjects, its marks and every
    // trace that it had existed — so when a school later asked what had
    // happened to a term of marking, the honest answer was that the system
    // could not say. It can now.
    const doomed = await this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findFirst({
        where: { id: examId },
        include: {
          class: { select: { name: true } },
          section: { select: { name: true } },
          _count: { select: { marks: true, subjects: true } },
        },
      }),
    );

    return this.prisma.forTenant(schoolId, async (tx) => {
      const exam = await tx.exam.findFirst({
        where: { id: examId },
        include: { _count: { select: { marks: true } } },
      });
      if (!exam) throw new NotFoundException("Exam not found");

      if (!force) {
        if (exam.status !== "DRAFT") {
          throw new BadRequestException(
            "Only draft examinations can be deleted. Archive instead.",
          );
        }
        if (exam._count.marks > 0) {
          throw new BadRequestException(
            "This examination contains submitted marks and cannot be deleted. Please archive the examination instead.",
          );
        }
      }

      await tx.exam
        .delete({ where: { id: examId } })
        .catch(onRecordNotFound("Exam not found"));

      await this.audit.record({
        schoolId,
        userId: actor?.userId ?? null,
        username: actor?.username ?? null,
        role: actor?.role ?? null,
        module: "examinations",
        action: "EXAM_DELETED",
        metadata: {
          examId,
          examName: doomed?.name ?? null,
          className: doomed?.class.name ?? null,
          section: doomed?.section?.name ?? null,
          status: doomed?.status ?? null,
          // The number that matters when somebody asks later.
          marksDeleted: doomed?._count.marks ?? 0,
          subjectsDeleted: doomed?._count.subjects ?? 0,
          forced: force,
        },
      });

      return { success: true };
    });
  }

  /** Branded PDF export for class result matrix. */
  async exportClassResultsPdf(
    schoolId: string,
    opts: {
      classId: string;
      examId: string;
      sectionId?: string;
      search?: string;
      sortBy?: string;
      sortDir?: "asc" | "desc";
    } & ResultSheetOptions,
    preparedBy?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const matrix = await this.classResultsMatrix(schoolId, { ...opts, followSection: true });
    const { school, logoBuffer, bannerBuffer, bannerHeightMm } =
      await this.printBranding(schoolId);

    const columns = [
      { key: "sn", label: "No" },
      { key: "code", label: "Student ID", width: 70 },
      { key: "name", label: "Student Name", width: 120 },
      ...matrix.subjects.map((s) => ({
        key: s.subjectId,
        label: s.name,
        width: 56,
      })),
      { key: "total", label: "Total", width: 48 },
      { key: "average", label: "Avg", width: 40 },
      { key: "grade", label: "Grade", width: 40 },
      // "Pos" rather than "Position", and no Pass/Fail column (the grade says
      // it): a seven-subject class then fits upright A4, the way schools
      // here print and file a results sheet.
      ...(opts.showPosition === false ? [] : [{ key: "pos", label: "Pos" }]),
    ];

    const rows = sheetRows(matrix.rows, opts).map((r, i) => {
      const row: Record<string, string | number> = {
        sn: i + 1,
        pos: ordinal(r.position),
        code: r.studentCode,
        name: r.studentName,
        total: r.totalObtained,
        average: r.average.toFixed(1),
        grade: r.grade,
        remark: r.remark,
      };
      for (const s of matrix.subjects) {
        row[s.subjectId] = r.subjectMarks[s.subjectId] ?? "—";
      }
      return row;
    });

    const sectionLabel = matrix.exam.sectionName
      ? ` · Section ${matrix.exam.sectionName}`
      : "";
    const buffer = await this.docs.buildBrandedPdfReport({
      schoolName: school?.name,
      logoBuffer,
      bannerBuffer,
      bannerHeightMm,
      title: "Class Examination Results",
      portrait: sheetPortrait(opts.orientation),
      headerLines: [
        `${matrix.exam.academicYear} · ${matrix.exam.name}`,
        `${matrix.exam.className}${sectionLabel}`,
        `Completion: ${matrix.summary.completionPercent}% (${matrix.summary.completed}/${matrix.summary.totalStudents} students)`,
      ],
      columns,
      rows,
      footer: school?.resultFooter ?? undefined,
      preparedBy,
      signatures: ['Class Teacher', 'Principal', 'School Stamp'],
    });

    const filename = `${matrix.exam.name}-${matrix.exam.className}-results.pdf`
      .replace(/\s+/g, "-")
      .toLowerCase();
    return { buffer, filename };
  }

  /** Branded Excel export for class result matrix. */
  async exportClassResultsExcel(
    schoolId: string,
    opts: {
      classId: string;
      examId: string;
      sectionId?: string;
      search?: string;
      sortBy?: string;
      sortDir?: "asc" | "desc";
    },
    preparedBy?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const matrix = await this.classResultsMatrix(schoolId, { ...opts, followSection: true });
    const school = await this.prisma.school.findFirst({
      where: { id: schoolId },
      select: { name: true, resultFooter: true },
    });

    const sectionLabel = matrix.exam.sectionName
      ? ` · Section ${matrix.exam.sectionName}`
      : "";
    const columns = [
      { key: "code", label: "Student ID" },
      { key: "name", label: "Student Name" },
      ...matrix.subjects.map((s) => ({ key: s.subjectId, label: s.name })),
      { key: "total", label: "Total" },
      { key: "average", label: "Average" },
      { key: "grade", label: "Grade" },
      { key: "remark", label: "Remark" },
    ];

    const rows = matrix.rows.map((r) => {
      const row: Record<string, string | number> = {
        code: r.studentCode,
        name: r.studentName,
        total: r.totalObtained,
        average: r.average.toFixed(1),
        grade: r.grade,
        remark: r.remark,
      };
      for (const s of matrix.subjects) {
        row[s.subjectId] = r.subjectMarks[s.subjectId] ?? "";
      }
      return row;
    });

    const buffer = await this.docs.buildBrandedExcelReport({
      sheetName: "Results",
      headerLines: [
        school?.name ?? "School",
        `${matrix.exam.academicYear} · ${matrix.exam.name}`,
        `${matrix.exam.className}${sectionLabel}`,
        preparedBy ? `Prepared by: ${preparedBy}` : "",
        `Date: ${new Date().toLocaleDateString()}`,
      ].filter(Boolean),
      columns,
      rows,
    });

    const filename = `${matrix.exam.name}-${matrix.exam.className}-results.xlsx`
      .replace(/\s+/g, "-")
      .toLowerCase();
    return { buffer, filename };
  }

  private async recordExamAudit(
    schoolId: string,
    actor: Pick<AuthUser, "userId" | "username" | "role"> | undefined,
    action: string,
    examId: string,
    extra?: Record<string, unknown>,
  ) {
    const exam = await this.prisma.forTenant(schoolId, (tx) =>
      tx.exam.findFirst({
        where: { id: examId },
        include: {
          class: { select: { name: true } },
          section: { select: { name: true } },
        },
      }),
    );
    await this.audit.record({
      schoolId,
      userId: actor?.userId ?? null,
      username: actor?.username ?? null,
      role: actor?.role ?? null,
      module: "examinations",
      action,
      metadata: {
        examId,
        examName: exam?.name,
        className: exam?.class.name,
        section: exam?.section?.name ?? null,
        ...extra,
      },
    });
  }
}

/** What a printed results sheet shows, as the results page chose it. */
export interface ResultSheetOptions {
  /** Only the students placed this high (ties included); absent = everyone. */
  top?: number;
  /** Print the class position column (default yes). */
  showPosition?: boolean;
  /** absent = whichever the columns need (portrait whenever it fits). */
  orientation?: "portrait" | "landscape";
}

/**
 * Class positions by total marks, highest first; equal totals share a place
 * (1, 2, 2, 4), which is how schools here write a results sheet.
 */
export function classPositions(
  rows: { studentId: string; totalObtained: number }[],
): Map<string, number> {
  const ordered = [...rows].sort((a, b) => b.totalObtained - a.totalObtained);
  const out = new Map<string, number>();
  let place = 0;
  let prev: number | null = null;
  ordered.forEach((r, i) => {
    if (prev === null || r.totalObtained !== prev) place = i + 1;
    out.set(r.studentId, place);
    prev = r.totalObtained;
  });
  return out;
}

function sheetRows<T extends { position: number }>(rows: T[], opts: ResultSheetOptions): T[] {
  const top = opts.top && opts.top > 0 ? opts.top : 0;
  return top ? rows.filter((r) => r.position > 0 && r.position <= top) : rows;
}

function sheetPortrait(o: ResultSheetOptions["orientation"]): boolean | undefined {
  return o === "portrait" ? true : o === "landscape" ? false : undefined;
}

/** 1 → "1st", 22 → "22nd"; 0 (no marks) → "—". */
export function ordinal(n: number): string {
  if (!n) return "—";
  const t = n % 100;
  const suf = t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suf}`;
}
