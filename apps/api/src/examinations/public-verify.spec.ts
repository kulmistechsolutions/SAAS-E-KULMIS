import { publicStudentVerifySchema } from "@ekulmis/shared";
import { ExaminationsService } from "./examinations.service";

const row = {
  code: "S253065",
  fullName: "Aisha",
  status: "GRADUATED",
  section: null,
  class: { name: "Form Four 2025", academicYear: { name: "2024-2025" } },
};

function make(on: boolean, find: jest.Mock) {
  const svc = Object.create(ExaminationsService.prototype);
  svc.examToggles = async () => ({ publicStudentVerification: on });
  svc.prisma = { forTenant: (_: string, fn: (tx: unknown) => unknown) => fn({ student: { findFirst: find } }) };
  return svc as ExaminationsService;
}

describe("public student ID verification", () => {
  it("finds a student by their second number and answers with their own ID", async () => {
    const find = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(row);
    const out = await make(true, find).publicVerifyStudent("s", "s258410");
    expect(find.mock.calls[1][0].where).toHaveProperty("altCode");
    expect(out).toEqual({
      studentCode: "S253065",
      fullName: "Aisha",
      status: "GRADUATED",
      className: "Form Four 2025",
      section: null,
      academicYear: "2024-2025",
    });
  });

  it("never asks for the family's or the child's private details", async () => {
    const find = jest.fn().mockResolvedValue(row);
    await make(true, find).publicVerifyStudent("s", "S253065");
    for (const field of ["phone", "parent", "dob", "motherName", "photoKey", "notes"])
      expect(find.mock.calls[0][0].select).not.toHaveProperty(field);
  });

  it("answers nothing once the school switches it off", async () => {
    const find = jest.fn();
    await expect(make(false, find).publicVerifyStudent("s", "S1")).rejects.toThrow(/switched off/);
    expect(find).not.toHaveBeenCalled();
  });

  it("refuses pattern characters, which would match other students", () => {
    expect(publicStudentVerifySchema.safeParse({ code: "S%" }).success).toBe(false);
    expect(publicStudentVerifySchema.safeParse({ code: "S00_" }).success).toBe(false);
    expect(publicStudentVerifySchema.safeParse({ code: " STD0001 " }).success).toBe(true);
  });
});
