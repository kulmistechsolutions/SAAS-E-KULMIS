import { Module } from "@nestjs/common";
import { ExaminationsController } from "./examinations.controller";
import { MarksImportController } from "./marks-import.controller";
import { MarksImportService } from "./marks-import.service";
import { SubjectSheetsController } from "./subject-sheets.controller";
import { SubjectSheetsService } from "./subject-sheets.service";
import { ExaminationsService } from "./examinations.service";
import { TeachersModule } from "../teachers/teachers.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { forwardRef } from "@nestjs/common";
import { SmsModule } from "../sms/sms.module";

@Module({
  imports: [TeachersModule, NotificationsModule, forwardRef(() => SmsModule)],
  controllers: [ExaminationsController, MarksImportController, SubjectSheetsController],
  providers: [ExaminationsService, MarksImportService, SubjectSheetsService],
  exports: [ExaminationsService, MarksImportService],
})
export class ExaminationsModule {}
