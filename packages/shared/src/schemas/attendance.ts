import { z } from "zod";
import { shiftSchema } from "./teacher";

export const AttendanceStatus = {
  PRESENT: "PRESENT",
  ABSENT: "ABSENT",
  LATE: "LATE",
  EXCUSED: "EXCUSED",
} as const;
export type AttendanceStatus =
  (typeof AttendanceStatus)[keyof typeof AttendanceStatus];
export const attendanceStatusSchema = z.nativeEnum(AttendanceStatus);

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");

/** Why a student was excused. Left out of a save, the note there stays. */
export const ATTENDANCE_NOTE_MAX = 300;
const noteText = z.string().trim().max(ATTENDANCE_NOTE_MAX).nullable();
export const attendanceNoteSchema = z.object({ note: noteText });

/** Bulk-mark a section's students for a day (Module 5). */
export const markStudentAttendanceSchema = z.object({
  classId: z.string().min(1),
  sectionId: z.string().min(1).nullable().optional(),
  /** Which AttendanceShift this attendance was taken in — null for schools with no shifts set up. */
  shiftId: z.string().min(1).nullable().optional(),
  date: dateStr,
  records: z
    .array(
      z.object({
        studentId: z.string().min(1),
        status: attendanceStatusSchema,
        note: noteText.optional(),
      }),
    )
    .min(1),
});
export type MarkStudentAttendanceInput = z.infer<
  typeof markStudentAttendanceSchema
>;

const timeStr = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:mm")
  .nullable()
  .optional();

/** Create/update a standalone attendance shift (e.g. "Morning", "Afternoon"). */
export const saveAttendanceShiftSchema = z.object({
  name: z.string().trim().min(1).max(60),
  startTime: timeStr,
  endTime: timeStr,
  /** When this shift's register locks for officers; null keeps the class's or school's lock. */
  lockTime: timeStr,
  /**
   * The classes that take this register. Empty = every class. Left out, the
   * shift keeps the classes it has.
   */
  classIds: z.array(z.string().min(1)).max(500).optional(),
});
export type SaveAttendanceShiftInput = z.infer<
  typeof saveAttendanceShiftSchema
>;

/** Record a disciplinary/behavior case (note) against a student. */
export const createStudentCaseSchema = z.object({
  studentId: z.string().min(1),
  classId: z.string().min(1),
  sectionId: z.string().min(1).nullable().optional(),
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(2000).nullable().optional(),
  date: dateStr,
});
export type CreateStudentCaseInput = z.infer<typeof createStudentCaseSchema>;

/** Bulk-mark a shift's teachers for a day (Module 6). */
export const markTeacherAttendanceSchema = z.object({
  shift: shiftSchema,
  date: dateStr,
  records: z
    .array(
      z.object({
        teacherId: z.string().min(1),
        status: attendanceStatusSchema,
      }),
    )
    .min(1),
});
export type MarkTeacherAttendanceInput = z.infer<
  typeof markTeacherAttendanceSchema
>;

/**
 * Where one attendance officer may take attendance.
 *
 * A null section means the whole class; a null shift means every shift. Both
 * widen rather than restrict, because schools assign "Grade 1, mornings"
 * rather than enumerating every section of it.
 */
export const attendanceAssignmentsSchema = z.object({
  userId: z.string().min(1),
  assignments: z
    .array(
      z.object({
        classId: z.string().min(1),
        sectionId: z.string().min(1).nullable().optional(),
        shiftId: z.string().min(1).nullable().optional(),
      }),
    )
    .max(500),
});
export type AttendanceAssignmentsInput = z.infer<typeof attendanceAssignmentsSchema>;

const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM")
  .nullable()
  .optional();

/** One meeting of a special group: its days and its hours. */
const specialSessionSchema = z
  .object({
    /** Present when an existing meeting is being changed. */
    id: z.string().min(1).optional(),
    name: z.string().trim().min(1).max(60),
    /** 0 = Sunday … 6 = Saturday */
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    startTime: clock,
    endTime: clock,
  })
  .refine((s) => !s.startTime || !s.endTime || s.startTime < s.endTime, {
    message: "The end time must be after the start time",
  });

/**
 * A special attendance group. Everything on the form is sent each time, except
 * its students, which are added and removed by name so that a stale screen
 * cannot drop somebody.
 */
export const saveSpecialGroupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
  sessions: z.array(specialSessionSchema).min(1).max(12),
  staffUserIds: z.array(z.string().min(1)).max(50).default([]),
});
export type SaveSpecialGroupInput = z.infer<typeof saveSpecialGroupSchema>;

export const specialGroupMembersSchema = z.object({
  add: z.array(z.string().min(1)).max(3000).default([]),
  remove: z.array(z.string().min(1)).max(3000).default([]),
});

export const markSpecialAttendanceSchema = z.object({
  sessionId: z.string().min(1),
  date: dateStr,
  records: z
    .array(
      z.object({
        studentId: z.string().min(1),
        status: attendanceStatusSchema,
        note: noteText.optional(),
      }),
    )
    .min(1)
    .max(3000),
});
export type MarkSpecialAttendanceInput = z.infer<typeof markSpecialAttendanceSchema>;
