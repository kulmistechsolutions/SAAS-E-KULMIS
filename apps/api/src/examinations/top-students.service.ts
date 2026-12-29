import { Injectable } from "@nestjs/common";
import { compareNames } from "../common/names";
import { PrismaService } from "../prisma/prisma.service";
import { ExaminationsService, classPositions } from "./examinations.service";
import { combinedRows, examRows, type ResultRow } from "./result-rows";

/** A page shows ten; the reader narrows it from there. */
const TOP = 10;

export interface TopStudent {
  studentId: string;
  code: string;
  name: string;
  hasPhoto: boolean;
  position: number;
  total: number;
  totalMax: number;
  average: number;
  grade: string;
  /** Subjects with no mark yet: the place may still change. */
  missing: number;
}

export interface TopGroup {
  classId: string;
  className: string;
  sectionId: string | null;
  sectionName: string | null;
  /** Students with at least one mark. */
  ranked: number;
  students: TopStudent[];
}

export interface TopStudents {
  exams: { key: string; name: string; term: string; combined: boolean }[];
  /** The exam the groups are from; "" when no exam has marks yet. */
  exam: string;
  groups: TopGroup[];
}

/**
 * The first ten of every class (or every section), for one exam or for all the
 * exams of a group weighed together.
 *
 * Places are the results sheet's own: the same rows, ranked the same way.
 * Everything is read in one go for the whole school rather than class by class.
 */
@Injectable()
export class TopStudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly results: ExaminationsService,
  ) {}

  async top(
    schoolId: string,
    opts: { academicYearId: string; divisionId?: string; exam?: string; by?: "class" | "section" },
  ): Promise<TopStudents> {
    const cfg = await this.results.gradingConfig(schoolId);
    return this.prisma.forTenant(schoolId, async (tx) => {
      const all = await tx.exam.findMany({
        where: {
          schoolId,
          academicYearId: opts.academicYearId,
          status: { notIn: ["DRAFT", "ARCHIVED"] },
          ...(opts.divisionId ? { class: { divisionId: opts.divisionId } } : {}),
        },
        select: {
          id: true,
          name: true,
          term: true,
          maxMarks: true,
          weightPercent: true,
          classId: true,
          sectionId: true,
          examGroupId: true,
          class: { select: { name: true } },
          examGroup: { select: { name: true } },
          academicYear: { select: { isActive: true } },
          subjects: { select: { subjectId: true, subject: { select: { name: true } } } },
        },
        orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
      });
      const counted = all.length
        ? await tx.examMark.groupBy({
            by: ["examId"],
            where: { schoolId, examId: { in: all.map((e) => e.id) }, marks: { not: null } },
            _count: { _all: true },
          })
        : [];
      const marksIn = new Map(counted.map((c) => [c.examId, c._count._all]));
      const exams = all.filter((e) => marksIn.has(e.id));

      // The same exam is made once per class; here it is one choice.
      const oneKey = (e: (typeof exams)[number]) => `exam:${e.name}|${e.term}`;
      const choices = new Map<string, TopStudents["exams"][number]>();
      for (const e of exams) {
        const key = oneKey(e);
        if (!choices.has(key)) choices.set(key, { key, name: e.name, term: e.term, combined: false });
      }
      for (const e of exams) {
        if (!e.examGroupId || !e.examGroup) continue;
        const key = `group:${e.examGroupId}`;
        const inGroup = new Set(exams.filter((x) => x.examGroupId === e.examGroupId).map(oneKey));
        // A group of one exam says nothing the exam itself does not.
        if (inGroup.size > 1) choices.set(key, { key, name: e.examGroup.name, term: "", combined: true });
      }
      const list = [...choices.values()];
      const chosen = choices.get(opts.exam ?? "") ?? list[0];
      if (!chosen) return { exams: list, exam: "", groups: [] };

      const used = exams.filter((e) =>
        chosen.combined ? `group:${e.examGroupId}` === chosen.key : oneKey(e) === chosen.key,
      );
      const marks = await tx.examMark.findMany({
        where: { schoolId, examId: { in: used.map((e) => e.id) }, marks: { not: null } },
        select: { examId: true, studentId: true, subjectId: true, marks: true },
      });
      // The class as it stands while the year runs; in a year that has ended
      // the class has been refilled, so it is whoever sat the exam.
      const running = used[0]!.academicYear.isActive;
      const students = await tx.student.findMany({
        where: running
          ? { schoolId, classId: { in: [...new Set(used.map((e) => e.classId))] }, status: "ACTIVE" }
          : { schoolId, id: { in: [...new Set(marks.map((m) => m.studentId))] } },
        select: {
          id: true,
          code: true,
          fullName: true,
          classId: true,
          sectionId: true,
          photoKey: true,
        },
      });
      const sections = await tx.section.findMany({
        where: { schoolId, classId: { in: [...new Set(used.map((e) => e.classId))] } },
        select: { id: true, name: true },
      });

      const sectionName = new Map(sections.map((s) => [s.id, s.name]));
      const markOf = new Map(marks.map((m) => [`${m.examId}_${m.studentId}_${m.subjectId}`, m.marks]));
      const sat = new Map<string, Set<string>>();
      for (const m of marks) {
        const who = sat.get(m.examId) ?? new Set<string>();
        sat.set(m.examId, who.add(m.studentId));
      }
      type Student = (typeof students)[number];
      const studentOf = new Map(students.map((s) => [s.id, s]));

      const groups: TopGroup[] = [];
      for (const classId of new Set(used.map((e) => e.classId))) {
        const own = used.filter((e) => e.classId === classId);
        const rows = new Map<string, { row: ResultRow; sectionId: string | null }>();
        const add = (r: ResultRow[], examSection: string | null) => {
          for (const row of r) {
            if (row.totalObtained <= 0 || rows.has(row.studentId)) continue;
            // Which section somebody sat in is only known while they are in it.
            const now = running ? (studentOf.get(row.studentId)?.sectionId ?? null) : null;
            rows.set(row.studentId, { row, sectionId: examSection ?? now });
          }
        };
        const inExam = (s: Student, e: (typeof own)[number]) =>
          running
            ? s.classId === classId && (!e.sectionId || s.sectionId === e.sectionId)
            : !!sat.get(e.id)?.has(s.id);

        if (chosen.combined) {
          const names = [...new Set(own.flatMap((e) => e.subjects.map((s) => s.subject.name)))];
          const roll = students.filter((s) => own.some((e) => inExam(s, e)));
          add(combinedRows(roll, names.map((name) => ({ subjectId: name, name })), own, markOf, cfg), null);
        } else {
          // An exam made for a section comes before one made for the class, and
          // of two with one name the one that was actually marked comes first.
          const order = [...own].sort(
            (a, b) =>
              Number(!a.sectionId) - Number(!b.sectionId) || marksIn.get(b.id)! - marksIn.get(a.id)!,
          );
          for (const e of order) {
            const mine = new Map<string, number | null>();
            const roll = students.filter((s) => inExam(s, e));
            for (const s of roll)
              for (const x of e.subjects)
                mine.set(`${s.id}_${x.subjectId}`, markOf.get(`${e.id}_${s.id}_${x.subjectId}`) ?? null);
            const subjects = e.subjects.map((x) => ({ subjectId: x.subjectId, name: x.subject.name }));
            add(examRows(roll, subjects, e.maxMarks, mine, cfg), e.sectionId);
          }
        }

        const parts = new Map<string | null, ResultRow[]>();
        for (const { row, sectionId } of rows.values()) {
          const key = opts.by === "section" ? sectionId : null;
          const part = parts.get(key);
          if (part) part.push(row);
          else parts.set(key, [row]);
        }
        for (const [sectionId, part] of parts) {
          // Of what could be scored: two sections may sit different papers.
          const place = classPositions(
            part.map((r) => ({ studentId: r.studentId, totalObtained: r.totalMax ? r.totalObtained / r.totalMax : 0 })),
          );
          groups.push({
            classId,
            className: own[0]!.class.name,
            sectionId,
            sectionName: sectionId ? (sectionName.get(sectionId) ?? null) : null,
            ranked: part.length,
            students: part
              .map((r) => ({ r, position: place.get(r.studentId)! }))
              .filter((x) => x.position <= TOP)
              .sort((a, b) => a.position - b.position || compareNames(a.r.studentName, b.r.studentName))
              .map(({ r, position }) => ({
                studentId: r.studentId,
                code: r.studentCode,
                name: r.studentName.trim().replace(/\s+/g, " "),
                hasPhoto: !!studentOf.get(r.studentId)?.photoKey,
                position,
                total: r.totalObtained,
                totalMax: r.totalMax,
                average: r.average,
                grade: r.grade,
                missing: r.missingSubjects.length,
              })),
          });
        }
      }
      groups.sort(
        (a, b) =>
          compareNames(a.className, b.className) || compareNames(a.sectionName ?? "", b.sectionName ?? ""),
      );
      return { exams: list, exam: chosen.key, groups };
    });
  }
}
