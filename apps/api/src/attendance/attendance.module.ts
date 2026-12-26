import { Module } from "@nestjs/common";
import { StudentAttendanceController } from "./student-attendance.controller";
import { StudentAttendanceService } from "./student-attendance.service";
import { AttendanceScopeService } from "./attendance-scope.service";
import { AttendanceOfficersController } from "./attendance-officers.controller";
import { TeacherAttendanceController } from "./teacher-attendance.controller";
import { TeacherAttendanceService } from "./teacher-attendance.service";
import { AttendanceShiftsController } from "./attendance-shifts.controller";
import { AttendanceShiftsService } from "./attendance-shifts.service";
import { AttendanceTimeRulesController } from "./attendance-time-rules.controller";
import { AttendanceTimeRulesService } from "./attendance-time-rules.service";
import { SpecialGroupsController } from "./special-groups.controller";
import { SpecialGroupsService } from "./special-groups.service";
import { TeachersModule } from "../teachers/teachers.module";
import { SmsModule } from "../sms/sms.module";

/** Phase 3 — Student Attendance (Module 5) + Teacher Attendance (Module 6). */
@Module({
  imports: [TeachersModule, SmsModule],
  controllers: [
    StudentAttendanceController,
    TeacherAttendanceController,
    AttendanceShiftsController,
    AttendanceOfficersController,
    AttendanceTimeRulesController,
    SpecialGroupsController,
  ],
  providers: [
    AttendanceScopeService,
    StudentAttendanceService,
    TeacherAttendanceService,
    AttendanceShiftsService,
    AttendanceTimeRulesService,
    SpecialGroupsService,
  ],
  exports: [
    AttendanceScopeService,
    StudentAttendanceService,
    TeacherAttendanceService,
  ],
})
export class AttendanceModule {}
