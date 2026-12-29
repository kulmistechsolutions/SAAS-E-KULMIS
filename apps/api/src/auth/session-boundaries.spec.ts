import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { JwtAuthGuard } from "./jwt-auth.guard";
import { LibraryScope } from "./library-scope.decorator";
import { LoginAttemptsService, PER_ACCOUNT, PER_ADDRESS } from "./login-attempts.service";
import { LibraryPortalController } from "../library-portal/library-portal.controller";
import { StudentPortalController } from "../student-portal/student-portal.controller";

const jwt = new JwtService({ secret: "test-only" });
const guard = new JwtAuthGuard(new Reflector(), jwt);

function call(controller: unknown, handler: unknown, payload: object, tenant?: object) {
  const req: Record<string, unknown> = {
    headers: { authorization: `Bearer ${jwt.sign(payload)}` },
    tenant,
  };
  const ctx = {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => req }),
  };
  guard.canActivate(ctx as never);
  return req as { user: { schoolId: string }; tenant: { schoolId: string } };
}

const student = { sub: "s1", sid: "school-a", role: "STUDENT", username: "STD0001" };

describe("a library token, given for a student ID and no password", () => {
  const library = { ...student, scope: "LIBRARY" };

  it("opens the library", () => {
    const req = call(LibraryPortalController, LibraryPortalController.prototype.books, library);
    expect(req.user.schoolId).toBe("school-a");
  });

  it("does not open the student's fees, results or anything else", () => {
    const p = StudentPortalController.prototype;
    for (const handler of [p.me, p.fees, p.results, p.attendance, p.photo]) {
      expect(() => call(StudentPortalController, handler, library)).toThrow(/only read the library/);
    }
  });

  it("is what the library portal hands out", () => {
    const service = readFileSync(join(__dirname, "../library-portal/library-portal.service.ts"), "utf8");
    expect(service).toContain('scope: "LIBRARY"');
  });

  it("leaves a password session free to read the library too", () => {
    expect(() =>
      call(LibraryPortalController, LibraryPortalController.prototype.books, student),
    ).not.toThrow();
  });
});

describe("the token decides the school", () => {
  class Any {}
  const handler = () => undefined;

  it("over another school's name sent with the request", () => {
    const req = call(Any, handler, student, { schoolId: "school-b", subdomain: "b" });
    expect(req.tenant.schoolId).toBe("school-a");
  });

  it("and a console token, which has none, is refused", () => {
    expect(() => call(Any, handler, { sub: "p", platform: true, role: "SUPER_ADMIN" })).toThrow();
    expect(() => call(Any, handler, { ...student, sid: undefined })).toThrow();
  });

  it("uses the decorator's own key", () => {
    expect(typeof LibraryScope()).toBe("function");
  });
});

describe("guessing one account's password", () => {
  const fail = (s: LoginAttemptsService, n: number, ip: string | ((i: number) => string)) => {
    for (let i = 0; i < n; i++) s.failed("a:TCH0001", typeof ip === "string" ? ip : ip(i));
  };
  afterEach(() => jest.useRealTimers());

  it("stops after a run of wrong passwords, and says how long to wait", () => {
    const s = new LoginAttemptsService();
    fail(s, PER_ADDRESS - 1, "1.1.1.1");
    expect(() => s.assertAllowed("a:TCH0001", "1.1.1.1")).not.toThrow();
    fail(s, 1, "1.1.1.1");
    expect(() => s.assertAllowed("a:tch0001 ", "1.1.1.1")).toThrow(/Try again in 15 minutes/);
  });

  it("does not shut the owner out, nor any other account", () => {
    const s = new LoginAttemptsService();
    fail(s, PER_ADDRESS, "1.1.1.1");
    expect(() => s.assertAllowed("a:TCH0001", "2.2.2.2")).not.toThrow();
    expect(() => s.assertAllowed("a:TCH0002", "1.1.1.1")).not.toThrow();
  });

  it("also stops a guess spread over many addresses", () => {
    const s = new LoginAttemptsService();
    fail(s, PER_ACCOUNT, (i) => `10.0.0.${i}`);
    expect(() => s.assertAllowed("a:TCH0001", "9.9.9.9")).toThrow(/Too many/);
  });

  it("opens again by itself, and a right password clears the count", () => {
    jest.useFakeTimers();
    const s = new LoginAttemptsService();
    fail(s, PER_ADDRESS, "1.1.1.1");
    jest.advanceTimersByTime(15 * 60_000 + 1);
    expect(() => s.assertAllowed("a:TCH0001", "1.1.1.1")).not.toThrow();
    fail(s, PER_ADDRESS - 1, "1.1.1.1");
    s.succeeded("a:TCH0001", "1.1.1.1");
    fail(s, 1, "1.1.1.1");
    expect(() => s.assertAllowed("a:TCH0001", "1.1.1.1")).not.toThrow();
  });
});

describe("every door that takes a password or an ID is limited", () => {
  it.each([
    ["auth/auth.controller.ts", 'Post("login")'],
    ["auth/auth.controller.ts", 'Post("change-password")'],
    ["platform/platform-auth.controller.ts", 'Post("login")'],
    ["student-portal/student-portal.controller.ts", 'Post("login")'],
    ["library-portal/library-portal.controller.ts", 'Post("login")'],
  ])("%s %s", (file, route) => {
    const src = readFileSync(join(__dirname, "..", file), "utf8");
    const at = src.indexOf(route);
    expect(at).toBeGreaterThan(-1);
    expect(src.slice(Math.max(0, at - 90), at)).toContain("@Throttle(");
  });
});
