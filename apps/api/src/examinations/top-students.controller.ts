import { BadRequestException, Controller, Get, Query } from "@nestjs/common";
import { UserRole } from "@ekulmis/shared";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";
import { Roles } from "../auth/roles.decorator";
import { TopStudentsService } from "./top-students.service";

/** The first ten of every class. */
@Controller("examinations")
export class TopStudentsController {
  constructor(private readonly service: TopStudentsService) {}

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.view")
  @Get("top-students")
  top(
    @CurrentUser() me: AuthUser,
    @Query("academicYearId") academicYearId?: string,
    @Query("divisionId") divisionId?: string,
    @Query("exam") exam?: string,
    @Query("by") by?: string,
  ) {
    if (!academicYearId) throw new BadRequestException("academicYearId is required");
    return this.service.top(me.schoolId, {
      academicYearId,
      divisionId: divisionId || undefined,
      exam,
      by: by === "section" ? "section" : "class",
    });
  }
}
