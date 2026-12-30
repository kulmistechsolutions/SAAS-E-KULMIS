import { byName } from "../common/names";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { UpdateParentInput } from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { hashPassword } from "../auth/password.util";
import { answerPassword, dropChosenPassword, keepChosenPassword } from "../auth/chosen-password";
import { onUniqueViolation } from "../academics/prisma-errors";

/** The password every parent account starts on, and the reset falls back to. */
const DEFAULT_PARENT_PASSWORD = "12345";

@Injectable()
export class ParentsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Reset the linked parent portal login. Persists a fresh password to the
   * parent's User account (previously the UI only generated one locally, so the
   * parent could never actually log in with it) and revokes old sessions.
   */
  /** The portal password: the issued one, or for the Super Administrator the chosen one. */
  async viewPassword(
    schoolId: string,
    id: string,
    actor?: { userId?: string; username?: string; role?: string },
  ) {
    const parent = await this.prisma.forTenant(schoolId, (tx) =>
      tx.parent.findFirst({
        where: { id },
        select: { code: true, phone: true, userId: true, user: { select: { passwordHash: true } } },
      }),
    );
    if (!parent) throw new NotFoundException("Parent not found");
    const result = await answerPassword(
      this.prisma,
      schoolId,
      { userId: parent.userId },
      parent.user?.passwordHash,
      [DEFAULT_PARENT_PASSWORD, parent.code, parent.phone],
      actor?.role,
    );
    await this.prisma.forTenant(schoolId, (tx) =>
      tx.auditLog.create({
        data: {
          schoolId,
          userId: actor?.userId ?? null,
          username: actor?.username ?? null,
          module: "parents",
          action: "PASSWORD_VIEWED",
          metadata: { parentCode: parent.code, known: result.known },
        },
      }),
    );
    return result;
  }

  async resetPassword(schoolId: string, id: string, customPassword?: string) {
    const parent = await this.prisma.forTenant(schoolId, (tx) =>
      tx.parent.findFirst({ where: { id }, select: { userId: true } }),
    );
    if (!parent) throw new NotFoundException("Parent not found");

    // Reset lands the parent on the shared default (12345) so the front desk
    // can just tell them, unless the admin typed a specific password to set.
    const password = customPassword?.trim() || DEFAULT_PARENT_PASSWORD;
    const passwordHash = await hashPassword(password);
    await this.prisma.forTenant(schoolId, (tx) =>
      tx.user.update({
        where: { id: parent.userId },
        data: { passwordHash },
      }),
    );
    // Refresh tokens are system-level (no RLS) — revoke via the base client.
    await this.prisma.refreshToken.updateMany({
      where: { userId: parent.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const owner = { userId: parent.userId };
    if (password === DEFAULT_PARENT_PASSWORD) await dropChosenPassword(this.prisma, schoolId, owner);
    else await keepChosenPassword(this.prisma, schoolId, owner, password);
    return { password };
  }

  async update(schoolId: string, id: string, dto: UpdateParentInput) {
    const existing = await this.prisma.forTenant(schoolId, (tx) =>
      tx.parent.findFirst({ where: { id }, select: { id: true } }),
    );
    if (!existing) throw new NotFoundException("Parent not found");
    return this.prisma
      .forTenant(schoolId, (tx) =>
        tx.parent.update({
          where: { id },
          data: {
            name: dto.name,
            phone: dto.phone,
            altPhone: dto.altPhone,
            email: dto.email,
            address: dto.address,
            occupation: dto.occupation,
            status: dto.status,
          },
        }),
      )
      .catch(onUniqueViolation("Another parent already uses this phone number"));
  }

  /**
   * Blocks if the parent still guards any student — `Student.parentId` is
   * required, so deleting a parent with children would either orphan them
   * (impossible, the column is non-null) or cascade-delete their whole
   * academic/financial history, which this app never does silently. Reassign
   * or remove the listed students first (StudentsService.remove already
   * deletes a parent this same way once their last child is removed).
   */
  async remove(schoolId: string, id: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const parent = await tx.parent.findFirst({
        where: { id },
        select: {
          userId: true,
          name: true,
          students: { select: { fullName: true } },
        },
      });
      if (!parent) throw new NotFoundException("Parent not found");

      if (parent.students.length > 0) {
        const names = parent.students.map((s) => s.fullName).join(", ");
        throw new ConflictException(
          `Cannot delete ${parent.name} — still the guardian of ${parent.students.length} student(s): ${names}. Reassign or remove those students first.`,
        );
      }

      await tx.parent.delete({ where: { id } });
      await tx.user.delete({ where: { id: parent.userId } });
      return { success: true };
    });
  }

  findAll(schoolId: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.parent.findMany({
        orderBy: { name: "asc" },
        include: { _count: { select: { students: true } } },
      }).then((rows) => byName(rows, (p) => p.name)),
    );
  }

  async findOne(schoolId: string, id: string) {
    const parent = await this.prisma.forTenant(schoolId, (tx) =>
      tx.parent.findFirst({
        where: { id },
        include: {
          students: {
            select: { id: true, code: true, fullName: true, status: true },
          },
        },
      }),
    );
    if (!parent) throw new NotFoundException("Parent not found");
    return parent;
  }
}
