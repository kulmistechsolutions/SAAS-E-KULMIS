import { z } from "zod";
import { moneySchema } from "../money";

const gradeBandSchema = z.object({
  min: z.number().min(0).max(100),
  max: z.number().min(0).max(100),
  grade: z.string().min(1).max(10),
});

/** A "HH:MM" wall-clock time, as the settings time inputs produce. */
const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 07:30");

// ── Settings sections stored whole (see School.*Settings in schema.prisma) ──
// Each mirrors one Settings page. Every field is required within its section
// because the UI always sends the whole page back; it is the SECTION that is
// optional on the patch, not the fields inside it.

/**
 * A real IANA time zone, checked against the same implementation that will use
 * it.
 *
 * This field took free text for a long time, and five live schools ended up
 * holding "hodon", "24", "SOMALIA -KGS", "7:30AM-12:10PM" and "UTC+3" — each of
 * which made `Intl.DateTimeFormat` throw, which turned that school's attendance
 * into a 500. The reading side now falls back instead of crashing; this stops
 * the next one being saved at all.
 */
const ianaTimeZone = z
  .string()
  .trim()
  .min(1)
  .refine(
    (v) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: v }).format();
        return true;
      } catch {
        return false;
      }
    },
    {
      message:
        'Use a time zone name such as "Africa/Mogadishu" or "UTC", not a time or a place.',
    },
  );

export const attendanceSettingsSchema = z.object({
  startTime: clockTime,
  endTime: clockTime,
  lateTime: clockTime,
  lockTime: clockTime,
  excusedEnabled: z.boolean(),
  // What an attendance officer may do to a register somebody has already
  // taken. Optional so schools saved before this existed keep validating, and
  // defaulted to the behaviour they already have.
  officerEdits: z.enum(["ALWAYS", "OWN", "NEVER"]).optional().default("ALWAYS"),
});

/**
 * Catch-up marking, opened over a stretch of days a school has already taught.
 *
 * Both ends are required and both are dates rather than months: a window that
 * cannot say where it stops is the attendance lock switched off, and the whole
 * point of this one is that it closes. The server checks it against the active
 * academic year and refuses anything reaching into the future.
 */
export const openBackfillSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD."),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD."),
});

/**
 * A school's own choices for the reading room.
 *
 * The student watermark exists so a leaked page can be traced back to whoever
 * opened it — a real reason, and the default stays on. But it is the school's
 * call: one that lends its own textbooks to its own pupils may simply want the
 * book to read like the book, and the watermark tiled across every page is
 * something a student reads through for an hour at a time.
 */
export const librarySettingsSchema = z.object({
  /** Stamp the reader's name, id and the date across each page. */
  studentWatermark: z.boolean().default(true),
  /**
   * How visible it is, 0.04 (barely there) to 0.3 (unmistakable).
   *
   * A school that wants the trace without the glare can keep it and turn it
   * down, rather than being forced to choose between the two.
   */
  watermarkOpacity: z.number().min(0.04).max(0.3).default(0.1),
});
export type LibrarySettingsInput = z.infer<typeof librarySettingsSchema>;

export const examSettingsSchema = z.object({
  maxTerms: z.number().int().min(1).max(12),
  defaultExamStatus: z.string().min(1),
  resultPublishing: z.boolean(),
  resultLocking: z.boolean(),
  studentResultPortal: z.boolean(),
  parentResultPortal: z.boolean(),
  publicResultPortal: z.boolean(),
  publicStudentVerification: z.boolean().optional(),
  blockResultFeature: z.boolean(),
});

export const quizSettingsSchema = z.object({
  maxAttempts: z.number().int().min(1).max(20),
  autoSubmit: z.boolean(),
  autoSave: z.boolean(),
  showResultsImmediately: z.boolean(),
  questionRandomization: z.boolean(),
});

export const academicSettingsSchema = z.object({
  activeAcademicYear: z.string(),
  schoolLevel: z.string(),
  gradeScale: z.string(),
  defaultAttendanceStatus: z.enum(["PRESENT", "ABSENT"]),
  graduationClass: z.string(),
  autoPromote: z.boolean(),
});

export const salarySettingsSchema = z.object({
  payrollDay: z.number().int().min(1).max(28),
  allowPartialSalary: z.boolean(),
  currency: z.string().min(1),
});

/**
 * Which design each printed document uses, keyed by document type.
 *
 * Deliberately open-ended rather than a field per document: a new printable
 * feature registers its own type in the front-end catalogue and needs no
 * migration, no schema edit and no release here. The values are plain strings
 * and nothing in them is ever executed — a template id selects a layout the
 * code already contains, it does not describe one.
 */
export const printSettingsSchema = z.record(
  z.string().min(1).max(64),
  z.object({
    /** Template id from the document-type catalogue. */
    template: z.string().min(1).max(64),
    paper: z.enum(["A4", "A5", "LETTER", "ROLL80"]).optional(),
    landscape: z.boolean().optional(),
    /**
     * The school's own wording for a letter (transfer, admission, bonafide),
     * with {placeholders} filled in at print time. Plain text, escaped when
     * rendered — never markup.
     */
    bodyText: z.string().max(4000).optional(),
    /**
     * A document's other editable words and switches — a certificate's
     * title, signatories, colour. Plain values only, never markup.
     */
    fields: z
      .record(z.string().min(1).max(40), z.union([z.string().max(600), z.boolean()]))
      .optional(),
    /**
     * A free-form layout (a certificate's positioned items) as JSON. Read
     * back only as data — positions, sizes, words — never executed.
     */
    layout: z.string().max(100000).optional(),
  }),
);
export type PrintSettingsInput = z.infer<typeof printSettingsSchema>;

export const expenseSettingsSchema = z.object({
  defaultCategories: z.array(z.string().min(1)),
});

export const notificationSettingsSchema = z.object({
  inApp: z.boolean(),
  email: z.boolean(),
  sms: z.boolean(),
  whatsapp: z.boolean(),
  events: z.object({
    newStudent: z.boolean(),
    examPublished: z.boolean(),
    quizPublished: z.boolean(),
    resultPublished: z.boolean(),
  }),
});

/** Session timeout stays a real column (auth reads it on every sign-in), so
 *  it is deliberately not repeated here. */
export const securitySettingsSchema = z.object({
  minPasswordLength: z.number().int().min(4).max(64),
  requireComplexity: z.boolean(),
  requireUppercase: z.boolean(),
  requireNumber: z.boolean(),
  loginAttemptLimit: z.number().int().min(1).max(20),
  twoFactorEnabled: z.boolean(),
  ipRestriction: z.string(),
});

export type AttendanceSettingsInput = z.infer<typeof attendanceSettingsSchema>;
export type ExamSettingsInput = z.infer<typeof examSettingsSchema>;
export type QuizSettingsInput = z.infer<typeof quizSettingsSchema>;
export type AcademicSettingsInput = z.infer<typeof academicSettingsSchema>;
export type SalarySettingsInput = z.infer<typeof salarySettingsSchema>;
export type ExpenseSettingsInput = z.infer<typeof expenseSettingsSchema>;
export type NotificationSettingsInput = z.infer<typeof notificationSettingsSchema>;
export type SecuritySettingsInput = z.infer<typeof securitySettingsSchema>;

/** A CSS hex colour, `#rgb` or `#rrggbb`, normalised to lowercase. */
const hexColor = z
  .string()
  .regex(
    /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
    "Use a hex colour like #3b82f6",
  )
  .transform((v) => v.toLowerCase());

/** Partial update of a school's settings/branding (Module 16). */
export const updateSettingsSchema = z
  .object({
    name: z.string().min(1).optional(),
    motto: z.string().nullable().optional(),
    address: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    academicYear: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    email: z.string().email().nullable().optional(),
    website: z.string().url().nullable().optional(),
    principalName: z.string().nullable().optional(),
    currency: z.string().min(1).optional(),
    timezone: ianaTimeZone.optional(),
    language: z.string().min(1).optional(),
    documentHeaderLayout: z.enum(["LEFT", "CENTERED"]).optional(),
    /** Printed height of the letterhead banner in mm; 0 fits the page width. */
    headerImageHeightMm: z
      .number()
      .int()
      .refine((n) => n === 0 || (n >= 12 && n <= 90), "Use 0 (fit width) or 12–90 mm")
      .optional(),
    headerImageEnabled: z.boolean().optional(),
    /// Minutes an access token stays valid before forcing a re-login. Null
    /// resets to the platform default (JWT_ACCESS_TTL).
    sessionTimeoutMinutes: z.number().int().min(5).max(1440).nullable().optional(),
    receiptHeader: z.string().nullable().optional(),
    receiptFooter: z.string().nullable().optional(),
    payslipHeader: z.string().nullable().optional(),
    payslipFooter: z.string().nullable().optional(),
    expenseHeader: z.string().nullable().optional(),
    expenseFooter: z.string().nullable().optional(),
    studentHeader: z.string().nullable().optional(),
    studentFooter: z.string().nullable().optional(),
    teacherHeader: z.string().nullable().optional(),
    teacherFooter: z.string().nullable().optional(),
    parentHeader: z.string().nullable().optional(),
    parentFooter: z.string().nullable().optional(),
    reportHeader: z.string().nullable().optional(),
    reportFooter: z.string().nullable().optional(),
    resultFooter: z.string().nullable().optional(),
    /// Settings → Examinations → Grade Configuration bands. Sent as a full
    /// array replacement (not a merge) since the UI edits the whole table.
    gradeBands: z.array(gradeBandSchema).min(1).nullable().optional(),
    /// Minimum overall percentage counted as a pass. Null resets to the
    /// platform default (50).
    examPassingPercentage: z.number().int().min(0).max(100).nullable().optional(),
    // Whole-section preferences. Null resets that page to its defaults.
    attendanceSettings: attendanceSettingsSchema.nullable().optional(),
    examSettings: examSettingsSchema.nullable().optional(),
    quizSettings: quizSettingsSchema.nullable().optional(),
    academicSettings: academicSettingsSchema.nullable().optional(),
    salarySettings: salarySettingsSchema.nullable().optional(),
    expenseSettings: expenseSettingsSchema.nullable().optional(),
    notificationSettings: notificationSettingsSchema.nullable().optional(),
    securitySettings: securitySettingsSchema.nullable().optional(),
    printSettings: printSettingsSchema.nullable().optional(),
    studentPrefix: z.string().min(1).max(10).optional(),
    /// Digits the numeric part of a student/parent code is padded to
    /// (STD0007 is 4). Only new codes take a changed value.
    studentIdLength: z.number().int().min(3).max(8).optional(),
    /// Which registration form the school fills in — see
    /// School.studentFormTemplate. Switching only changes which fields the
    /// form shows; already-saved students keep their data either way.
    studentFormTemplate: z.enum(["STANDARD", "DETAILED"]).optional(),
    /// Makes Village/District mandatory at registration instead of optional.
    /// See School.villageRequired/districtRequired.
    villageRequired: z.boolean().optional(),
    districtRequired: z.boolean().optional(),
    /// Lets students sign in to their own portal — see
    /// School.studentPortalEnabled.
    studentPortalEnabled: z.boolean().optional(),
    teacherPrefix: z.string().min(1).max(10).optional(),
    parentPrefix: z.string().min(1).max(10).optional(),
    /// Letters before a non-teaching staff member's number (EMP0001).
    employeePrefix: z.string().min(1).max(10).optional(),
    receiptPrefix: z.string().min(1).max(10).optional(),
    invoicePrefix: z.string().min(1).max(10).optional(),
    certificatePrefix: z.string().min(1).max(10).optional(),
    billingMode: z.enum(["MONTHLY", "ACADEMIC_YEAR"]).optional(),
    feeAcademicMonths: z.number().int().positive().max(12).optional(),
    feeBillingStartMonth: z.number().int().min(1).max(12).optional(),
    feeBillingEndMonth: z.number().int().min(1).max(12).optional(),
    feeAllowPartial: z.boolean().optional(),
    feeAllowAdvance: z.boolean().optional(),
    feeCarryForward: z.boolean().optional(),
    feeMonthSetupDay: z.number().int().min(1).max(28).optional(),
    registrationFeeAmount: moneySchema().optional(),
    // Branding. Colours are hex ("#3b82f6" or "#fff"); null clears the choice
    // and returns that colour to the app default.
    primaryColor: hexColor.nullable().optional(),
    secondaryColor: hexColor.nullable().optional(),
    accentColor: hexColor.nullable().optional(),
    brandLoginTitle: z.string().nullable().optional(),
    brandFooterText: z.string().nullable().optional(),
  })
  .refine((o) => Object.keys(o).length > 0, {
    message: "Provide at least one field to update",
  });

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

export const uploadSchoolLogoSchema = z.object({
  file: z.string().min(1, "Logo data is required"),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "image/svg+xml"]),
});

export type UploadSchoolLogoInput = z.infer<typeof uploadSchoolLogoSchema>;

/** The letterhead banner — a raster image only; it is cropped in the browser. */
export const uploadHeaderImageSchema = z.object({
  file: z.string().min(1, "Image data is required"),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
});
