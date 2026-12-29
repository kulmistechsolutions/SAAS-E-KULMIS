import { BadRequestException, Injectable } from "@nestjs/common";
import sharp from "sharp";
import { z } from "zod";
import type { DocxImage } from "../documents/docx";
import { imageMime, printImage } from "../documents/print-image";
import { PrismaService } from "../prisma/prisma.service";
import { rosterRanks, sectionRanks } from "../students/roster";
import { studentSitsIn } from "../students/student-class.util";
import { ExaminationsService } from "./examinations.service";
import { subjectSheetsDocx, subjectSheetsPdf, type SubjectSheet } from "./subject-sheets";

/** More than this in one file and neither a browser nor a printer copes. */
export const MAX_SHEETS = 600;

export const subjectSheetsSchema = z.object({
  format: z.enum(["pdf", "docx"]),
  title: z.string().trim().min(1).max(80).default("Exam Sheet"),
  /** The day on the user's own calendar. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  remarks: z.boolean().default(true),
  signatures: z.boolean().default(true),
  order: z.enum(["register", "name"]).default("register"),
  items: z
    .array(
      z.object({
        classId: z.string().min(1).max(60),
        /** Absent: the whole class. null: only those placed in no section. */
        sectionId: z.string().min(1).max(60).nullable().optional(),
        examId: z.string().min(1).max(60).optional(),
        subjects: z.array(z.string().trim().min(1).max(160)).min(1).max(80),
      }),
    )
    .min(1)
    .max(200),
});

export type SubjectSheetsInput = z.infer<typeof subjectSheetsSchema>;

@Injectable()
export class SubjectSheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly exams: ExaminationsService,
  ) {}

  async build(schoolId: string, input: SubjectSheetsInput): Promise<{ buffer: Buffer; filename: string }> {
    const count = input.items.reduce((a, i) => a + i.subjects.length, 0);
    if (count > MAX_SHEETS) {
      throw new BadRequestException(`${count} sheets is too many for one file. Choose fewer classes or subjects (up to ${MAX_SHEETS} sheets).`);
    }
    const sheets = await this.sheets(schoolId, input);

    const { school, logoBuffer, bannerBuffer, bannerHeightMm } = await this.exams.printBranding(schoolId);
    const [banner, logo] = await Promise.all([picture(bannerBuffer, "banner"), picture(logoBuffer, "logo")]);
    const head = {
      schoolName: school?.name ?? "",
      tagline: school?.motto,
      banner,
      bannerHeight: (bannerHeightMm * 72) / 25.4,
      logo,
    };
    const [y, m, d] = input.date.split("-");
    const opts = {
      title: input.title,
      date: `${d}/${m}/${y}`,
      remarks: input.remarks,
      signatures: input.signatures ? ["Subject Teacher", "Exam Officer", "Principal"] : [],
    };
    const buffer =
      input.format === "pdf" ? await subjectSheetsPdf(sheets, head, opts) : subjectSheetsDocx(sheets, head, opts);

    const one = sheets.length === 1 ? sheets[0]! : null;
    const name = one
      ? [input.title, ...one.facts.filter((f) => /^(Class|Section)$/.test(f.label)).map((f) => f.value), one.subject].join(" ")
      : `${input.title} ${sheets.length} sheets`;
    const safe = name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "exam-sheet";
    return { buffer, filename: `${safe}.${input.format}` };
  }

  /**
   * How many active students sit in each class and section. A null section is
   * the students placed in none: they need a sheet too, and a school that only
   * ticks its sections would never notice they were missing.
   */
  async seats(schoolId: string): Promise<{ classId: string; sectionId: string | null; students: number }[]> {
    const rows = await this.prisma.forTenant(schoolId, (tx) =>
      tx.student.findMany({
        where: { schoolId, status: "ACTIVE" },
        select: { classId: true, sectionId: true, extraClasses: { select: { classId: true, sectionId: true } } },
      }),
    );
    const seats = new Map<string, { classId: string; sectionId: string | null; students: number }>();
    for (const r of rows) {
      // Some are also enrolled in the very class and section they already sit in.
      const places = new Map([r, ...r.extraClasses].map((p) => [`${p.classId}|${p.sectionId ?? ""}`, p]));
      for (const { classId, sectionId } of places.values()) {
        const key = `${classId}|${sectionId ?? ""}`;
        const seat = seats.get(key) ?? { classId, sectionId, students: 0 };
        seat.students++;
        seats.set(key, seat);
      }
    }
    return [...seats.values()];
  }

  /** One sheet per class (or section) and subject, in the order asked for. */
  async sheets(schoolId: string, input: Pick<SubjectSheetsInput, "items" | "order">): Promise<SubjectSheet[]> {
    const classIds = [...new Set(input.items.map((i) => i.classId))];
    const examIds = [...new Set(input.items.flatMap((i) => (i.examId ? [i.examId] : [])))];
    const wanted = [...new Set(input.items.flatMap((i) => i.subjects))];

    // Everything is read in four queries, however many sheets are asked for.
    const { classes, exams, subjects, students } = await this.prisma.forTenant(schoolId, async (tx) => ({
      classes: await tx.class.findMany({
        where: { id: { in: classIds }, schoolId },
        select: {
          id: true,
          name: true,
          academicYear: { select: { name: true } },
          division: { select: { name: true } },
          sections: { select: { id: true, name: true } },
        },
      }),
      exams: examIds.length
        ? await tx.exam.findMany({
            where: { id: { in: examIds }, schoolId },
            select: { id: true, name: true, term: true, maxMarks: true, classId: true },
          })
        : [],
      subjects: await tx.subject.findMany({
        where: { schoolId, OR: [{ id: { in: wanted } }, { name: { in: wanted } }] },
        select: { id: true, name: true },
      }),
      students: await tx.student.findMany({
        where: {
          schoolId,
          OR: [{ classId: { in: classIds } }, { extraClasses: { some: { classId: { in: classIds } } } }],
        },
        select: {
          id: true,
          code: true,
          fullName: true,
          status: true,
          classId: true,
          sectionId: true,
          rosterAt: true,
          extraClasses: { select: { classId: true, sectionId: true } },
        },
      }),
    }));

    const inClass = rosterRanks(students);
    const inSection = sectionRanks(students);
    const subjectName = new Map(subjects.flatMap((s) => [[s.id, s.name] as const, [s.name, s.name] as const]));

    return input.items.flatMap((item) => {
      const cls = classes.find((c) => c.id === item.classId);
      if (!cls) throw new BadRequestException("One of the classes was not found. Reload the page and try again.");
      const section = item.sectionId ? cls.sections.find((s) => s.id === item.sectionId) : null;
      if (item.sectionId && !section) {
        throw new BadRequestException(`A section of ${cls.name} was not found. Reload the page and try again.`);
      }
      const exam = item.examId ? exams.find((e) => e.id === item.examId && e.classId === cls.id) : null;
      if (item.examId && !exam) {
        throw new BadRequestException(`The exam was not found for ${cls.name}. Reload the page and try again.`);
      }

      const ranks = item.sectionId ? inSection : inClass;
      const seated = students
        .filter((s) => s.status === "ACTIVE" && studentSitsIn(s, cls.id, item.sectionId))
        // Someone here as a second class has no number in this register and goes last.
        .map((s) => ({ s, no: s.classId === cls.id ? (ranks.get(s.id) ?? Infinity) : Infinity }))
        .sort((a, b) =>
          input.order === "name"
            ? a.s.fullName.trim().localeCompare(b.s.fullName.trim(), undefined, { sensitivity: "base" })
            : a.no - b.no || a.s.fullName.localeCompare(b.s.fullName),
        )
        .map(({ s, no }) => ({ no, code: s.code, name: s.fullName.trim().replace(/\s+/g, " ") }));
      // Sorted by name the register's numbers would jump about, so the sheet counts for itself.
      let last = 0;
      for (const row of seated) {
        if (input.order === "name" || row.no === Infinity) row.no = last + 1;
        last = row.no;
      }

      const facts = [
        { label: "Class", value: cls.name },
        { label: "Section", value: section?.name ?? (item.sectionId === null ? "—" : "") },
        { label: "Exam", value: exam ? exam.name : "" },
        { label: "Term", value: exam?.term ?? "" },
        { label: "Academic Year", value: cls.academicYear.name },
        { label: "Division", value: cls.division?.name ?? "" },
      ];
      return item.subjects.map((x) => {
        const subject = subjectName.get(x);
        if (!subject) throw new BadRequestException(`The subject "${x}" was not found. Reload the page and try again.`);
        return { subject, facts, maxMarks: exam?.maxMarks, students: seated };
      });
    });
  }
}

/** A school's picture, print-sized and in a format both PDF and Word can hold. */
async function picture(raw: Buffer | null | undefined, kind: "banner" | "logo"): Promise<DocxImage | null> {
  if (!raw?.length) return null;
  try {
    let data = (await printImage(raw, kind))!;
    let mime = imageMime(data, "");
    if (!mime) {
      data = await sharp(data, { failOn: "none" }).png().toBuffer();
      mime = "image/png";
    }
    const { width, height } = await sharp(data).metadata();
    if (!width || !height) return null;
    return { data, type: mime === "image/png" ? "png" : "jpeg", width, height };
  } catch {
    return null; // an unreadable picture leaves the school's name in its place
  }
}
