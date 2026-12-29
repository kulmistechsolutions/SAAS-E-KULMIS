import { byName, compareNames, comparePeople } from "../common/names";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { MarkSpecialAttendanceInput, SaveSpecialGroupInput } from "@ekulmis/shared";
import type { AuthUser } from "../auth/auth.types";
import { PermissionsService } from "../permissions/permissions.service";
import { PrismaService } from "../prisma/prisma.service";
import { ScopeService } from "../scope/scope.service";
import { historyWhere, noteFor, totalsOf, type HistoryFilters } from "./student-history";

type Tx = Parameters<Parameters<PrismaService["forTenant"]>[1]>[0];

/** How far back somebody assigned to a group may still take or correct it. */
export const STAFF_BACK_DAYS = 7;
const DAY = 86_400_000;

const STUDENT = {
  id: true,
  code: true,
  fullName: true,
  phone: true,
  status: true,
  class: { select: { name: true } },
  section: { select: { name: true } },
  parent: { select: { name: true, phone: true } },
} as const;

/** The day a register is for, as the database stores it. */
export function registerDay(value: string, manager: boolean, now = Date.now()): Date {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException("That is not a valid date.");
  }
  // Most schools are stored as UTC while sitting ahead of it, so their today
  // may already be tomorrow here.
  if (day.getTime() > now + DAY) {
    throw new BadRequestException("Attendance cannot be taken for a day that has not come yet.");
  }
  if (!manager && day.getTime() < now - (STAFF_BACK_DAYS + 1) * DAY) {
    throw new BadRequestException(
      `This register is more than ${STAFF_BACK_DAYS} days old. Ask the administrator to change it.`,
    );
  }
  return day;
}

/**
 * Special attendance: groups of students drawn from any classes, each with its
 * own meetings, its own people and its own register.
 *
 * Reads and writes only the special_* tables. The class registers, the shifts
 * and every student's own percentage neither see this nor are changed by it.
 *
 * Whoever may approve attendance (the administrator) runs every group;
 * everybody else reaches only the groups they were assigned to.
 */
@Injectable()
export class SpecialGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly scope: ScopeService,
  ) {}

  async isManager(me: AuthUser): Promise<boolean> {
    return (
      me.role === "SUPER_ADMINISTRATOR" ||
      this.permissions.can(me.schoolId, me.permissionRole, "attendance.approve")
    );
  }

  private mine(me: AuthUser, manager: boolean) {
    return manager ? {} : { status: "ACTIVE" as const, staff: { some: { userId: me.userId } } };
  }

  /** The group, when this person may see it. Another's group does not exist. */
  private async reach(tx: Tx, me: AuthUser, manager: boolean, id: string) {
    const group = await tx.specialGroup.findFirst({
      where: { id, ...this.mine(me, manager) },
      select: { id: true, name: true, status: true },
    });
    if (!group) throw new NotFoundException("That group is not one you can open.");
    return group;
  }

  async list(me: AuthUser, date?: string) {
    const manager = await this.isManager(me);
    const day = date ? registerDay(date, true) : null;
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      const groups = await tx.specialGroup.findMany({
        where: this.mine(me, manager),
        include: {
          sessions: { where: { status: "ACTIVE" }, orderBy: { orderIndex: "asc" } },
          staff: { include: { user: { select: { id: true, fullName: true, username: true } } } },
          _count: { select: { members: { where: { student: { status: "ACTIVE" } } } } },
        },
        orderBy: [{ status: "asc" }, { name: "asc" }],
      });
      const taken = day
        ? await tx.specialAttendance.groupBy({
            by: ["sessionId"],
            where: { date: day, groupId: { in: groups.map((g) => g.id) } },
            _count: { _all: true },
          })
        : [];
      const takenOf = new Map(taken.map((r) => [r.sessionId, r._count._all]));
      return {
        canManage: manager,
        groups: groups.map((g) => ({
          id: g.id,
          name: g.name,
          description: g.description,
          status: g.status,
          students: g._count.members,
          staff: g.staff.map((s) => ({ id: s.user.id, name: s.user.fullName || s.user.username })),
          sessions: g.sessions.map((s) => ({ ...sessionOf(s), taken: takenOf.get(s.id) ?? 0 })),
        })),
      };
    });
  }

  async detail(me: AuthUser, id: string) {
    const manager = await this.isManager(me);
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      await this.reach(tx, me, manager, id);
      const g = await tx.specialGroup.findUniqueOrThrow({
        where: { id },
        include: {
          // Closed meetings too: their registers are still in the reports.
          sessions: { orderBy: { orderIndex: "asc" } },
          staff: { include: { user: { select: { id: true, fullName: true, username: true } } } },
          members: {
            where: { student: { status: "ACTIVE" } },
            include: { student: { select: STUDENT } },
            orderBy: { student: { fullName: "asc" } },
          },
        },
      });
      return {
        id: g.id,
        name: g.name,
        description: g.description,
        status: g.status,
        canManage: manager,
        staff: g.staff.map((s) => ({ id: s.user.id, name: s.user.fullName || s.user.username })),
        sessions: g.sessions.map(sessionOf),
        students: byName(g.members, (m) => m.student.fullName).map((m) => studentOf(m.student)),
      };
    });
  }

  /** People who could take a group's register: whoever may take any register. */
  async assignable(schoolId: string) {
    const users = await this.prisma.forTenant(schoolId, (tx) =>
      tx.user.findMany({
        where: { status: "ACTIVE", role: { notIn: ["PARENT", "STUDENT"] } },
        select: { id: true, username: true, fullName: true, role: true, customRoleId: true },
        orderBy: { fullName: "asc" },
      }).then((rows) => byName(rows, (r) => r.fullName || r.username)),
    );
    const may = new Map<string, boolean>();
    for (const u of users) {
      const role = u.customRoleId ?? u.role;
      if (!may.has(role)) {
        may.set(
          role,
          u.role === "SUPER_ADMINISTRATOR" ||
            (await this.permissions.can(schoolId, role, "attendance.create")),
        );
      }
    }
    return users
      .filter((u) => may.get(u.customRoleId ?? u.role))
      .map((u) => ({ id: u.id, name: u.fullName || u.username, username: u.username, role: u.role }));
  }

  /** The students a group can be made from, across every class and division. */
  async candidates(me: AuthUser) {
    const scope = await this.scope.attendanceScope(me);
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      const rows = await tx.student.findMany({
        where: { status: "ACTIVE", ...this.scope.studentWhere(scope) },
        select: {
          id: true,
          code: true,
          fullName: true,
          class: { select: { name: true, orderIndex: true } },
          section: { select: { name: true } },
        },
        orderBy: [{ class: { orderIndex: "asc" } }, { fullName: "asc" }],
      });
      rows.sort(
        (a, b) =>
          a.class.orderIndex - b.class.orderIndex ||
          compareNames(a.class.name, b.class.name) ||
          comparePeople(a, b),
      );
      return rows.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.fullName,
        className: s.class.name,
        section: s.section?.name ?? null,
      }));
    });
  }

  async create(me: AuthUser, input: SaveSpecialGroupInput) {
    await this.checkStaff(me.schoolId, input.staffUserIds);
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      await this.nameFree(tx, input.name);
      const group = await tx.specialGroup.create({
        data: {
          schoolId: me.schoolId,
          name: input.name,
          description: input.description || null,
          status: input.status,
          createdByUserId: me.userId,
        },
      });
      await tx.specialGroupSession.createMany({
        data: input.sessions.map((s, i) => ({
          schoolId: me.schoolId,
          groupId: group.id,
          ...sessionData(s, i),
        })),
      });
      await tx.specialGroupStaff.createMany({
        data: [...new Set(input.staffUserIds)].map((userId) => ({
          schoolId: me.schoolId,
          groupId: group.id,
          userId,
        })),
      });
      return { id: group.id };
    });
  }

  async update(me: AuthUser, id: string, input: SaveSpecialGroupInput) {
    const before = await this.prisma.forTenant(me.schoolId, (tx) =>
      tx.specialGroupStaff.findMany({ where: { groupId: id }, select: { userId: true } }),
    );
    const had = new Set(before.map((s) => s.userId));
    // Somebody already assigned may have lost the permission since; that must
    // not stop the school from saving the group's name.
    await this.checkStaff(me.schoolId, input.staffUserIds.filter((u) => !had.has(u)));

    return this.prisma.forTenant(me.schoolId, async (tx) => {
      await this.reach(tx, me, true, id);
      await this.nameFree(tx, input.name, id);
      const sessions = await tx.specialGroupSession.findMany({
        where: { groupId: id },
        select: { id: true, status: true, _count: { select: { records: true } } },
      });
      const known = new Map(sessions.map((s) => [s.id, s]));
      if (input.sessions.some((s) => s.id && !known.has(s.id))) {
        throw new BadRequestException("One of the times was changed by somebody else. Reload the page.");
      }

      await tx.specialGroup.update({
        where: { id },
        data: { name: input.name, description: input.description || null, status: input.status },
      });
      for (const [i, s] of input.sessions.entries()) {
        const data = sessionData(s, i);
        if (s.id) {
          await tx.specialGroupSession.update({ where: { id: s.id }, data: { ...data, status: "ACTIVE" } });
        } else {
          await tx.specialGroupSession.create({ data: { schoolId: me.schoolId, groupId: id, ...data } });
        }
      }
      // A time taken off the form goes; one that has registers is only closed.
      const kept = new Set(input.sessions.flatMap((s) => s.id ?? []));
      const gone = sessions.filter((s) => !kept.has(s.id));
      const close = gone.filter((s) => s._count.records > 0).map((s) => s.id);
      const drop = gone.filter((s) => s._count.records === 0).map((s) => s.id);
      if (close.length) {
        await tx.specialGroupSession.updateMany({ where: { id: { in: close } }, data: { status: "INACTIVE" } });
      }
      if (drop.length) await tx.specialGroupSession.deleteMany({ where: { id: { in: drop } } });

      await tx.specialGroupStaff.deleteMany({
        where: { groupId: id, userId: { notIn: input.staffUserIds } },
      });
      const add = [...new Set(input.staffUserIds)].filter((u) => !had.has(u));
      if (add.length) {
        await tx.specialGroupStaff.createMany({
          data: add.map((userId) => ({ schoolId: me.schoolId, groupId: id, userId })),
          skipDuplicates: true,
        });
      }
      return { id };
    });
  }

  /** Only a group nobody has taken attendance for; any other is closed. */
  remove(me: AuthUser, id: string) {
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      const group = await this.reach(tx, me, true, id);
      if (await tx.specialAttendance.count({ where: { groupId: id } })) {
        throw new ConflictException(
          "This group already has attendance, so it cannot be deleted. Close it instead: its reports stay.",
        );
      }
      await tx.specialGroup.delete({ where: { id } });
      return { id, name: group.name };
    });
  }

  /** A student who leaves the group keeps the attendance taken while in it. */
  async members(me: AuthUser, id: string, add: string[], remove: string[]) {
    const scope = await this.scope.attendanceScope(me);
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      await this.reach(tx, me, true, id);
      const removed = remove.length
        ? await tx.specialGroupMember.deleteMany({ where: { groupId: id, studentId: { in: remove } } })
        : { count: 0 };
      let added = 0;
      if (add.length) {
        // Read back through the school's own rows: an id from anywhere else
        // is simply not found.
        const found = await tx.student.findMany({
          where: { id: { in: add }, status: "ACTIVE", ...this.scope.studentWhere(scope) },
          select: { id: true },
        });
        if (found.length !== new Set(add).size) {
          throw new BadRequestException("Some of those students are not active in this school.");
        }
        added = (
          await tx.specialGroupMember.createMany({
            data: found.map((s) => ({ schoolId: me.schoolId, groupId: id, studentId: s.id })),
            skipDuplicates: true,
          })
        ).count;
      }
      return { added, removed: removed.count };
    });
  }

  async register(me: AuthUser, id: string, sessionId: string, date: string) {
    const manager = await this.isManager(me);
    const day = registerDay(date, true);
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      await this.reach(tx, me, manager, id);
      const session = await tx.specialGroupSession.findFirst({ where: { id: sessionId, groupId: id } });
      if (!session) throw new NotFoundException("That time is not one of this group's.");
      const marks = await tx.specialAttendance.findMany({
        where: { sessionId, date: day },
        select: { studentId: true, status: true, note: true, markedByUserId: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
      });
      const by = marks[0]?.markedByUserId
        ? await tx.user.findFirst({
            where: { id: marks[0].markedByUserId },
            select: { fullName: true, username: true },
          })
        : null;
      return {
        marks: marks.map((m) => ({ studentId: m.studentId, status: m.status, note: m.note })),
        takenBy: by ? by.fullName || by.username : null,
        takenAt: marks[0]?.updatedAt ?? null,
      };
    });
  }

  async mark(me: AuthUser, id: string, input: MarkSpecialAttendanceInput) {
    const manager = await this.isManager(me);
    const day = registerDay(input.date, manager);
    const wanted = new Map(input.records.map((r) => [r.studentId, r.status]));
    const notes = new Map(input.records.map((r) => [r.studentId, noteFor(r.status, r.note)]));
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      const group = await this.reach(tx, me, manager, id);
      if (group.status !== "ACTIVE") throw new BadRequestException("This group is closed.");
      const session = await tx.specialGroupSession.findFirst({
        where: { id: input.sessionId, groupId: id, status: "ACTIVE" },
        select: { id: true },
      });
      if (!session) throw new NotFoundException("That time is not one of this group's.");
      const members = await tx.specialGroupMember.findMany({
        where: { groupId: id, studentId: { in: [...wanted.keys()] }, student: { status: "ACTIVE" } },
        select: { studentId: true },
      });
      if (members.length !== wanted.size) {
        throw new BadRequestException("The group's students have changed. Reload the page and try again.");
      }

      const existing = await tx.specialAttendance.findMany({
        where: { sessionId: session.id, date: day, studentId: { in: [...wanted.keys()] } },
        select: { id: true, studentId: true, status: true, note: true },
      });
      const have = new Set(existing.map((e) => e.studentId));
      const fresh = [...wanted].filter(([studentId]) => !have.has(studentId));
      const created = await tx.specialAttendance.createMany({
        data: fresh.map(([studentId, status]) => ({
          schoolId: me.schoolId,
          groupId: id,
          sessionId: session.id,
          studentId,
          date: day,
          status,
          note: notes.get(studentId),
          markedByUserId: me.userId,
        })),
        skipDuplicates: true,
      });
      // One statement per status, not one per student: the database is far away.
      const changed = new Map<string, string[]>();
      for (const e of existing) {
        const status = wanted.get(e.studentId)!;
        if (status !== e.status) changed.set(status, [...(changed.get(status) ?? []), e.id]);
      }
      let updated = 0;
      for (const [status, ids] of changed) {
        updated += (
          await tx.specialAttendance.updateMany({
            where: { id: { in: ids } },
            data: { status: status as "PRESENT", markedByUserId: me.userId },
          })
        ).count;
      }
      // A note is each student's own, so these go one by one; they are few.
      for (const e of existing) {
        const note = notes.get(e.studentId);
        if (note === undefined || note === e.note) continue;
        await tx.specialAttendance.update({
          where: { id: e.id },
          data: { note, markedByUserId: me.userId },
        });
        if (wanted.get(e.studentId) === e.status) updated += 1;
      }
      return { created: created.count, updated, group: group.name };
    });
  }

  /** The reason of one excused day, for whoever may correct that register. */
  async setNote(me: AuthUser, id: string, recordId: string, note: string | null) {
    const manager = await this.isManager(me);
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      await this.reach(tx, me, manager, id);
      const row = await tx.specialAttendance.findFirst({
        where: { id: recordId, groupId: id },
        select: { date: true, status: true },
      });
      if (!row) throw new NotFoundException("That attendance record was not found.");
      if (row.status !== "EXCUSED") {
        throw new BadRequestException("A note can only be added to an excused day.");
      }
      registerDay(row.date.toISOString().slice(0, 10), manager);
      const text = noteFor("EXCUSED", note) ?? null;
      await tx.specialAttendance.update({ where: { id: recordId }, data: { note: text } });
      return { id: recordId, note: text };
    });
  }

  /** Every member's days in the group, and anybody marked in it since. */
  async report(me: AuthUser, id: string, f: HistoryFilters & { sessionId?: string; studentId?: string }) {
    const manager = await this.isManager(me);
    const one = f.studentId ? { studentId: f.studentId } : {};
    const where = {
      ...one,
      ...historyWhere({ dateFrom: f.dateFrom, dateTo: f.dateTo, status: f.status }),
    };
    return this.prisma.forTenant(me.schoolId, async (tx) => {
      const group = await this.reach(tx, me, manager, id);
      const [members, records] = [
        await tx.specialGroupMember.findMany({
          where: { groupId: id, ...one, student: { status: "ACTIVE" } },
          select: { studentId: true },
        }),
        await tx.specialAttendance.findMany({
          where: { groupId: id, ...(f.sessionId ? { sessionId: f.sessionId } : {}), ...where },
          select: {
            id: true,
            studentId: true,
            date: true,
            status: true,
            note: true,
            session: { select: { name: true, orderIndex: true } },
          },
        }),
      ];
      records.sort(
        (a, b) => a.date.getTime() - b.date.getTime() || a.session.orderIndex - b.session.orderIndex,
      );
      const inGroup = new Set(members.map((m) => m.studentId));
      const students = await tx.student.findMany({
        where: { id: { in: [...new Set([...inGroup, ...records.map((r) => r.studentId)])] } },
        select: STUDENT,
        orderBy: { fullName: "asc" },
      }).then((rows) => byName(rows, (r) => r.fullName));
      const byStudent = new Map<string, typeof records>();
      for (const r of records) {
        const list = byStudent.get(r.studentId);
        if (list) list.push(r);
        else byStudent.set(r.studentId, [r]);
      }
      return {
        group: group.name,
        sheets: students.map((s) => {
          const mine = byStudent.get(s.id) ?? [];
          const count: Record<string, number> = {};
          for (const r of mine) count[r.status] = (count[r.status] ?? 0) + 1;
          return {
            student: { ...studentOf(s), member: inGroup.has(s.id) },
            totals: totalsOf(count),
            rows: mine.map((r) => ({
              id: r.id,
              date: r.date.toISOString().slice(0, 10),
              status: r.status,
              note: r.note,
              shift: r.session.name,
              className: group.name,
            })),
          };
        }),
      };
    });
  }

  private async nameFree(tx: Tx, name: string, except?: string) {
    const same = await tx.specialGroup.findFirst({
      where: { name: { equals: name, mode: "insensitive" }, ...(except ? { id: { not: except } } : {}) },
      select: { id: true },
    });
    if (same) throw new ConflictException("There is already a group with that name.");
  }

  private async checkStaff(schoolId: string, userIds: string[]) {
    if (userIds.length === 0) return;
    const may = new Set((await this.assignable(schoolId)).map((u) => u.id));
    if (userIds.some((u) => !may.has(u))) {
      throw new BadRequestException("One of those people is not allowed to take attendance.");
    }
  }
}

function sessionData(s: SaveSpecialGroupInput["sessions"][number], orderIndex: number) {
  return {
    name: s.name,
    days: [...new Set(s.days)].sort((a, b) => a - b),
    startTime: s.startTime || null,
    endTime: s.endTime || null,
    orderIndex,
  };
}

function sessionOf(s: {
  id: string;
  name: string;
  days: number[];
  startTime: string | null;
  endTime: string | null;
  status: string;
}) {
  return { id: s.id, name: s.name, days: s.days, startTime: s.startTime, endTime: s.endTime, status: s.status };
}

function studentOf(s: {
  id: string;
  code: string;
  fullName: string;
  phone: string | null;
  class: { name: string } | null;
  section: { name: string } | null;
  parent: { name: string; phone: string } | null;
}) {
  return {
    id: s.id,
    code: s.code,
    name: s.fullName,
    className: s.class?.name ?? null,
    section: s.section?.name ?? null,
    parent: s.parent?.name ?? null,
    parentPhone: s.parent?.phone || s.phone || null,
  };
}
