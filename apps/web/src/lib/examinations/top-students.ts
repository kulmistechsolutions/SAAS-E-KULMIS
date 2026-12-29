import { api } from "@/lib/api";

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
  missing: number;
}

export interface TopGroup {
  classId: string;
  className: string;
  sectionId: string | null;
  sectionName: string | null;
  ranked: number;
  students: TopStudent[];
}

export interface TopStudents {
  exams: { key: string; name: string; term: string; combined: boolean }[];
  exam: string;
  groups: TopGroup[];
}

export function apiTopStudents(opts: {
  academicYearId: string;
  divisionId?: string | null;
  exam?: string;
  by: "class" | "section";
}): Promise<TopStudents> {
  const q = new URLSearchParams({ academicYearId: opts.academicYearId, by: opts.by });
  if (opts.divisionId) q.set("divisionId", opts.divisionId);
  if (opts.exam) q.set("exam", opts.exam);
  return api<TopStudents>(`/examinations/top-students?${q}`);
}
