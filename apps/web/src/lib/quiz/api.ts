"use client";

import { api } from "@/lib/api";
import type { QuizStatus } from "./types";

export interface QuizMatchPair {
  left: string;
  right: string;
}

export interface ApiQuizQuestion {
  id: string;
  question: string;
  questionType?: string;
  options: string[] | unknown;
  correctAnswer?: string;
  gradingMode?: "EXACT" | "AI_CONCEPT";
  pairs?: QuizMatchPair[] | null;
  blanks?: string[] | null;
  marks: number;
  orderIndex?: number;
  requiresManualGrade?: boolean;
  // Public student-view only (answers stripped): MATCH prompts + shuffled choices,
  // and the number of blanks to render for FILL_BLANK.
  matchLeft?: string[];
  matchChoices?: string[];
  blankCount?: number;
  /** Overrides the quiz's own setting for this one question. */
  direction?: "AUTO" | "LTR" | "RTL" | null;
  contentFont?: string | null;
  /** A picture shown with the question. */
  imageKey?: string | null;
  /** The question as the teacher formatted it; null when it is plain. */
  questionHtml?: string | null;
  /** The formatted options, index-aligned with `options`. */
  optionsHtml?: string[] | null;
  /** TRUE_FALSE_WRITTEN: the school's extra accepted words, per side. */
  acceptedAnswers?: QuizTfAccepted | null;
}

/** Extra words a written True / False question accepts, per side. */
export interface QuizTfAccepted {
  TRUE?: string[];
  FALSE?: string[];
}

export interface QuizBuilderQuestion {
  question: string;
  questionType:
    | "MCQ"
    | "DIRECT"
    | "MATCH"
    | "FILL_BLANK"
    | "TRUE_FALSE"
    | "TRUE_FALSE_WRITTEN";
  options?: string[];
  correctAnswer?: string;
  gradingMode?: "EXACT" | "AI_CONCEPT";
  pairs?: QuizMatchPair[];
  blanks?: string[];
  marks: number;
  direction?: "AUTO" | "LTR" | "RTL" | null;
  contentFont?: string | null;
  imageKey?: string | null;
  questionHtml?: string | null;
  optionsHtml?: string[] | null;
  acceptedAnswers?: QuizTfAccepted | null;
}

export interface ApiQuiz {
  id: string;
  title: string;
  code: string;
  academicYearId: string;
  classId: string;
  sectionId: string | null;
  subjectId?: string | null;
  teacherId: string;
  description: string | null;
  status: "DRAFT" | "PUBLISHED" | "CLOSED" | "ARCHIVED";
  timeLimitMin: number | null;
  maxAttempts: number;
  passingMarks?: number | null;
  startAt?: string | null;
  endAt?: string | null;
  shuffleQuestions?: boolean;
  shuffleAnswers?: boolean;
  showResultsImmediately?: boolean;
  allowReviewAnswers?: boolean;
  allowPdfDownload?: boolean;
  instructions?: string | null;
  examinationRules?: string | null;
  preventMinimize?: boolean;
  disableCopyPaste?: boolean;
  resetOnMinimize?: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  class?: { name: string };
  section?: { name: string } | null;
  subject?: { name: string } | null;
  teacher?: { fullName: string };
  teacherName?: string | null;
  /** "1.0", "1.1", "2.0" — moves only once a quiz has been published. */
  version?: string;
  /** The language the paper is written in, and how its text runs. */
  language?: string | null;
  direction?: "AUTO" | "LTR" | "RTL" | null;
  contentFont?: string | null;
  instructionsHtml?: string | null;
  questions?: ApiQuizQuestion[];
  _count?: { questions: number; attempts: number };
}

export interface ApiQuizAttemptResult {
  id: string;
  quizId: string;
  studentId: string;
  status: string;
  score: number | null;
  percentage: number | null;
  result: string | null;
  grade?: string | null;
  submittedAt: string | null;
  allowReviewAnswers?: boolean;
  allowPdfDownload?: boolean;
  showResultsImmediately?: boolean;
}

export interface QuizAccessResponse {
  schoolName: string;
  logoUrl: string | null;
  logoKey: string | null;
  studentId: string;
  studentCode: string;
  studentName: string;
  studentPhotoUrl: string | null;
  remainingAttempts: number;
  resumeAttemptId: string | null;
  quiz: {
    id: string;
    title: string;
    code: string;
    className: string;
    section: string | null;
    subject: string | null;
    teacherName: string;
    academicYear: string;
    description: string | null;
    instructions: string | null;
    examinationRules: string;
    instructionsHtml?: string | null;
    timeLimitMin: number | null;
    maxAttempts: number;
    totalQuestions: number;
    totalMarks: number;
    passingMarks: number;
    showResultsImmediately: boolean;
    allowReviewAnswers: boolean;
    allowPdfDownload: boolean;
  };
}

export interface QuizLandingResponse {
  schoolName: string;
  logoUrl: string | null;
  logoKey: string | null;
  quiz: {
    id: string;
    title: string;
    code: string;
    subject: string | null;
    teacherName: string;
    className: string;
    section: string | null;
    academicYear: string;
    totalQuestions: number;
    totalMarks: number;
    passingMarks: number;
    durationMin: number | null;
    instructions: string | null;
    instructionsHtml?: string | null;
    examinationRules: string;
    description: string | null;
    showResultsImmediately: boolean;
    allowReviewAnswers: boolean;
    allowPdfDownload: boolean;
  };
}

export interface QuizAttemptReview {
  schoolName: string;
  logoUrl: string | null;
  logoKey: string | null;
  resultFooter: string | null;
  attemptId: string;
  status: string;
  student: {
    id: string;
    code: string;
    name: string;
    photoUrl: string | null;
    className: string;
    section: string | null;
  };
  quiz: {
    id: string;
    title: string;
    code: string;
    subject: string | null;
    teacherName: string;
    allowReviewAnswers: boolean;
    allowPdfDownload: boolean;
    showResultsImmediately: boolean;
    direction?: "AUTO" | "LTR" | "RTL" | null;
    contentFont?: string | null;
  };
  date: string;
  timeTakenSec: number;
  totalQuestions: number;
  attempted: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  totalMarks: number;
  marksObtained: number;
  percentage: number;
  grade: string;
  result: string | null;
  teacherComment: string | null;
  /** Present on a teacher's practice run, which is never a student's result. */
  practice?: boolean;
  /** Practice only: marks a real attempt would send to AI or to the teacher. */
  pendingMarks?: number;
  questions: {
    number: number;
    questionId: string;
    /** The stored answer row, for a teacher overriding its mark. */
    answerId?: string | null;
    question: string;
    questionType: string;
    studentAnswer: string | null;
    correctAnswer: string;
    marksAwarded: number;
    maxMarks: number;
    /** PENDING only on a practice run: graded by AI or by hand for a student. */
    status: "CORRECT" | "INCORRECT" | "UNANSWERED" | "PENDING";
    explanation: string | null;
    direction?: "AUTO" | "LTR" | "RTL" | null;
    contentFont?: string | null;
    questionHtml?: string | null;
    imageKey?: string | null;
  }[];
}

export interface QuizDashboardResponse {
  totalQuizzes: number;
  activeQuizzes: number;
  draftQuizzes: number;
  completedQuizzes: number;
  totalAttempts: number;
  averageScore: number;
  pendingReviews: number;
}

export interface QuizMonitoringResponse {
  summary: {
    totalQuizzes: number;
    draft: number;
    published: number;
    closed: number;
    archived: number;
    totalAttempts: number;
  };
  quizzes: {
    id: string;
    title: string;
    code: string;
    status: string;
    teacherName: string;
    className: string;
    section: string | null;
    subject: string | null;
    attemptCount: number;
    averageScore: number;
    startAt: string | null;
    endAt: string | null;
  }[];
}

export const apiListQuizzes = (opts?: { academicYearId?: string; classId?: string }) => {
  const params = new URLSearchParams();
  if (opts?.academicYearId) params.set("academicYearId", opts.academicYearId);
  if (opts?.classId) params.set("classId", opts.classId);
  const q = params.toString();
  return api<ApiQuiz[]>(`/quiz${q ? `?${q}` : ""}`);
};

export const apiQuizDashboard = () => api<QuizDashboardResponse>("/quiz/dashboard");

export const apiQuizMonitoring = () => api<QuizMonitoringResponse>("/quiz/monitoring");

export interface QuizLiveStudentRow {
  no: number;
  studentId: string;
  studentCode: string;
  studentName: string;
  className: string;
  section: string | null;
  status:
    | "LINK_NOT_OPENED"
    | "LINK_OPENED"
    | "LOGGED_IN"
    | "TAKING_QUIZ"
    | "SUBMITTED"
    | "TIME_EXPIRED"
    | "NOT_STARTED"
    | "IN_PROGRESS"
    | "COMPLETED";
  attemptId: string | null;
  linkOpenedAt?: string | null;
  loginAt?: string | null;
  startTime: string | null;
  finishTime: string | null;
  score: number | null;
  percentage: number | null;
  timeline?: { event: string; at: string }[];
}

export interface QuizLiveMonitoringResponse {
  quiz: {
    id: string;
    title: string;
    code: string;
    status: string;
    timeLimitMin: number | null;
    className: string;
    section: string | null;
  };
  summary: {
    total: number;
    linkNotOpened?: number;
    linkOpened?: number;
    loggedIn?: number;
    notStarted: number;
    inProgress: number;
    completed: number;
    timeExpired: number;
  };
  students: QuizLiveStudentRow[];
}

export const apiQuizLiveMonitoring = (quizId: string) =>
  api<QuizLiveMonitoringResponse>(`/quiz/${quizId}/live`);

export const apiCreateQuiz = (body: {
  title: string;
  academicYearId: string;
  classId: string;
  sectionId?: string | null;
  subjectId?: string | null;
  teacherId: string;
  description?: string | null;
  timeLimitMin?: number | null;
  maxAttempts?: number;
  passingMarks?: number | null;
  startAt?: string | null;
  endAt?: string | null;
  shuffleQuestions?: boolean;
  shuffleAnswers?: boolean;
  showResultsImmediately?: boolean;
  questions: {
    question: string;
    questionType?: string;
    options: string[];
    correctAnswer: string;
    marks: number;
  }[];
}) => api<ApiQuiz>("/quiz", { method: "POST", body });

export const apiPublishQuiz = (id: string) =>
  api<ApiQuiz>(`/quiz/${id}/publish`, { method: "PATCH" });

export const apiCloseQuiz = (id: string) =>
  api<ApiQuiz>(`/quiz/${id}/close`, { method: "PATCH" });

export const apiArchiveQuiz = (id: string) =>
  api<ApiQuiz>(`/quiz/${id}/archive`, { method: "PATCH" });

export const apiGetQuiz = (id: string) => api<ApiQuiz>(`/quiz/${id}`);

export interface QuizVersionChange {
  id: string;
  version: string;
  action: string;
  summary: string;
  reason: string | null;
  details: unknown;
  changedByName: string | null;
  createdAt: string;
}

export interface QuizHistory {
  quiz: { id: string; title: string; version: string; status: string };
  changes: QuizVersionChange[];
  attemptsByVersion: { version: string; attempts: number }[];
}

/** What has changed on this quiz, and who sat which version. */
export const apiQuizHistory = (id: string) =>
  api<QuizHistory>(`/quiz/${id}/history`);

export const apiUpdateQuizBuilder = (
  id: string,
  body: {
    title?: string;
    description?: string | null;
    instructions?: string | null;
    examinationRules?: string | null;
    timeLimitMin?: number | null;
    passingMarks?: number | null;
    maxAttempts?: number;
    shuffleQuestions?: boolean;
    shuffleAnswers?: boolean;
    showResultsImmediately?: boolean;
    allowReviewAnswers?: boolean;
    allowPdfDownload?: boolean;
    preventMinimize?: boolean;
    disableCopyPaste?: boolean;
    resetOnMinimize?: boolean;
    language?: string;
    direction?: "AUTO" | "LTR" | "RTL";
    contentFont?: string | null;
    instructionsHtml?: string | null;
    questions?: QuizBuilderQuestion[];
  },
) => api<ApiQuiz>(`/quiz/${id}/builder`, { method: "PATCH", body });

export const apiQuizAttempts = (quizId: string) =>
  api<
    {
      id: string;
      score: number | null;
      percentage: number | null;
      result: string | null;
      status: string;
      submittedAt: string | null;
      student: {
        code: string;
        fullName: string;
        class?: { name: string };
        section?: { name: string | null };
      };
    }[]
  >(`/quiz/${quizId}/attempts`);

export const apiQuizLanding = (code: string) =>
  api<QuizLandingResponse>(`/quiz/code/${encodeURIComponent(code)}/landing`, {
    auth: false,
  });

export interface QuizForStudentRow {
  id: string;
  code: string;
  title: string;
  subject: string | null;
  teacherName: string;
  status: QuizStatus;
  timeLimitMin: number | null;
  startAt: string | null;
  endAt: string | null;
  maxAttempts: number;
  questionCount: number;
  attemptsUsed: number;
  canAttempt: boolean;
  lastResult: {
    status: string;
    score: number | null;
    percentage: number | null;
    result: string | null;
  } | null;
}

/** Staff-side "what would this student see" preview — same data the
 *  student portal's Quizzes tab shows the student directly. */
export const apiQuizzesForStudent = (studentId: string) =>
  api<QuizForStudentRow[]>(`/quiz/student/${studentId}/quizzes`);

export const apiQuizLinkOpened = (body: { quizCode: string; studentCode: string }) =>
  api<{ ok: boolean }>("/quiz/link-opened", {
    method: "POST",
    body,
    auth: false,
  });

export const apiVerifyQuizAccess = (body: {
  quizCode: string;
  studentCode: string;
}) =>
  api<QuizAccessResponse>("/quiz/verify-access", {
    method: "POST",
    body,
    auth: false,
  });

export const apiQuizByCode = (code: string) =>
  api<ApiQuiz>(`/quiz/code/${encodeURIComponent(code)}`, { auth: false });

export const apiStartQuizAttempt = (body: {
  quizCode: string;
  studentId: string;
}) =>
  api<{
    attemptId: string;
    startedAt: string;
    secondsLeft: number | null;
    savedAnswers: { questionId: string; answer: string; markedForReview: boolean }[];
  }>("/quiz/attempt/start", { method: "POST", body, auth: false });

export const apiSaveQuizAnswers = (body: {
  attemptId: string;
  studentId: string;
  answers: { questionId: string; answer: string; markedForReview?: boolean }[];
}) =>
  api<{ ok: boolean; savedAt: string }>("/quiz/attempt/save", {
    method: "PATCH",
    body,
    auth: false,
  });

export const apiClearQuizAnswers = (body: {
  attemptId: string;
  studentId: string;
}) =>
  api<{ ok: boolean; cleared: number }>("/quiz/attempt/clear", {
    method: "POST",
    body,
    auth: false,
  });

export const apiSubmitQuizAttempt = (body: {
  quizCode: string;
  studentId: string;
  attemptId?: string;
  answers: { questionId: string; answer: string; markedForReview?: boolean }[];
}) =>
  api<ApiQuizAttemptResult>("/quiz/attempt", {
    method: "POST",
    body,
    auth: false,
  });

export const apiQuizAttemptReview = (attemptId: string) =>
  api<QuizAttemptReview>(`/quiz/attempts/${attemptId}/review`, { auth: false });

export const apiQuizAttemptResultStaff = (attemptId: string) =>
  api<QuizAttemptReview>(`/quiz/attempts/${attemptId}/result`);

export const apiGradeQuizAnswer = (
  attemptId: string,
  answerId: string,
  marks: number,
  reason?: string,
) =>
  api(`/quiz/attempts/${attemptId}/answers/${answerId}/grade`, {
    method: "PATCH",
    body: { marks, ...(reason ? { reason } : {}) },
  });

/** The paper, for the teacher to try — no Student ID, any status. */
export interface QuizPracticePaper {
  schoolName: string;
  logoUrl: string | null;
  logoKey: string | null;
  practice: true;
  status: ApiQuiz["status"];
  version: string;
  totalMarks: number;
  passingMarks: number;
  examinationRules: string;
  paper: ApiQuiz & { teacherName?: string | null };
}

export const apiPracticeQuiz = (quizId: string) =>
  api<QuizPracticePaper>(`/quiz/${quizId}/practice`);

/** Grade a practice run. Kept apart from every student's attempts. */
export const apiSubmitPracticeQuiz = (
  quizId: string,
  body: { answers: { questionId: string; answer: string }[]; timeTakenSec: number },
) =>
  api<QuizAttemptReview>(`/quiz/${quizId}/practice`, {
    method: "POST",
    body,
  });
