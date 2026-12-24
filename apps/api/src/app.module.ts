import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { LoggerModule } from "nestjs-pino";
import { AllExceptionsFilter } from "./common/all-exceptions.filter";
import { validateEnv } from "./config/env.validation";
import { AuthModule } from "./auth/auth.module";
import { AuditModule } from "./audit/audit.module";
import { HealthModule } from "./health/health.module";
import { PrismaModule } from "./prisma/prisma.module";
import { UsersModule } from "./users/users.module";
import { SettingsModule } from "./settings/settings.module";
import { AcademicsModule } from "./academics/academics.module";
import { VillagesModule } from "./villages/villages.module";
import { DivisionsModule } from "./divisions/divisions.module";
import { DistrictsModule } from "./districts/districts.module";
import { StudentsModule } from "./students/students.module";
import { TeachersModule } from "./teachers/teachers.module";
import { EmployeesModule } from "./employees/employees.module";
import { AttendanceModule } from "./attendance/attendance.module";
import { StudentCasesModule } from "./student-cases/student-cases.module";
import { FinanceModule } from "./finance/finance.module";
import { DashboardModule } from "./dashboard/dashboard.module";
import { PlatformModule } from "./platform/platform.module";
import { StorageModule } from "./storage/storage.module";
import { ScopeModule } from "./scope/scope.module";
import { SearchModule } from "./search/search.module";
import { PermissionsModule } from "./permissions/permissions.module";
import { QueueModule } from "./queue/queue.module";
import { CopilotModule } from "./copilot/copilot.module";
import { DocumentsModule } from "./documents/documents.module";
import { ExaminationsModule } from "./examinations/examinations.module";
import { ExamScheduleModule } from "./exam-schedule/exam-schedule.module";
import { PromotionsModule } from "./promotions/promotions.module";
import { QuizModule } from "./quiz/quiz.module";
import { AiModule } from "./ai/ai.module";
import { LibraryModule } from "./library/library.module";
import { TimetableModule } from "./timetable/timetable.module";
import { LibraryPortalModule } from "./library-portal/library-portal.module";
import { ReportsModule } from "./reports/reports.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { ParentPortalModule } from "./parent-portal/parent-portal.module";
import { TeacherPortalModule } from "./teacher-portal/teacher-portal.module";
import { StudentPortalModule } from "./student-portal/student-portal.module";
import { BackupModule } from "./backup/backup.module";
import { ImportsModule } from "./imports/imports.module";
import { SmsModule } from "./sms/sms.module";
import { SubscriptionsModule } from "./subscriptions/subscriptions.module";
import { TenantMiddleware } from "./tenant/tenant.middleware";
import { TenantModule } from "./tenant/tenant.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ["../../.env", ".env"],
      validate: validateEnv,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        transport:
          process.env.NODE_ENV !== "production"
            ? { target: "pino-pretty", options: { singleLine: true } }
            : undefined,
        autoLogging: true,
      },
    }),
    // Rate limiting. A generous ceiling for ordinary API traffic; the login and
    // password routes carry their own much tighter @Throttle so a stolen
    // username cannot be brute-forced.
    ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: 300 }]),
    PrismaModule,
    QueueModule.forRoot(),
    CopilotModule,
    DocumentsModule,
    AuditModule,
    StorageModule,
    ScopeModule,
    SearchModule,
    PermissionsModule,
    AuthModule,
    UsersModule,
    SettingsModule,
    AcademicsModule,
    VillagesModule,
    DivisionsModule,
    DistrictsModule,
    StudentsModule,
    TeachersModule,
    EmployeesModule,
    AttendanceModule,
    StudentCasesModule,
    FinanceModule,
    DashboardModule,
    ExaminationsModule,
    ExamScheduleModule,
    PromotionsModule,
    QuizModule,
    AiModule,
    LibraryModule,
    TimetableModule,
    LibraryPortalModule,
    ReportsModule,
    NotificationsModule,
    ParentPortalModule,
    TeacherPortalModule,
    StudentPortalModule,
    BackupModule,
    ImportsModule,
    SmsModule,
    SubscriptionsModule,
    PlatformModule,
    TenantModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(TenantMiddleware)
      .exclude(
        { path: "health", method: RequestMethod.ALL },
        { path: "", method: RequestMethod.ALL },
      )
      .forRoutes("*");
  }
}
