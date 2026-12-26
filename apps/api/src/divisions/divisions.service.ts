import { Injectable, NotFoundException } from "@nestjs/common";
import type {
  AssignDivisionInput,
  CreateDivisionInput,
  UpdateDivisionInput,
} from "@ekulmis/shared";
import { classNameInDivision, normalizeAcademicName, plainClassName } from "@ekulmis/shared";
import { PrismaService } from "../prisma/prisma.service";
import { onUniqueViolation } from "../academics/prisma-errors";

/**
 * A school's divisions ("waaxyo") and which classes belong to each.
 *
 * A class NAME belongs to one division across every academic year: Grade 4 is
 * the primary school's whether it is last year's Grade 4 or next year's. So an
 * assignment covers every year's class of that name, and a class made for a
 * new year inherits it (see divisionForClassName). Without that, a school
 * would have to sort its classes again each September, and last year's records
 * would drop out of the division they belong to.
 */
@Injectable()
export class DivisionsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(schoolId: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.schoolDivision.findMany({
        orderBy: [{ orderIndex: "asc" }, { name: "asc" }],
        select: { id: true, name: true, orderIndex: true, status: true },
      }),
    );
  }

  create(schoolId: string, dto: CreateDivisionInput) {
    return this.prisma
      .forTenant(schoolId, async (tx) => {
        const last = await tx.schoolDivision.findFirst({
          orderBy: { orderIndex: "desc" },
          select: { orderIndex: true },
        });
        return tx.schoolDivision.create({
          data: {
            schoolId,
            name: normalizeAcademicName(dto.name),
            orderIndex: dto.orderIndex ?? (last ? last.orderIndex + 1 : 0),
          },
        });
      })
      .catch(onUniqueViolation("A division with this name already exists"));
  }

  update(schoolId: string, id: string, dto: UpdateDivisionInput) {
    return this.prisma
      .forTenant(schoolId, async (tx) => {
        const before = await this.mustExist(tx, id);
        if (dto.name !== undefined) await this.renameItsClasses(tx, id, before.name, dto.name);
        return tx.schoolDivision.update({
          where: { id },
          data: {
            ...(dto.name !== undefined && { name: normalizeAcademicName(dto.name) }),
            ...(dto.orderIndex !== undefined && { orderIndex: dto.orderIndex }),
            ...(dto.status !== undefined && { status: dto.status }),
          },
        });
      })
      .catch(onUniqueViolation("A division with this name already exists"));
  }

  /** Its classes stay, in no division (SetNull). Nothing inside them moves. */
  remove(schoolId: string, id: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      await this.mustExist(tx, id);
      await tx.schoolDivision.delete({ where: { id } });
      return { success: true };
    });
  }

  assign(schoolId: string, dto: AssignDivisionInput) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      if (dto.divisionId) await this.mustExist(tx, dto.divisionId);
      const picked = await tx.class.findMany({
        where: { id: { in: dto.classIds } },
        select: { name: true },
      });
      const names = [...new Set(picked.map((c) => c.name))];
      const res = await tx.class.updateMany({
        where: { name: { in: names } },
        data: { divisionId: dto.divisionId },
      });
      return { success: true, classes: names.length, updated: res.count };
    });
  }

  /** "Grade 1 (TQ)" follows its division to its new name. */
  private async renameItsClasses(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    divisionId: string,
    from: string,
    to: string,
  ) {
    const classes = await tx.class.findMany({
      where: { divisionId },
      select: { id: true, name: true },
    });
    for (const c of classes) {
      const plain = plainClassName(c.name, from);
      if (plain === c.name) continue;
      await tx.class.update({
        where: { id: c.id },
        data: { name: classNameInDivision(plain, to) },
      });
    }
  }

  // Row security already hides another school's division, so its id reads as
  // missing here rather than as something that may be pointed at.
  private async mustExist(
    tx: Parameters<Parameters<PrismaService["forTenant"]>[1]>[0],
    id: string,
  ) {
    const row = await tx.schoolDivision.findFirst({ where: { id }, select: { id: true, name: true } });
    if (!row) throw new NotFoundException("Division not found");
    return row;
  }
}
