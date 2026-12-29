import { BadRequestException, Body, Controller, Get, HttpCode, Post, Res } from "@nestjs/common";
import { UserRole } from "@ekulmis/shared";
import type { Response } from "express";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";
import { Roles } from "../auth/roles.decorator";
import { contentDispositionHeader } from "../common/content-disposition.util";
import { SubjectSheetsService, subjectSheetsSchema } from "./subject-sheets.service";

/** Blank mark sheets, one per class and subject, as one PDF or Word file. */
@Controller("examinations")
export class SubjectSheetsController {
  constructor(private readonly sheets: SubjectSheetsService) {}

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.print", "examinations.export")
  @Get("subject-sheets/seats")
  seats(@CurrentUser() me: AuthUser) {
    return this.sheets.seats(me.schoolId);
  }

  @Roles(UserRole.ADMINISTRATOR, UserRole.EXAM_MANAGER)
  @RequirePermission("examinations.print", "examinations.export")
  @HttpCode(200)
  @Post("subject-sheets")
  async create(@CurrentUser() me: AuthUser, @Body() body: unknown, @Res() res: Response) {
    const parsed = subjectSheetsSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const { buffer, filename } = await this.sheets.build(me.schoolId, parsed.data);
    res.setHeader(
      "Content-Type",
      parsed.data.format === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader("Content-Disposition", contentDispositionHeader(filename));
    res.send(buffer);
  }
}
