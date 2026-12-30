import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@ekulmis/shared";
import type { AuthUser } from "../auth/auth.types";

/**
 * A teacher holds teachers.view and teachers.update so they can open and edit
 * their OWN profile (/teachers/me). A permission on a route switches its
 * @Roles list off, so those two also opened every other teacher's record,
 * salary and password reset to them, and let them give themselves a subject
 * to teach. Somebody the school has put on a role of its own making is left
 * to that role's permissions.
 */
export function refuseTeacher(
  me: AuthUser,
  message = "Teachers may only access their own profile",
): void {
  if (me.role === UserRole.TEACHER && !me.customRoleId) {
    throw new ForbiddenException(message);
  }
}
