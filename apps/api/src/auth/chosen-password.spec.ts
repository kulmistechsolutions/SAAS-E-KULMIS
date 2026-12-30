import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@ekulmis/shared";
import { answerPassword, keepChosenPassword, openPassword, sealPassword } from "./chosen-password";
import { hashPassword } from "./password.util";
import { TeacherAssignmentsController } from "../teachers/teacher-assignments.controller";
import { TeachersController } from "../teachers/teachers.controller";

const owner = { userId: "u1" };
const before = process.env.JWT_ACCESS_SECRET;
beforeAll(() => { process.env.JWT_ACCESS_SECRET = "a-secret-for-these-tests-only-0123456789"; });
afterAll(() => {
  if (before === undefined) delete process.env.JWT_ACCESS_SECRET;
  else process.env.JWT_ACCESS_SECRET = before;
});

/** Only what the functions touch. */
const db = (cipher: string | null) =>
  ({
    forTenant: (_: string, fn: any) =>
      fn({ chosenPassword: { findFirst: async () => (cipher ? { cipher } : null) } }),
  }) as never;

describe("the kept copy", () => {
  it("opens for its own school and owner, and for nobody else", () => {
    const sealed = sealPassword("s1", owner, "Xasan-2026");
    expect(sealed).not.toContain("Xasan");
    expect(openPassword("s1", owner, sealed)).toBe("Xasan-2026");
    expect(openPassword("s2", owner, sealed)).toBeNull();
    expect(openPassword("s1", { userId: "u2" }, sealed)).toBeNull();
    expect(openPassword("s1", { studentId: "u1" }, sealed)).toBeNull();
    expect(openPassword("s1", owner, sealed.slice(0, -4) + "AAAA")).toBeNull();
  });

  it("does not open once the server's secret is another", () => {
    const sealed = sealPassword("s1", owner, "Xasan-2026");
    const old = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = "another-secret-0123456789-0123456789";
    expect(openPassword("s1", owner, sealed)).toBeNull();
    process.env.JWT_ACCESS_SECRET = old;
  });

  it("failing to keep one never fails the change itself", async () => {
    const broken = { forTenant: async () => { throw new Error("down"); } } as never;
    await expect(keepChosenPassword(broken, "s1", owner, "Xasan-2026")).resolves.toBeUndefined();
  });
});

describe("who is told what", () => {
  const ask = async (current: string, copyOf: string | null, role?: string) =>
    answerPassword(
      db(copyOf === null ? null : sealPassword("s1", owner, copyOf)),
      "s1", owner, await hashPassword(current), ["12345"], role,
    );

  it("shows a chosen password to the Super Administrator only", async () => {
    expect(await ask("Mine-2026", "Mine-2026", UserRole.SUPER_ADMINISTRATOR)).toEqual({
      known: true, password: "Mine-2026", isDefault: false,
    });
    for (const role of Object.values(UserRole).filter((r) => r !== UserRole.SUPER_ADMINISTRATOR).concat(undefined as never)) {
      const answer = await ask("Mine-2026", "Mine-2026", role);
      expect(answer).toEqual({ known: false, isDefault: false, adminOnly: true });
    }
  });

  it("never shows a copy that no longer opens the door", async () => {
    expect(await ask("Newer-2026", "Mine-2026", UserRole.SUPER_ADMINISTRATOR)).toEqual({ known: false, isDefault: false });
  });

  it("still shows the issued password to whoever may open this", async () => {
    expect(await ask("12345", null, UserRole.ADMINISTRATOR)).toEqual({ known: true, password: "12345", isDefault: true });
  });
});

describe("a teacher and other teachers' records", () => {
  const service = { findAll: jest.fn(), update: jest.fn(), viewPassword: jest.fn(), resetPassword: jest.fn() };
  const c = new TeachersController(service as never);
  const me = (role: string, customRoleId?: string) =>
    ({ userId: "u", schoolId: "s", role, username: "x", permissionRole: customRoleId ?? role, customRoleId }) as never;
  const calls = (who: never) => [
    () => c.findAll(who),
    () => c.update(who, "t2", { address: "x" }),
    () => c.viewPassword(who, "t2"),
    () => c.resetPassword(who, "t2", { newPassword: "Abcd12345" }),
  ];

  it("are refused", () => {
    for (const call of calls(me(UserRole.TEACHER))) expect(call).toThrow(ForbiddenException);
    expect(Object.values(service).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("cannot give themselves a subject, or take one away", () => {
    const a = new TeacherAssignmentsController({} as never, {} as never);
    const t = me(UserRole.TEACHER);
    for (const call of [() => a.create(t, {}), () => a.createBulk(t, {}), () => a.remove(t, "x")]) {
      expect(call).toThrow(ForbiddenException);
    }
  });

  it("stay open to the administrator and to a role the school made", () => {
    for (const call of [...calls(me(UserRole.ADMINISTRATOR)), ...calls(me(UserRole.TEACHER, "cr1"))]) expect(call).not.toThrow();
  });
});
