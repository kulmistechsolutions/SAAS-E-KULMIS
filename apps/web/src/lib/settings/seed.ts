import { defaultName } from "@/lib/brand";
import type { SettingsState } from "./types";

export function buildSettingsSeed(): SettingsState {
  const installed = new Date().toISOString();
  return {
    // Nothing invented about the school itself.
    //
    // These are the defaults a school starts from, and saving any part of the
    // Settings page writes the whole of this back — so an invented address
    // becomes that school's address in the database, and then prints on every
    // receipt it hands a family. Fifty-two schools ended up telling parents
    // they were at "123 Education Avenue".
    //
    // Blank is honest, and the letterhead already leaves out what a school has
    // not filled in, so an empty field prints as nothing rather than as a lie.
    school: {
      name: defaultName(),
      motto: "",
      logoDataUrl: null,
      address: "",
      city: "",
      country: "",
      phone: "",
      email: "",
      website: "",
      principalName: "",
      academicYear: "",
      currency: "USD",
      timezone: "Africa/Mogadishu",
      language: "en",
      documentHeaderLayout: "LEFT",
      headerImageUrl: null,
      headerImageHeightMm: 0,
      headerImageEnabled: true,
      reportHeader: "",
      reportFooter: "",
    },
    branding: {
      primaryColor: "#3b82f6",
      // White by default: the secondary colour is the surface these sit on,
      // and a coloured default made every school start with a tinted look
      // nobody asked for.
      secondaryColor: "#ffffff",
      accentColor: "#0ea5e9",
      faviconDataUrl: null,
      loginBackgroundDataUrl: null,
      loginTitle: defaultName(),
      footerText: `© ${new Date().getFullYear()} ${defaultName()}. All rights reserved.`,
    },
    academic: {
      activeAcademicYear: "2024-2025",
      schoolLevel: "K-12",
      passingPercentage: 50,
      gradeScale: "A-F",
      defaultAttendanceStatus: "PRESENT",
      graduationClass: "Grade 12",
      autoPromote: false,
    },
    students: {
      idPrefix: "SHMM",
      startingNumber: 1,
      idLength: 4,
      formTemplate: "STANDARD",
      villageRequired: false,
      districtRequired: false,
      portalLoginEnabled: true,
      requirePhone: false,
      allowPhotoUpload: true,
      studentHeader: "",
      studentFooter: "",
    },
    teachers: {
      idPrefix: "TSHMM",
      employeeIdPrefix: "EMP",
      defaultPassword: "Teacher@123",
      portalEnabled: true,
      defaultViewStudents: false,
      morningShiftStart: "07:30",
      afternoonShiftStart: "13:00",
      teacherHeader: "",
      teacherFooter: "",
    },
    parents: {
      idPrefix: "PSHMM",
      portalEnabled: true,
      autoAccountCreation: true,
      usernameFormat: "FIRST_NAME",
      defaultPassword: "Parent@123",
      parentHeader: "",
      parentFooter: "",
    },
    examinations: {
      maxTerms: 3,
      defaultExamStatus: "DRAFT",
      passingPercentage: 50,
      resultPublishing: true,
      resultLocking: true,
      studentResultPortal: true,
      parentResultPortal: true,
      publicResultPortal: true,
      publicStudentVerification: true,
      blockResultFeature: true,
    },
    grades: [
      { min: 90, max: 100, grade: "A" },
      { min: 80, max: 89, grade: "B" },
      { min: 70, max: 79, grade: "C" },
      { min: 60, max: 69, grade: "D" },
      { min: 50, max: 59, grade: "E" },
      { min: 0, max: 49, grade: "F" },
    ],
    fees: {
      monthlyFeeSystem: true,
      billingMode: "MONTHLY",
      monthSetupDay: 25,
      academicMonths: 10,
      billingStartMonth: 9,
      billingEndMonth: 6,
      allowPartialPayment: true,
      allowAdvancePayment: true,
      carryForward: true,
      currencySymbol: "$",
      receiptPrefix: "RCP",
      receiptHeader: "",
      receiptFooter:
        "This is a computer-generated receipt. Thank you for your payment.",
      registrationFeeAmount: 0,
    },
    salary: {
      payrollDay: 28,
      allowPartialSalary: false,
      currency: "USD",
      payslipHeader: "",
      payslipFooter: "This is a system-generated payslip.",
    },
    expenses: {
      defaultCategories: [
        "Utilities",
        "Supplies",
        "Maintenance",
        "Transport",
        "Events",
      ],
      expenseHeader: "",
      expenseFooter: "",
    },
    attendance: {
      startTime: "07:00",
      endTime: "14:00",
      lateTime: "07:30",
      excusedEnabled: true,
      officerEdits: "ALWAYS",
      lockTime: "16:00",
    },
    library: {
      studentWatermark: true,
      watermarkOpacity: 0.1,
    },
    quiz: {
      maxAttempts: 2,
      autoSubmit: true,
      autoSave: true,
      showResultsImmediately: true,
      questionRandomization: false,
    },
    notifications: {
      inApp: true,
      email: true,
      sms: false,
      whatsapp: false,
      events: {
        newStudent: true,
        examPublished: true,
        quizPublished: true,
        resultPublished: true,
      },
    },
    email: {
      smtpHost: "smtp.example.com",
      smtpPort: 587,
      smtpUsername: "",
      smtpPassword: "",
      senderName: defaultName(),
      senderEmail: "noreply@ekulmis.edu",
    },
    security: {
      minPasswordLength: 8,
      // Length only by default. Each of these is a switch a school can turn
      // on for itself; none of them is assumed.
      requireComplexity: false,
      requireUppercase: false,
      requireNumber: false,
      sessionTimeoutMinutes: 30,
      loginAttemptLimit: 5,
      twoFactorEnabled: false,
      ipRestriction: "",
    },
    backup: {
      dailyAuto: true,
      weeklyAuto: true,
      monthlyAuto: true,
      retentionDays: 30,
      location: "local",
      lastBackupAt: null,
    },
    license: {
      licenseKey: "EKULMIS-DEMO-2025",
      active: true,
      expiresAt: new Date(new Date().getFullYear() + 1, 11, 31).toISOString(),
    },
    system: {
      systemName: defaultName(),
      version: "1.0.0",
      buildNumber: "2025.07.001",
      installationDate: installed,
      databaseType: "PostgreSQL",
      serverTime: new Date().toISOString(),
    },
    audit: [],
    backups: [],
  };
}
