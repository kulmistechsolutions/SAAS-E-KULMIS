import { API_URL, ApiError, TENANT, api, getAccessToken } from "@/lib/api";
import type { ClassSubjectAssignment, SchoolClass, Section, Subject } from "@/lib/academics/types";
import type { Exam } from "./types";

/** The server's own limit for one file. */
export const MAX_SHEETS = 600;

export interface Seat {
  classId: string;
  sectionId: string | null;
  students: number;
}

/** One group of students that gets its own sheets: a class or one section of it. */
export interface SheetGroup {
  key: string;
  classId: string;
  className: string;
  /** undefined: the whole class. null: its students in no section. */
  sectionId: string | null | undefined;
  sectionName: string;
  students: number | null;
  examId?: string;
  subjects: string[];
}

export const apiSheetSeats = () => api<Seat[]>("/examinations/subject-sheets/seats");

/** The groups of a year, with the subjects each one sits. */
export function sheetGroups(input: {
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  classSubjects: ClassSubjectAssignment[];
  seats: Seat[] | null;
  /** The chosen exam, as made for each class; null when none is chosen. */
  exams: Exam[] | null;
}): SheetGroup[] {
  const { classes, sections, subjects, classSubjects, seats, exams } = input;
  const nameOf = new Map(subjects.map((s) => [s.id, s.name]));
  const seated = (classId: string, sectionId?: string | null) =>
    seats
      ? seats
          .filter((s) => s.classId === classId && (sectionId === undefined || s.sectionId === sectionId))
          .reduce((a, s) => a + s.students, 0)
      : null;

  return classes.flatMap((c) => {
    const all = sections.filter((s) => s.classId === c.id);
    // A section switched off while students still sit in it keeps its sheet.
    const own = all.some((s) => s.status === "ACTIVE")
      ? all.filter((s) => s.status === "ACTIVE" || (seated(c.id, s.id) ?? 0) > 0)
      : [];
    own.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const loose = seated(c.id, null) ?? 0;
    const parts: { id: string | null | undefined; name: string }[] = own.length
      ? [...own.map((s) => ({ id: s.id, name: s.name })), ...(loose ? [{ id: null, name: "" }] : [])]
      : [{ id: undefined, name: "" }];

    return parts.flatMap((p) => {
      // An exam made for the section itself comes before one made for the class.
      const exam = exams
        ? (exams.find((e) => e.classId === c.id && !!p.name && e.section === p.name) ??
          exams.find((e) => e.classId === c.id && (!e.section || e.section === "—")))
        : undefined;
      if (exams && !exam) return [];
      const taught = classSubjects.filter((cs) => cs.classId === c.id);
      const here = p.id === undefined ? taught : taught.filter((cs) => !cs.sectionId || cs.sectionId === p.id);
      const names = exam
        ? exam.subjects
        : (here.length ? here : taught).map((cs) => nameOf.get(cs.subjectId) ?? "").filter(Boolean);
      return [
        {
          key: `${c.id}|${p.id === undefined ? "all" : (p.id ?? "none")}`,
          classId: c.id,
          className: c.name,
          sectionId: p.id,
          sectionName: p.name,
          students: seated(c.id, p.id),
          examId: exam?.id,
          subjects: [...new Set(names)].sort((a, b) => a.localeCompare(b)),
        },
      ];
    });
  });
}

export interface SheetRequest {
  format: "pdf" | "docx";
  date: string;
  remarks: boolean;
  signatures: boolean;
  order: "register" | "name";
  items: { classId: string; sectionId?: string | null; examId?: string; subjects: string[] }[];
}

/** The first `n` sheets of a request, for looking before printing them all. */
export function firstSheets(items: SheetRequest["items"], n: number): SheetRequest["items"] {
  const out: SheetRequest["items"] = [];
  let left = n;
  for (const item of items) {
    if (left <= 0) break;
    const subjects = item.subjects.slice(0, left);
    left -= subjects.length;
    out.push({ ...item, subjects });
  }
  return out;
}

export async function apiSubjectSheets(req: SheetRequest): Promise<{ blob: Blob; name: string }> {
  const send = () => {
    const token = getAccessToken();
    return fetch(`${API_URL}/api/examinations/subject-sheets`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-subdomain": TENANT,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(req),
    });
  };
  let res = await send();
  if (res.status === 401) {
    // The page may have been open longer than the sign-in lasts; an ordinary
    // call renews it, then this one goes again.
    await apiSheetSeats();
    res = await send();
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    const m = body?.message;
    throw new ApiError(res.status, typeof m === "string" ? m : Array.isArray(m) ? m.join(", ") : "");
  }
  const cd = res.headers.get("Content-Disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
  const plain = /filename="?([^";]+)"?/i.exec(cd)?.[1];
  return { blob: await res.blob(), name: star ? decodeURIComponent(star) : (plain ?? `exam-sheets.${req.format}`) };
}
