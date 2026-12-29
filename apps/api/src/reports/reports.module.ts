import { Module } from "@nestjs/common";
import { ExaminationsModule } from "../examinations/examinations.module";
import { FinanceModule } from "../finance/finance.module";
import { ReportsController } from "./reports.controller";
import { ReportsService } from "./reports.service";
import { FeeReportsService } from "./fee-reports.service";
import { StudentReportsService } from "./student-reports.service";
import { TeacherReportsService } from "./teacher-reports.service";
import { ExamReportsService } from "./exam-reports.service";
import { PromotionReportsService } from "./promotion-reports.service";
import { SalaryReportsService } from "./salary-reports.service";
import { ExpenseReportsService } from "./expense-reports.service";
import { FinancialReportsService } from "./financial-reports.service";
import { QuizReportsService } from "./quiz-reports.service";
import { AttendanceReportsService } from "./attendance-reports.service";
import { SchoolPeriodService } from "./school-period.service";
import { CardDesignsController } from "./card-designs.controller";
import { CardDesignsService } from "./card-designs.service";
import { SavedCardDesignsController } from "./saved-card-designs.controller";
import { SavedCardDesignsService } from "./saved-card-designs.service";
import { CardIssuesController } from "./card-issues.controller";
import { CardIssuesService } from "./card-issues.service";

@Module({
  imports: [ExaminationsModule, FinanceModule],
  controllers: [ReportsController, CardDesignsController, SavedCardDesignsController, CardIssuesController],
  providers: [
    ReportsService,
    FeeReportsService,
    StudentReportsService,
    TeacherReportsService,
    ExamReportsService,
    PromotionReportsService,
    SalaryReportsService,
    ExpenseReportsService,
    FinancialReportsService,
    QuizReportsService,
    AttendanceReportsService,
    SchoolPeriodService,
    SavedCardDesignsService,
    CardDesignsService,
    CardIssuesService,
  ],
})
export class ReportsModule {}
