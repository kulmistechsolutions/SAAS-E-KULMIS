import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { Logger } from "@nestjs/common";
import { UserRole } from "@ekulmis/shared";
import type { PrismaService } from "../prisma/prisma.service";
import { revealIssuedPassword } from "./password-reveal.util";
import { verifyPassword } from "./password.util";

/**
 * The password a parent, a student or a teacher chose for themselves, kept so
 * the school's Super Administrator can tell them what it is.
 *
 * Signing in never reads this: it still checks the one-way hash. The copy is
 * encrypted (AES-256-GCM) with a key made from the server's own secret, so
 * the database or a backup of it is not enough to read one, and it is tied to
 * its school and its owner, so a row moved to another person does not open.
 * If the server's secret is ever changed the copies stop opening and the
 * school resets instead — nobody is locked out.
 *
 * Staff accounts (administrators, finance, exam officers…) are never copied.
 */
export type PasswordOwner = { userId: string } | { studentId: string };

const logger = new Logger("ChosenPassword");

/** The accounts whose chosen password the Super Administrator may read. */
export const READABLE_ROLES: readonly string[] = [UserRole.PARENT, UserRole.TEACHER];

const where = (owner: PasswordOwner) =>
  "userId" in owner ? { userId: owner.userId } : { studentId: owner.studentId };

const bind = (schoolId: string, owner: PasswordOwner) =>
  Buffer.from(
    "userId" in owner ? `${schoolId}:user:${owner.userId}` : `${schoolId}:student:${owner.studentId}`,
  );

function key(): Buffer {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error("JWT_ACCESS_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", secret, "", "ekulmis chosen passwords v1", 32));
}

export function sealPassword(schoolId: string, owner: PasswordOwner, password: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(bind(schoolId, owner));
  const body = Buffer.concat([c.update(password, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

/** Null for anything that does not open: another owner's, altered, or old. */
export function openPassword(schoolId: string, owner: PasswordOwner, sealed: string): string | null {
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || body === undefined) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAAD(bind(schoolId, owner));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Called after the new password is saved, never before. A copy that cannot be
 * kept is logged and nothing more: the person's password did change, and
 * telling them it did not would be the worse mistake. The reveal checks every
 * copy against the hash, so a stale one is never shown.
 */
export async function keepChosenPassword(
  prisma: PrismaService,
  schoolId: string,
  owner: PasswordOwner,
  password: string,
): Promise<void> {
  try {
    const cipher = sealPassword(schoolId, owner, password);
    await prisma.forTenant(schoolId, (tx) =>
      tx.chosenPassword.upsert({
        where: where(owner) as { userId: string },
        create: { schoolId, ...where(owner), cipher },
        update: { cipher },
      }),
    );
  } catch (e) {
    logger.error(`Password copy not kept: ${e instanceof Error ? e.name : "unknown"}`);
  }
}

/** Back on a password the school issued: the old choice is not kept around. */
export async function dropChosenPassword(
  prisma: PrismaService,
  schoolId: string,
  owner: PasswordOwner,
): Promise<void> {
  try {
    await prisma.forTenant(schoolId, (tx) =>
      tx.chosenPassword.deleteMany({ where: { schoolId, ...where(owner) } }),
    );
  } catch (e) {
    logger.error(`Password copy not dropped: ${e instanceof Error ? e.name : "unknown"}`);
  }
}

export type PasswordAnswer =
  | { known: true; password: string; isDefault: boolean }
  /** `adminOnly`: there is one to show, but only to the Super Administrator. */
  | { known: false; isDefault: false; adminOnly?: true };

/**
 * What the person asking may be shown. An issued password (the student ID,
 * 12345) is the school's own and shown to whoever may open this at all; one
 * the person chose is for the Super Administrator alone.
 */
export async function answerPassword(
  prisma: PrismaService,
  schoolId: string,
  owner: PasswordOwner,
  stored: string | null | undefined,
  issued: Array<string | null | undefined>,
  viewerRole: string | undefined,
): Promise<PasswordAnswer> {
  const byIssue = await revealIssuedPassword(stored, issued);
  if (byIssue.known || !stored) return byIssue;
  const copy = await prisma.forTenant(schoolId, (tx) =>
    tx.chosenPassword.findFirst({ where: { schoolId, ...where(owner) }, select: { cipher: true } }),
  );
  if (!copy) return byIssue;
  if (viewerRole !== UserRole.SUPER_ADMINISTRATOR) return { ...byIssue, adminOnly: true };
  const password = openPassword(schoolId, owner, copy.cipher);
  // Reset or changed by another road since: the copy no longer opens the door.
  if (password === null || !(await verifyPassword(password, stored))) return byIssue;
  return { known: true, password, isDefault: false };
}
