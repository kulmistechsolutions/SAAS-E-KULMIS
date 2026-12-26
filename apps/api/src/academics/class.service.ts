import {
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { CreateClassInput, UpdateClassInput } from "@ekulmis/shared";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ClassStructureService } from "./class-structure.service";
import { onRecordNotFound, onUniqueViolation } from "./prisma-errors";
import { divisionForClassName } from "../divisions/division-of-class";

@Injectable()
export class ClassService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly structure: ClassStructureService,
  ) {}

  async create(schoolId: string, dto: CreateClassInput) {
    const year = await this.prisma.forTenant(schoolId, (tx) =>
      tx.academicYear.findFirst({
        where: { id: dto.academicYearId },
        select: { id: true },
      }),
    );
    if (!year) {
      throw new NotFoundException("Academic year not found");
    }

    const { name, orderIndex } = await this.structure.nameForClass(schoolId, {
      academicYearId: dto.academicYearId,
      name: dto.name,
      divisionId: dto.divisionId ?? null,
    });

    return this.prisma
      .forTenant(schoolId, async (tx) => {
        const divisionId = await this.divisionFor(tx, name, dto.divisionId);
        return tx.class.create({
          data: {
            schoolId,
            academicYearId: dto.academicYearId,
            name,
            orderIndex: dto.orderIndex ?? orderIndex,
            hasSections: dto.hasSections ?? false,
            notes: dto.notes ?? null,
            status: dto.status ?? "ACTIVE",
            // Null on the default Grade 1–12 ladder; set only by a school
            // running its own structure.
            levelId: dto.levelId ?? null,
            stageId: dto.stageId ?? null,
            divisionId,
          },
        });
      })
      .catch(
        onUniqueViolation("A class with this name already exists in this year"),
      );
  }

  async findAll(schoolId: string, academicYearId?: string) {
    // NOTE: this is a hot read path (loaded on every academics-dependent page).
    // Class provisioning/repair is an explicit operation via
    // POST /classes/structure/repair — it must NOT run on every read, or each
    // GET pays for a heavy write transaction (previously ~12s per call).
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.class.findMany({
        where: academicYearId ? { academicYearId } : {},
        orderBy: [{ orderIndex: "asc" }, { name: "asc" }],
        include: { sections: { orderBy: { name: "asc" } } },
      }),
    );
  }

  async findOne(schoolId: string, id: string) {
    const cls = await this.prisma.forTenant(schoolId, (tx) =>
      tx.class.findFirst({
        where: { id },
        include: { sections: { orderBy: { name: "asc" } } },
      }),
    );
    if (!cls) {
      throw new NotFoundException("Class not found");
    }
    return cls;
  }

  async update(schoolId: string, id: string, dto: UpdateClassInput) {
    const existing = await this.findOne(schoolId, id);
    const name =
      dto.name === undefined
        ? undefined
        : (
            await this.structure.nameForClass(schoolId, {
              academicYearId: existing.academicYearId,
              name: dto.name,
              divisionId:
                dto.divisionId === undefined ? existing.divisionId : dto.divisionId,
              editing: { id, name: existing.name },
            })
          ).name;

    return this.prisma
      .forTenant(schoolId, async (tx) => {
        if (dto.divisionId !== undefined) {
          await this.divisionFor(tx, name ?? existing.name, dto.divisionId);
        }
        return tx.class.update({
          where: { id },
          data: {
            name,
            orderIndex: dto.orderIndex,
            hasSections: dto.hasSections,
            notes: dto.notes,
            status: dto.status,
            // Undefined leaves the tier alone; null deliberately detaches the
            // class, which is how a school ungroups one.
            levelId: dto.levelId,
            stageId: dto.stageId,
            divisionId: dto.divisionId,
          },
        });
      })
      .catch(
        onUniqueViolation("A class with this name already exists in this year"),
      );
  }

  /**
   * The division a class of this name is in. A chosen one is checked and given
   * to the same name in every other year, so one grade never sits in two parts
   * of the school; unchosen, the class follows its name.
   */
  private async divisionFor(
    tx: Prisma.TransactionClient,
    name: string,
    chosen: string | null | undefined,
  ): Promise<string | null> {
    if (chosen === undefined) return divisionForClassName(tx, name);
    if (chosen !== null) {
      const known = await tx.schoolDivision.findFirst({
        where: { id: chosen },
        select: { id: true },
      });
      if (!known) throw new NotFoundException("Division not found");
    }
    await tx.class.updateMany({ where: { name }, data: { divisionId: chosen } });
    return chosen;
  }

  async remove(schoolId: string, id: string) {
    await this.findOne(schoolId, id);
    await this.prisma
      .forTenant(schoolId, (tx) => tx.class.delete({ where: { id } }))
      .catch(onRecordNotFound("Class not found"));
    return { success: true };
  }

  repairStructure(schoolId: string, academicYearId?: string) {
    if (academicYearId) {
      return this.structure.repairAcademicYear(schoolId, academicYearId);
    }
    return this.structure.repairAllYears(schoolId);
  }
}
