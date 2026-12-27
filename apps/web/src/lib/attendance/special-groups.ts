"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type {
  AttendanceStudent,
  HistoryQuery,
  SheetLabels,
  StudentSheet,
} from "./student-history";
import type { StudentAttendanceStatus } from "./types";

export interface GroupSession {
  id: string;
  name: string;
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  startTime: string | null;
  endTime: string | null;
  status: "ACTIVE" | "INACTIVE";
}

export interface GroupPerson {
  id: string;
  name: string;
}

export interface GroupSummary {
  id: string;
  name: string;
  description: string | null;
  status: "ACTIVE" | "INACTIVE";
  students: number;
  staff: GroupPerson[];
  sessions: (GroupSession & { taken: number })[];
}

export interface GroupDetail extends Omit<GroupSummary, "students" | "sessions"> {
  canManage: boolean;
  sessions: GroupSession[];
  students: AttendanceStudent[];
}

export interface GroupCandidate {
  id: string;
  code: string;
  name: string;
  className: string;
  section: string | null;
}

export interface GroupInput {
  name: string;
  description: string | null;
  status: "ACTIVE" | "INACTIVE";
  sessions: {
    id?: string;
    name: string;
    days: number[];
    startTime: string | null;
    endTime: string | null;
  }[];
  staffUserIds: string[];
}

export interface GroupSheet extends StudentSheet {
  student: AttendanceStudent & { member: boolean };
}

const BASE = "/attendance-groups";
const at = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export const apiSpecialGroups = (date: string) =>
  api<{ canManage: boolean; groups: GroupSummary[] }>(`${BASE}?date=${date}`);
export const apiSpecialGroup = (id: string) => api<GroupDetail>(at(id));
export const apiGroupStaff = () =>
  api<(GroupPerson & { username: string; role: string })[]>(`${BASE}/staff`);
export const apiGroupCandidates = () => api<GroupCandidate[]>(`${BASE}/students`);

export const apiSaveGroup = (id: string | null, body: GroupInput) =>
  api<{ id: string }>(id ? at(id) : BASE, {
    method: id ? "PATCH" : "POST",
    body,
  });
export const apiDeleteGroup = (id: string) => api(at(id), { method: "DELETE" });
export const apiGroupMembers = (id: string, body: { add?: string[]; remove?: string[] }) =>
  api<{ added: number; removed: number }>(`${at(id)}/members`, {
    method: "POST",
    body,
  });

export interface GroupRegister {
  marks: { studentId: string; status: StudentAttendanceStatus; note?: string | null }[];
  takenBy: string | null;
  takenAt: string | null;
}
export const apiGroupRegister = (id: string, sessionId: string, date: string) =>
  api<GroupRegister>(`${at(id)}/register?sessionId=${encodeURIComponent(sessionId)}&date=${date}`);
export const apiSaveGroupRegister = (
  id: string,
  body: { sessionId: string; date: string; records: GroupRegister["marks"] },
) =>
  api<{ created: number; updated: number }>(`${at(id)}/register`, {
    method: "POST",
    body,
  });

export const apiSaveGroupNote = (id: string, recordId: string, note: string | null) =>
  api<{ id: string; note: string | null }>(`${at(id)}/records/${encodeURIComponent(recordId)}/note`, {
    method: "PATCH",
    body: { note },
  });

export function apiGroupReport(
  id: string,
  q: HistoryQuery & { studentId?: string },
): Promise<{ group: string; sheets: GroupSheet[] }> {
  const p = new URLSearchParams();
  const { shiftId, ...rest } = q;
  for (const [k, v] of Object.entries({ ...rest, sessionId: shiftId })) if (v) p.set(k, v);
  return api(`${at(id)}/report?${p}`);
}

/** Printed paper, which stays in English like every other document. */
export function groupLabels(group: string): SheetLabels {
  return {
    title: `Special Attendance: ${group}`,
    place: "Group",
    time: "Time",
    signature: "Group Teacher",
  };
}

/** The school week as it is read here, Saturday first. */
export const WEEK = [6, 0, 1, 2, 3, 4, 5] as const;

export function hoursText(s: { startTime: string | null; endTime: string | null }): string {
  return [s.startTime, s.endTime].filter(Boolean).join(" – ");
}

/** Today where the reader is, not in Greenwich. */
export function localToday(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The time to open on: the one going on, or the last one started today. */
export function sessionNow(sessions: GroupSession[], date: string): GroupSession | undefined {
  const day = weekdayOf(date);
  const here = sessions.filter((s) => s.days.includes(day));
  const now = new Date().toTimeString().slice(0, 5);
  const started = here.filter((s) => !s.startTime || s.startTime <= now);
  return started[started.length - 1] ?? here[0] ?? sessions[0];
}

/** Whether this person has any group, so the menu shows it only to them. */
export function useHasSpecialGroups(enabled: boolean): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    apiSpecialGroups(localToday())
      .then((r) => live && setHas(r.groups.length > 0))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [enabled]);
  return has;
}
