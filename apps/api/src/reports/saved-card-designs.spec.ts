import { Reflector } from "@nestjs/core";
import { Prisma } from "@prisma/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RolesGuard } from "../auth/roles.guard";
import { SavedCardDesignsController } from "./saved-card-designs.controller";
import { SavedCardDesignsService, createSavedDesignSchema, updateSavedDesignSchema } from "./saved-card-designs.service";

const settings = {
  design: { accent: "#1d4ed8", width: 86, height: 54, elements: [{ id: "a", type: "field", field: "studentName", x: 1, y: 1, w: 20, h: 4 }] },
  layout: { cardsPerPage: 8, orientation: "LANDSCAPE", sizeId: "STANDARD", customWidth: 86, customHeight: 54, gap: 6, margin: 10, showCutLines: true },
  accent: "#b91c1c",
  labels: { cardTitle: "Student ID", idLabel: "ID", footerText: "Return if found" },
  custom: { line1: "", line2: "" },
  examOffice: "Exam Office",
};
const input = createSavedDesignSchema.parse({ name: " Main ", cardType: "STUDENT_ID", styleId: "modern-blue", settings });

type Row = { id: string; schoolId: string; name: string; lockedAt: Date | null; updatedAt: Date; [k: string]: unknown };

/** A small table that honours the where clauses the service relies on. */
function make() {
  const rows: Row[] = [];
  const hit = (where: Record<string, unknown>) =>
    rows.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v));
  const table = {
    findMany: async ({ where }: any) => hit(where),
    findFirst: async ({ where }: any) => hit(where)[0] ?? null,
    count: async ({ where }: any) => hit(where).length,
    create: async ({ data }: any) => {
      if (hit({ schoolId: data.schoolId, name: data.name }).length) {
        throw new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" });
      }
      const row = { id: `d${rows.length}`, lockedAt: null, updatedAt: new Date(), ...data };
      rows.push(row);
      return row;
    },
    updateMany: async ({ where, data }: any) => {
      const found = hit(where);
      found.forEach((r) => Object.assign(r, data));
      return { count: found.length };
    },
    deleteMany: async ({ where }: any) => {
      const found = hit(where);
      found.forEach((r) => rows.splice(rows.indexOf(r), 1));
      return { count: found.length };
    },
  };
  return new SavedCardDesignsService({ forTenant: (_: string, fn: any) => fn({ savedCardDesign: table }) } as never);
}

describe("ID card designs kept by name", () => {
  it("keep the whole card, for every division unless some are chosen", async () => {
    const svc = make();
    const made = await svc.create("s", "u", input);
    expect(made).toMatchObject({ name: "Main", settings, divisionIds: [], locked: false });
    const moved = await svc.update("s", "u", made.id, { divisionIds: ["hq", "tq"] });
    expect(moved.divisionIds).toEqual(["hq", "tq"]);
  });

  it("refuse every change while locked, and take them again once unlocked", async () => {
    const svc = make();
    const { id } = await svc.create("s", "u", input);
    expect((await svc.setLocked("s", id, true)).locked).toBe(true);
    await expect(svc.update("s", "u", id, { name: "Other" })).rejects.toThrow("locked");
    await expect(svc.update("s", "u", id, { settings: input.settings })).rejects.toThrow("locked");
    await expect(svc.remove("s", id)).rejects.toThrow("locked");
    expect((await svc.list("s"))[0]).toMatchObject({ name: "Main", locked: true });
    await svc.setLocked("s", id, false);
    await svc.update("s", "u", id, { name: "Other" });
    expect(await svc.remove("s", id)).toEqual({ removed: 1 });
  });

  it("belong to one school", async () => {
    const svc = make();
    const { id } = await svc.create("s", "u", input);
    expect(await svc.list("other")).toEqual([]);
    await expect(svc.update("other", "u", id, { name: "Mine" })).rejects.toThrow("not found");
    await expect(svc.setLocked("other", id, true)).rejects.toThrow("not found");
    await expect(svc.remove("other", id)).rejects.toThrow("not found");
  });

  it("do not share a name", async () => {
    const svc = make();
    await svc.create("s", "u", input);
    await expect(svc.create("s", "u", input)).rejects.toThrow("already has this name");
  });

  it("are checked before they are kept, and the lock is not a field to send", () => {
    expect(createSavedDesignSchema.safeParse({ ...input, settings: { ...settings, accent: '"><script>' } }).success).toBe(false);
    expect(updateSavedDesignSchema.safeParse({ locked: false, lockedAt: null }).success).toBe(false);
  });

  it("are locked and unlocked by an administrator only, whatever else a role may print", () => {
    const guard = new RolesGuard(new Reflector());
    const may = (key: keyof SavedCardDesignsController, role: string) => {
      try {
        return guard.canActivate({
          getHandler: () => SavedCardDesignsController.prototype[key],
          getClass: () => SavedCardDesignsController,
          switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
        } as never);
      } catch {
        return false;
      }
    };
    const roles = ["SUPER_ADMINISTRATOR", "ADMINISTRATOR", "EXAM_MANAGER", "ACADEMIC_MANAGER", "FINANCE_OFFICER", "TEACHER", "PARENT"];
    for (const key of ["lock", "unlock"] as const) {
      expect(roles.filter((r) => may(key, r))).toEqual(["SUPER_ADMINISTRATOR", "ADMINISTRATOR"]);
    }
    for (const key of ["create", "update", "remove"] as const) {
      expect(roles.filter((r) => may(key, r))).toEqual(["SUPER_ADMINISTRATOR", "ADMINISTRATOR", "EXAM_MANAGER"]);
    }
  });

  it("sit behind forced row level security", () => {
    const sql = readFileSync(join(__dirname, "../../prisma/migrations/20261229150000_saved_card_designs/migration.sql"), "utf8");
    expect(sql).toContain('ALTER TABLE "saved_card_designs" FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('WITH CHECK ("schoolId" = current_setting');
  });
});
