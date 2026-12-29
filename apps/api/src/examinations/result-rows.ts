import { gradeFromBands, type GradeBand } from "@ekulmis/shared";

/**
 * How a student's marks become a total, an average and a grade.
 *
 * The results sheet and the top-students page both count here, so nobody can
 * be 1st on one and 2nd on the other.
 */
export interface Grading {
  bands: GradeBand[];
  passingPercentage: number;
}

export interface ResultStudent {
  id: string;
  code: string;
  fullName: string;
}

export interface ResultRow {
  studentId: string;
  studentCode: string;
  studentName: string;
  subjectMarks: Record<string, number | null>;
  totalObtained: number;
  totalMax: number;
  average: number;
  grade: string;
  passed: boolean;
  remark: string;
  missingSubjects: string[];
  complete: boolean;
}

/** One exam: marks added up as they were given. `marks` is keyed "student_subject". */
export function examRows(
  students: ResultStudent[],
  subjects: { subjectId: string; name: string }[],
  maxMarks: number,
  marks: Map<string, number | null>,
  cfg: Grading,
): ResultRow[] {
  return students.map((st) => {
    const subjectMarks: Record<string, number | null> = {};
    const missingSubjects: string[] = [];
    let totalObtained = 0;
    let markedCount = 0;

    for (const col of subjects) {
      const val = marks.get(`${st.id}_${col.subjectId}`) ?? null;
      subjectMarks[col.subjectId] = val;
      if (val === null) missingSubjects.push(col.name);
      else {
        totalObtained += val;
        markedCount += 1;
      }
    }

    // Adding tenths leaves a tail (153.39999999999998) that would print, and
    // could part two students who scored the same.
    totalObtained = Math.round(totalObtained * 100) / 100;
    const totalMax = subjects.length * maxMarks;
    const average = totalMax ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0;
    return finish(st, { subjectMarks, missingSubjects, totalObtained, totalMax, average }, markedCount, cfg);
  });
}

/**
 * Several exams weighed together. Subjects are matched by name and come out as
 * a 0-100 percentage, because the exams can have different maximum marks.
 * `marks` is keyed "exam_student_subject".
 */
export function combinedRows(
  students: ResultStudent[],
  subjects: { subjectId: string; name: string }[],
  exams: {
    id: string;
    maxMarks: number;
    weightPercent: number;
    subjects: { subjectId: string; subject: { name: string } }[];
  }[],
  marks: Map<string, number | null>,
  cfg: Grading,
): ResultRow[] {
  return students.map((st) => {
    const subjectMarks: Record<string, number | null> = {};
    const missingSubjects: string[] = [];
    let sumPercent = 0;
    let presentCount = 0;

    for (const col of subjects) {
      let weightSum = 0;
      let weightedPct = 0;
      let present = false;
      for (const exam of exams) {
        const es = exam.subjects.find((s) => s.subject.name === col.name);
        if (!es) continue;
        const obtained = marks.get(`${exam.id}_${st.id}_${es.subjectId}`);
        if (obtained == null || exam.maxMarks <= 0) continue;
        present = true;
        const pct = (obtained / exam.maxMarks) * 100;
        weightedPct += pct * exam.weightPercent;
        weightSum += exam.weightPercent;
      }
      if (present && weightSum > 0) {
        const combined = Math.round((weightedPct / weightSum) * 10) / 10;
        subjectMarks[col.subjectId] = combined;
        sumPercent += combined;
        presentCount += 1;
      } else {
        subjectMarks[col.subjectId] = null;
        missingSubjects.push(col.name);
      }
    }

    const average = presentCount > 0 ? Math.round((sumPercent / presentCount) * 10) / 10 : 0;
    const totalObtained = Math.round(sumPercent * 10) / 10;
    const totalMax = subjects.length * 100;
    return finish(st, { subjectMarks, missingSubjects, totalObtained, totalMax, average }, presentCount, cfg);
  });
}

function finish(
  st: ResultStudent,
  r: Pick<ResultRow, "subjectMarks" | "missingSubjects" | "totalObtained" | "totalMax" | "average">,
  marked: number,
  cfg: Grading,
): ResultRow {
  const passed = marked > 0 ? r.average >= cfg.passingPercentage : false;
  return {
    studentId: st.id,
    studentCode: st.code,
    studentName: st.fullName,
    ...r,
    grade: marked ? gradeFromBands(r.average, cfg.bands) : "—",
    passed,
    remark: !marked ? "—" : passed ? "Pass" : "Fail",
    complete: r.missingSubjects.length === 0,
  };
}
