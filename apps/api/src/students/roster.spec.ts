import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareNames } from "../common/names";
import { inNameOrder, rosterRanks, sectionRanks, type RosterRow } from "./roster";

/**
 * A student's S/N is their place in their class, A–Z — the order of every list
 * in the system, asked for by the schools.
 */
const row = (fullName: string, more: Partial<RosterRow> = {}): RosterRow => ({
  id: fullName,
  classId: "g5",
  fullName,
  code: fullName,
  status: "ACTIVE",
  ...more,
});
const order = (rows: RosterRow[]) => [...rosterRanks(rows).entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);

describe("A–Z", () => {
  it("does not put capitals before small letters", () => {
    expect(["Samiro", "abdi", "Zahra", "ayaan"].sort(compareNames)).toEqual(["abdi", "ayaan", "Samiro", "Zahra"]);
  });
  it("is not moved by stray spaces", () => {
    expect([" Zahra", "Ali  Omar", "Ali Bile"].sort(compareNames)).toEqual(["Ali Bile", "Ali  Omar", " Zahra"]);
  });
  it("reads numbers as numbers", () => {
    expect(["Grade 10", "Grade 2"].sort(compareNames)).toEqual(["Grade 2", "Grade 10"]);
  });
});

describe("the class S/N", () => {
  it("counts a class from 1 by name, whoever came first", () => {
    expect(order([row("Zahra"), row("abdi"), row("Mohamed")])).toEqual(["abdi", "Mohamed", "Zahra"]);
  });
  it("gives a newcomer the place of their name", () => {
    expect(order([row("Zahra"), row("abdi"), row("Bile")])).toEqual(["abdi", "Bile", "Zahra"]);
  });
  it("leaves no gap where somebody has left", () => {
    const r = rosterRanks([row("abdi"), row("Bile", { status: "TRANSFERRED" }), row("Zahra")]);
    expect([r.get("abdi"), r.get("Zahra"), r.get("Bile")]).toEqual([1, 2, 3]);
  });
  it("counts each class on its own, and equal names by ID", () => {
    const r = rosterRanks([
      row("x", { fullName: "Ali", code: "STU0010" }),
      row("y", { fullName: "Ali", code: "STU0009" }),
      row("z", { classId: "g6" }),
    ]);
    expect([r.get("y"), r.get("x"), r.get("z")]).toEqual([1, 2, 1]);
  });
});

const service = readFileSync(join(__dirname, "students.service.ts"), "utf8");
const controller = readFileSync(join(__dirname, "students.controller.ts"), "utf8");
const migration = readFileSync(
  join(__dirname, "..", "..", "prisma", "migrations", "20261004090000_student_roster_order", "migration.sql"),
  "utf8",
);
const WEB = join(__dirname, "..", "..", "..", "web", "src");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

describe("replacing a student", () => {
  it("deletes and registers in one transaction, so a failure keeps the old student", () => {
    // The delete sits inside registerOnce's forTenant callback, before the
    // create — not in a separate call that would commit on its own.
    const body = service.slice(service.indexOf("async register("), service.indexOf("async replace("));
    const tx = body.indexOf("this.prisma.forTenant(schoolId, async (tx) =>");
    const del = body.indexOf("await tx.student.delete({ where: { id: row.id } });");
    const create = body.indexOf("await tx.student.create(");
    expect(tx).toBeGreaterThan(0);
    expect(del).toBeGreaterThan(tx);
    expect(create).toBeGreaterThan(del);
  });

  it("keeps the ID only when asked", () => {
    expect(service).toContain("old && replace?.keepCode");
  });

  it("does not hold a replacement to the plan's student limit", () => {
    expect(service).toContain("if (!replace) await this.subscriptions.assertCanAddStudent(schoolId);");
  });

  it("removes the old family only if the newcomer is not theirs", () => {
    expect(service).toContain("if (old.parentId !== student.parentId)");
  });

  it("is written to the audit log, with who did it", () => {
    expect(service).toContain('action: "STUDENT_REPLACED"');
    expect(controller).toContain("this.students.replace(me.schoolId, id, parsed.data, {");
  });

  it("is held to the people who may delete students", () => {
    const at = controller.indexOf('@Post(":id/replace")');
    const head = controller.slice(controller.lastIndexOf("@Roles", at), at);
    expect(head).toContain("UserRole.ADMINISTRATOR");
    expect(head).toContain('"students.delete"');
  });
});

describe("the register is kept", () => {
  it("backfills every existing student in the order they were entered", () => {
    expect(migration).toContain('UPDATE "students" SET "rosterAt" = "createdAt";');
  });

  it("notes when a student joined the class they were moved to", () => {
    expect(service).toContain("dto.classId !== undefined && dto.classId !== current.classId");
    expect(service).toContain("? { rosterAt: new Date() }");
  });

  it("ranks over the whole class, not over the filtered rows", () => {
    expect(service).toContain("where: { classId: { in: classIds } }");
  });
});

describe("the students list", () => {
  const page = read("app", "(app)", "students", "page.tsx");

  it("opens class by class, A–Z", () => {
    expect(page).toContain('useState<SortKey>("serial")');
    expect(page).toContain('useState<SortDir>("asc")');
  });

  it("shows the class S/N, not the row's place on the page", () => {
    expect(page).toContain("{s.serialNo ?? \"—\"}");
    expect(page).not.toContain("(currentPage - 1) * pageSize + i + 1");
  });

  it("offers the replacement from the delete dialog", () => {
    expect(page).toContain('label: t("studentReplace.action")');
    expect(page).toContain("replacing={replacing}");
  });

  it("lets the school keep the ID", () => {
    const form = read("components", "students", "student-form-dialog.tsx");
    expect(form).toContain("checked={keepCode}");
  });
});

describe("the numbers schools had already printed", () => {
  const restore = readFileSync(
    join(__dirname, "..", "..", "prisma", "migrations", "20261005090000_student_roster_restore_printed_order", "migration.sql"),
    "utf8",
  );

  it("puts students who were already there back newest first, as printed", () => {
    // alihsanpiss Grade 8 had STD0708 at 1 and STD0604 at 75 on paper.
    expect(restore).toContain(`TIMESTAMP '2000-01-01' + (t.cutoff - st."createdAt")`);
  });

  it("leaves anyone registered or moved since at the end, where they are", () => {
    expect(restore).toContain(`WHERE st."createdAt" <= t.cutoff`);
    expect(restore).toContain(`AND st."rosterAt" = st."createdAt"`);
  });
});

describe("a section of a class", () => {
  const rows = [
    row("abdi", { sectionId: "A" }),
    row("Bile", { sectionId: "B" }),
    row("Caasha", { sectionId: "A" }),
    row("Zahra", { sectionId: "B" }),
  ];
  it("numbers each section from 1, and leaves the class S/N alone", () => {
    const s = sectionRanks(rows);
    expect(rows.map((r) => s.get(r.id))).toEqual([1, 1, 2, 2]);
    expect(rows.map((r) => rosterRanks(rows).get(r.id))).toEqual([1, 2, 3, 4]);
  });

  it("gives no section number to a student without a section", () => {
    expect(sectionRanks([row("abdi")]).get("abdi")).toBeUndefined();
  });

  it("is what the list shows once a section is chosen", () => {
    const page = read("app", "(app)", "students", "page.tsx");
    expect(page).toContain("? { ...s, serialNo: s.sectionSerialNo }");
  });
});

describe("one S/N everywhere", () => {
  it("numbers a sheet as the students page numbers its active students", () => {
    const rows = [row("Zahra"), row("abdi"), row("Bile", { status: "INACTIVE" }), row("Mohamed")];
    const ranks = rosterRanks(rows);
    const sheet = inNameOrder(rows.filter((r) => r.status === "ACTIVE"));
    expect(sheet.map((s) => [s.id, s.serialNo])).toEqual([["abdi", 1], ["Mohamed", 2], ["Zahra", 3]]);
    expect(sheet.every((s) => ranks.get(s.id) === s.serialNo)).toBe(true);
  });

  it("is what attendance and mark entry use", () => {
    const att = readFileSync(join(__dirname, "..", "attendance", "student-attendance.service.ts"), "utf8");
    const exams = readFileSync(join(__dirname, "..", "examinations", "examinations.service.ts"), "utf8");
    expect(att).toContain("const students = inNameOrder(");
    expect(exams).toContain("return inNameOrder(");
    const sheet = read("app", "(app)", "attendance", "students", "page.tsx");
    expect(sheet).toContain("{r.serialNo ?? i + 1}");
    const marks = read("components", "examinations", "mark-entry-table.tsx");
    expect(marks).toContain("{st.serialNo ?? i + 1}");
  });
});
