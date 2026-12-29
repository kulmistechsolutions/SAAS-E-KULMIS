"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Check, Eye, Loader2, Pencil, Plus, Search, Trash2, UserMinus, UsersRound } from "lucide-react";
import { ExportMenu } from "@/components/export/export-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DocumentPreviewDialog } from "@/components/ui/document-preview-dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs } from "@/components/ui/tabs";
import { STUDENT_STATUSES, STUDENT_STATUS_STYLE } from "@/lib/attendance/format";
import {
  WEEK,
  apiDeleteGroup,
  apiGroupCandidates,
  apiGroupMembers,
  apiGroupRegister,
  apiGroupReport,
  apiSaveGroupNote,
  apiSaveGroupRegister,
  apiSpecialGroup,
  groupLabels,
  hoursText,
  localToday,
  sessionNow,
  weekdayOf,
  type GroupCandidate,
  type GroupDetail,
  type GroupSheet,
} from "@/lib/attendance/special-groups";
import { periodText, rateText, studentSheetsHtml } from "@/lib/attendance/student-history";
import type { StudentAttendanceStatus } from "@/lib/attendance/types";
import { useT } from "@/lib/i18n/provider";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ExcusedNoteInput } from "./excused-note";
import { PeriodFilter, initialPeriod, type PeriodValue } from "./period-filter";
import { SpecialGroupForm } from "./special-group-form";
import { AttendanceTotalsRow, StudentHistoryDialog, type HistorySource } from "./student-history-panel";
import { compareNames } from "@ekulmis/shared";

type Tab = "take" | "students" | "reports";
const FIELD =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";
const LABEL = "mb-1.5 block text-xs font-semibold text-foreground/80";
const STATUS_KEY = {
  PRESENT: "attendanceHistory.present",
  ABSENT: "attendanceHistory.absent",
  LATE: "attendanceHistory.late",
  EXCUSED: "attendanceHistory.excused",
} as const;

const matches = (s: { name: string; code: string; className: string | null }, q: string) =>
  `${s.name} ${s.code} ${s.className ?? ""}`.toLowerCase().includes(q.trim().toLowerCase());
const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** One group: its register, its students and its reports. */
export function SpecialGroupPage({ base }: { base: string }) {
  const t = useT();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("take");
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    setFailed(null);
    try {
      setGroup(await apiSpecialGroup(id));
    } catch (e) {
      setFailed(message(e, t("specialGroups.loadFailed")));
    }
  }, [id, t]);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("tab");
    if (asked === "students" || asked === "reports") setTab(asked);
    void load();
  }, [load]);

  async function remove() {
    if (!group || !window.confirm(t("specialGroups.deleteAsk", { name: group.name }))) return;
    try {
      await apiDeleteGroup(group.id);
      toast(t("specialGroups.deleted"), "success");
      router.push(base);
    } catch (e) {
      toast(message(e, t("specialGroups.loadFailed")), "error");
    }
  }

  if (failed && !group) {
    return (
      <div className="rounded-xl border p-10 text-center text-sm text-muted-foreground">
        <p>{failed}</p>
        <Button asChild variant="outline" className="mt-3">
          <Link href={base}>{t("specialGroups.backGroups")}</Link>
        </Button>
      </div>
    );
  }
  if (!group) {
    return (
      <p className="py-16 text-center text-sm text-muted-foreground">
        <Loader2 className="me-2 inline h-4 w-4 animate-spin" />
        {t("specialGroups.loading")}
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <Link
        href={base}
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t("specialGroups.backGroups")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <UsersRound className="h-6 w-6" />
          </span>
          <div>
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold">
              {group.name}
              {group.status === "INACTIVE" && <Badge tone="muted">{t("specialGroups.closed")}</Badge>}
            </h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t("specialGroups.studentCount", { n: group.students.length })}
              {group.staff.length > 0 && ` · ${group.staff.map((s) => s.name).join(", ")}`}
            </p>
            {group.sessions
              .filter((s) => s.status === "ACTIVE")
              .map((s) => (
                <p key={s.id} className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground/80">{s.name}</span>
                  {hoursText(s) && ` · ${hoursText(s)}`} ·{" "}
                  {WEEK.filter((d) => s.days.includes(d))
                    .map((d) => t(`specialGroups.d${d}`))
                    .join(", ")}
                </p>
              ))}
          </div>
        </div>
        {group.canManage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil className="me-2 h-4 w-4" /> {t("specialGroups.editGroup")}
            </Button>
            <Button variant="outline" className="text-rose-600" onClick={() => void remove()}>
              <Trash2 className="me-2 h-4 w-4" /> {t("specialGroups.delete")}
            </Button>
          </div>
        )}
      </div>

      <Tabs
        tabs={[
          { id: "take", label: t("specialGroups.take") },
          { id: "students", label: t("specialGroups.students") },
          { id: "reports", label: t("specialGroups.reports") },
        ]}
        active={tab}
        onChange={(next) => {
          if (dirty && !window.confirm(t("specialGroups.leaveUnsaved"))) return;
          setDirty(false);
          setTab(next as Tab);
        }}
      />

      {tab === "take" && (
        <TakeTab group={group} dirty={dirty} setDirty={setDirty} onAdd={() => setTab("students")} />
      )}
      {tab === "students" && <StudentsTab group={group} onChanged={load} />}
      {tab === "reports" && <ReportsTab group={group} />}

      {editing && (
        <SpecialGroupForm
          group={group}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("specialGroups.search")}
        className={cn(FIELD, "pe-3 ps-9")}
      />
    </div>
  );
}

function StudentName({ s }: { s: { name: string; code: string; className: string | null; section: string | null } }) {
  return (
    <div className="min-w-0">
      <p className="font-medium">{s.name}</p>
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{s.code}</span>
        {s.className && ` · ${s.className}`}
        {s.section && ` · ${s.section}`}
      </p>
    </div>
  );
}

function TakeTab({
  group,
  dirty,
  setDirty,
  onAdd,
}: {
  group: GroupDetail;
  dirty: boolean;
  setDirty: (d: boolean) => void;
  onAdd: () => void;
}) {
  const t = useT();
  const sessions = useMemo(() => group.sessions.filter((s) => s.status === "ACTIVE"), [group.sessions]);
  const [date, setDate] = useState(localToday);
  const [sessionId, setSessionId] = useState(() => sessionNow(sessions, localToday())?.id ?? "");
  const [marks, setMarks] = useState<Map<string, StudentAttendanceStatus>>(new Map());
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  const [takenBy, setTakenBy] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);

  // The time on screen may have been taken off the group meanwhile.
  const session = sessions.find((s) => s.id === sessionId) ?? sessions[0];
  const sid = session?.id;

  useEffect(() => {
    if (!sid || !date) return;
    let live = true;
    setState("loading");
    apiGroupRegister(group.id, sid, date)
      .then((r) => {
        if (!live) return;
        setMarks(new Map(r.marks.map((m) => [m.studentId, m.status])));
        setNotes(new Map(r.marks.map((m) => [m.studentId, m.note ?? ""])));
        setTakenBy(r.takenBy);
        setDirty(false);
        setState("ready");
      })
      .catch((e) => {
        if (!live) return;
        // Yesterday's marks must not stay on screen under today's date.
        setMarks(new Map());
        setNotes(new Map());
        setTakenBy(null);
        setState("failed");
        toast(message(e, t("specialGroups.loadFailed")), "error");
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.id, sid, date, attempt]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const leave = () => !dirty || window.confirm(t("specialGroups.leaveUnsaved"));
  const here = group.students;
  const shown = here.filter((s) => matches(s, search));
  const unmarked = here.filter((s) => !marks.has(s.id)).length;
  const busy = state !== "ready" || saving;

  function mark(ids: string[], status: StudentAttendanceStatus) {
    setMarks((was) => {
      const next = new Map(was);
      for (const id of ids) next.set(id, status);
      return next;
    });
    setDirty(true);
  }

  async function save() {
    if (!sid) return;
    setSaving(true);
    try {
      await apiSaveGroupRegister(group.id, {
        sessionId: sid,
        date,
        records: here.flatMap((s) => {
          const status = marks.get(s.id);
          if (!status) return [];
          const note = status === "EXCUSED" ? { note: notes.get(s.id) ?? "" } : {};
          return [{ studentId: s.id, status, ...note }];
        }),
      });
      toast(t("specialGroups.registerSaved"), "success");
      setDirty(false);
      setAttempt((n) => n + 1);
    } catch (e) {
      toast(message(e, t("specialGroups.loadFailed")), "error");
    } finally {
      setSaving(false);
    }
  }

  if (group.status === "INACTIVE") {
    return (
      <p className="rounded-xl border bg-secondary/20 p-8 text-center text-sm text-muted-foreground">
        {t("specialGroups.closedHelp")}
      </p>
    );
  }
  if (here.length === 0) {
    return (
      <div className="rounded-xl border bg-card p-10 text-center">
        <p className="text-sm text-muted-foreground">{t("specialGroups.noStudents")}</p>
        {group.canManage && (
          <Button className="mt-3" onClick={onAdd}>
            <Plus className="me-2 h-4 w-4" /> {t("specialGroups.addStudents")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid items-end gap-3 rounded-2xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Label className={LABEL}>{t("specialGroups.date")}</Label>
          <input
            type="date"
            value={date}
            max={localToday()}
            onChange={(e) => e.target.value && leave() && setDate(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <Label className={LABEL}>{t("specialGroups.time")}</Label>
          <Select value={sid ?? ""} onChange={(e) => leave() && setSessionId(e.target.value)}>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {[s.name, hoursText(s)].filter(Boolean).join(" · ")}
              </option>
            ))}
          </Select>
        </div>
        <div className="sm:col-span-2">
          <SearchBox value={search} onChange={setSearch} />
        </div>
      </div>

      {session && !session.days.includes(weekdayOf(date)) && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-800 dark:text-amber-300">
          {t("specialGroups.notScheduled")}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {STUDENT_STATUSES.map((s) => (
            <span key={s} className={cn("rounded-md border px-2 py-1 font-semibold", STUDENT_STATUS_STYLE[s])}>
              {t(STATUS_KEY[s])} {here.filter((x) => marks.get(x.id) === s).length}
            </span>
          ))}
          {unmarked > 0 && (
            <span className="text-muted-foreground">{t("specialGroups.unmarked", { n: unmarked })}</span>
          )}
          {takenBy && <span className="text-muted-foreground">{t("specialGroups.takenBy", { name: takenBy })}</span>}
        </div>
        <Button variant="outline" className="h-9" disabled={busy} onClick={() => mark(here.map((s) => s.id), "PRESENT")}>
          <Check className="me-2 h-4 w-4" /> {t("specialGroups.allPresent")}
        </Button>
      </div>

      {state === "failed" ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          <p>{t("specialGroups.loadFailed")}</p>
          <Button variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
            {t("specialGroups.retry")}
          </Button>
        </div>
      ) : (
        <ul className={cn("overflow-hidden rounded-2xl border bg-card", state === "loading" && "opacity-50")}>
          {shown.map((s, i) => (
            <li
              key={s.id}
              className="flex flex-col gap-2 border-b px-4 py-2.5 text-sm last:border-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-3">
                <span className="w-6 pt-0.5 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                <StudentName s={s} />
              </div>
              <div className="grid grid-cols-4 gap-1.5 sm:flex" role="group" aria-label={s.name}>
                {STUDENT_STATUSES.map((st) => {
                  const on = marks.get(s.id) === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      disabled={busy}
                      aria-pressed={on}
                      onClick={() => mark([s.id], st)}
                      className={cn(
                        "min-h-9 rounded-lg border px-2 text-xs font-semibold transition-colors sm:min-w-[76px]",
                        on ? cn(STUDENT_STATUS_STYLE[st], "ring-1 ring-current") : "text-muted-foreground hover:bg-secondary",
                      )}
                    >
                      {t(STATUS_KEY[st])}
                    </button>
                  );
                })}
              </div>
              {marks.get(s.id) === "EXCUSED" && (
                <ExcusedNoteInput
                  className="sm:ms-9"
                  student={s.name}
                  disabled={busy}
                  value={notes.get(s.id) ?? ""}
                  onChange={(v) => {
                    setNotes((was) => new Map(was).set(s.id, v));
                    setDirty(true);
                  }}
                />
              )}
            </li>
          ))}
          {shown.length === 0 && (
            <li className="p-8 text-center text-sm text-muted-foreground">{t("specialGroups.noMatch")}</li>
          )}
        </ul>
      )}

      {/* Only once there is something to save, so it never sits over a name for nothing. */}
      {dirty && (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <Button className="w-full shadow-lg sm:w-auto" disabled={busy} onClick={() => void save()}>
            {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {t(saving ? "specialGroups.saving" : "specialGroups.saveRegister")}
          </Button>
        </div>
      )}
    </div>
  );
}

function StudentsTab({ group, onChanged }: { group: GroupDetail; onChanged: () => Promise<void> }) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = group.students.filter((s) => matches(s, search));

  async function remove(id: string, name: string) {
    if (!window.confirm(t("specialGroups.removeAsk", { name }))) return;
    setBusy(id);
    try {
      await apiGroupMembers(group.id, { remove: [id] });
      toast(t("specialGroups.removed"), "success");
      await onChanged();
    } catch (e) {
      toast(message(e, t("specialGroups.loadFailed")), "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[220px] flex-1">
          <SearchBox value={search} onChange={setSearch} />
        </div>
        <ExportMenu
          disabled={shown.length === 0}
          spec={() => ({
            title: `Special Group: ${group.name}`,
            subtitle: [`${shown.length} students`],
            columns: [
              { key: "code", label: "ID" },
              { key: "name", label: "Student" },
              { key: "className", label: "Class" },
              { key: "section", label: "Section" },
              { key: "parentPhone", label: "Parent Phone" },
            ],
            rows: shown.map((s) => ({
              code: s.code,
              name: s.name,
              className: s.className ?? "—",
              section: s.section ?? "—",
              parentPhone: s.parentPhone ?? "—",
            })),
          })}
        />
        {group.canManage && (
          <Button onClick={() => setAdding(true)}>
            <Plus className="me-2 h-4 w-4" /> {t("specialGroups.addStudents")}
          </Button>
        )}
      </div>
      <ul className="overflow-hidden rounded-2xl border bg-card">
        {shown.map((s, i) => (
          <li key={s.id} className="flex items-center justify-between gap-3 border-b px-4 py-2.5 text-sm last:border-0">
            <div className="flex items-start gap-3">
              <span className="w-6 pt-0.5 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
              <StudentName s={s} />
            </div>
            {group.canManage && (
              <Button
                variant="ghost"
                className="h-8 shrink-0 px-2 text-xs text-rose-600"
                disabled={busy !== null}
                onClick={() => void remove(s.id, s.name)}
              >
                {busy === s.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserMinus className="h-4 w-4 sm:me-1.5" />
                )}
                <span className="hidden sm:inline">{t("specialGroups.remove")}</span>
              </Button>
            )}
          </li>
        ))}
        {shown.length === 0 && (
          <li className="p-10 text-center text-sm text-muted-foreground">
            {t(group.students.length ? "specialGroups.noMatch" : "specialGroups.noStudents")}
          </li>
        )}
      </ul>
      {adding && (
        <AddStudents
          group={group}
          onClose={() => setAdding(false)}
          onAdded={async () => {
            setAdding(false);
            await onChanged();
          }}
        />
      )}
    </div>
  );
}

/** Any active student of the school, a class at a time or all of them. */
function AddStudents({
  group,
  onClose,
  onAdded,
}: {
  group: GroupDetail;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const t = useT();
  const [all, setAll] = useState<GroupCandidate[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [className, setClassName] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    const inside = new Set(group.students.map((s) => s.id));
    apiGroupCandidates()
      .then((r) => live && setAll(r.filter((s) => !inside.has(s.id))))
      .catch((e) => live && setFailed(message(e, t("specialGroups.loadFailed"))));
    return () => {
      live = false;
    };
  }, [group.students, t]);

  const classes = useMemo(() => [...new Set((all ?? []).map((s) => s.className))], [all]);
  const shown = useMemo(
    () => (all ?? []).filter((s) => (!className || s.className === className) && matches(s, search)),
    [all, className, search],
  );
  const every = shown.length > 0 && shown.every((s) => chosen.has(s.id));

  async function add() {
    setSaving(true);
    try {
      const r = await apiGroupMembers(group.id, { add: [...chosen] });
      toast(t("specialGroups.added", { n: r.added }), "success");
      await onAdded();
    } catch (e) {
      toast(message(e, t("specialGroups.loadFailed")), "error");
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("specialGroups.addStudents")}
      description={group.name}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("specialGroups.cancel")}
          </Button>
          <Button onClick={() => void add()} disabled={saving || chosen.size === 0}>
            {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {t("specialGroups.addSelected", { n: chosen.size })}
          </Button>
        </>
      }
    >
      <div className="space-y-3 py-1">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select value={className} onChange={(e) => setClassName(e.target.value)}>
            <option value="">{t("specialGroups.allClasses")}</option>
            {classes.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <SearchBox value={search} onChange={setSearch} />
        </div>
        <div className="overflow-hidden rounded-xl border">
          <label className="flex cursor-pointer items-center gap-3 border-b bg-muted/60 px-3 py-2 text-xs font-semibold">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={every}
              disabled={shown.length === 0}
              onChange={() =>
                setChosen((was) => {
                  const next = new Set(was);
                  for (const s of shown) {
                    if (every) next.delete(s.id);
                    else next.add(s.id);
                  }
                  return next;
                })
              }
            />
            {t("specialGroups.selectAll")} ({shown.length})
          </label>
          <div className="h-[46dvh] overflow-y-auto">
            {failed || !all || shown.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {failed ?? t(all ? "specialGroups.noMatch" : "specialGroups.loading")}
              </p>
            ) : (
              shown.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-0 hover:bg-secondary/40"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-primary"
                    checked={chosen.has(s.id)}
                    onChange={() =>
                      setChosen((was) => {
                        const next = new Set(was);
                        if (!next.delete(s.id)) next.add(s.id);
                        return next;
                      })
                    }
                  />
                  <StudentName s={s} />
                </label>
              ))
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

type Show = "all" | "absent" | "low" | "none";

function ReportsTab({ group }: { group: GroupDetail }) {
  const t = useT();
  const [period, setPeriod] = useState<PeriodValue>(() => initialPeriod("thisMonth"));
  const [sessionId, setSessionId] = useState("");
  const [className, setClassName] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [search, setSearch] = useState("");
  const [sheets, setSheets] = useState<GroupSheet[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState<GroupSheet | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const { dateFrom, dateTo } = period;
  useEffect(() => {
    let live = true;
    setLoading(true);
    setFailed(null);
    apiGroupReport(group.id, { dateFrom, dateTo, shiftId: sessionId })
      .then((r) => live && setSheets(r.sheets))
      .catch((e) => {
        if (!live) return;
        setSheets(null);
        setFailed(message(e, t("specialGroups.loadFailed")));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.id, dateFrom, dateTo, sessionId, attempt]);

  const classes = useMemo(
    () => [...new Set((sheets ?? []).flatMap((s) => s.student.className ?? []))].sort(compareNames),
    [sheets],
  );
  const visible = (sheets ?? []).filter(
    ({ student, totals }) =>
      (!className || student.className === className) &&
      matches(student, search) &&
      (show === "all" ||
        (show === "absent" && totals.absent > 0) ||
        (show === "low" && totals.rate !== null && totals.rate < 75) ||
        (show === "none" && totals.total === 0)),
  );
  const sum = (k: "present" | "late" | "absent" | "excused" | "total") =>
    visible.reduce((n, s) => n + s.totals[k], 0);
  const total = sum("total");
  const totals = {
    present: sum("present"),
    late: sum("late"),
    absent: sum("absent"),
    excused: sum("excused"),
    total,
    rate: total ? Math.round(((sum("present") + sum("late")) / total) * 1000) / 10 : null,
  };
  const text = periodText(period);
  const labels = groupLabels(group.name);
  const time = group.sessions.find((s) => s.id === sessionId)?.name;
  const source: HistorySource = {
    load: async (studentId, q) => {
      const r = await apiGroupReport(group.id, { ...q, studentId });
      if (!r.sheets[0]) throw new Error(t("attendanceHistory.empty"));
      return r.sheets[0];
    },
    saveNote: (recordId, note) => apiSaveGroupNote(group.id, recordId, note),
    times: group.sessions,
    labels,
    placeLabel: t("specialGroups.group"),
    timeLabel: t("specialGroups.time"),
    allTimesLabel: t("specialGroups.allTimes"),
  };
  const idle = !loading && visible.length > 0;

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl border bg-card p-4">
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <PeriodFilter value={period} onChange={setPeriod} />
          {group.sessions.length > 1 && (
            <div>
              <Label className={LABEL}>{t("specialGroups.time")}</Label>
              <Select value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
                <option value="">{t("specialGroups.allTimes")}</option>
                {group.sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.status === "INACTIVE" ? ` (${t("specialGroups.closed")})` : ""}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <Label className={LABEL}>{t("attendanceHistory.class")}</Label>
            <Select value={className} onChange={(e) => setClassName(e.target.value)}>
              <option value="">{t("specialGroups.allClasses")}</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label className={LABEL}>{t("attendanceHistory.show")}</Label>
            <Select value={show} onChange={(e) => setShow(e.target.value as Show)}>
              <option value="all">{t("attendanceHistory.showAll")}</option>
              <option value="absent">{t("attendanceHistory.showAbsent")}</option>
              <option value="low">{t("attendanceHistory.showLow")}</option>
              <option value="none">{t("attendanceHistory.showNone")}</option>
            </Select>
          </div>
        </div>
        <SearchBox value={search} onChange={setSearch} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          disabled={!idle}
          onClick={() => setPreview(studentSheetsHtml(visible, text, labels))}
        >
          <Eye className="me-2 h-4 w-4" /> {t("attendanceHistory.viewAll")}
        </Button>
        <ExportMenu
          disabled={!idle}
          spec={() => ({
            title: labels.title,
            subtitle: [`Period: ${text}${time ? ` · Time: ${time}` : ""}${className ? ` · Class: ${className}` : ""}`],
            columns: [
              { key: "code", label: "ID" },
              { key: "name", label: "Student" },
              { key: "className", label: "Class" },
              { key: "parentPhone", label: "Parent Phone" },
              { key: "total", label: "Marked", align: "right" },
              { key: "present", label: "Present", align: "right" },
              { key: "late", label: "Late", align: "right" },
              { key: "absent", label: "Absent", align: "right" },
              { key: "excused", label: "Excused", align: "right" },
              { key: "rate", label: "Attendance %", align: "right" },
            ],
            rows: visible.map(({ student: s, totals: x }) => ({
              code: s.code,
              name: s.name,
              className: [s.className ?? "—", s.section].filter(Boolean).join(" · "),
              parentPhone: s.parentPhone ?? "—",
              total: x.total,
              present: x.present,
              late: x.late,
              absent: x.absent,
              excused: x.excused,
              rate: rateText(x.rate),
            })),
          })}
        />
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>

      <AttendanceTotalsRow totals={totals} />

      <div className={cn("overflow-x-auto rounded-2xl border bg-card scrollbar-slim", loading && "opacity-50")}>
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b bg-muted/60 text-xs text-foreground/80">
            <tr>
              <th className="w-12 px-4 py-3 text-start font-semibold">#</th>
              <th className="px-3 py-3 text-start font-semibold">{t("attendanceHistory.student")}</th>
              {(["daysMarked", "present", "late", "absent", "excused", "rate"] as const).map((k) => (
                <th key={k} className="px-3 py-3 text-end font-semibold">
                  {t(`attendanceHistory.${k}`)}
                </th>
              ))}
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {visible.map((s, i) => (
              <tr
                key={s.student.id}
                onClick={() => setOpened(s)}
                className="cursor-pointer border-t even:bg-muted/20 hover:bg-primary/5"
              >
                <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{i + 1}</td>
                <td className="min-w-[190px] px-3 py-2.5">
                  <StudentName s={s.student} />
                  {!s.student.member && (
                    <span className="text-xs text-amber-700 dark:text-amber-400">{t("specialGroups.left")}</span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-end tabular-nums">{s.totals.total}</td>
                <td className="px-3 py-2.5 text-end tabular-nums text-emerald-700 dark:text-emerald-400">{s.totals.present}</td>
                <td className="px-3 py-2.5 text-end tabular-nums text-amber-700 dark:text-amber-400">{s.totals.late}</td>
                <td className="px-3 py-2.5 text-end tabular-nums text-rose-700 dark:text-rose-400">{s.totals.absent}</td>
                <td className="px-3 py-2.5 text-end tabular-nums text-sky-700 dark:text-sky-400">{s.totals.excused}</td>
                <td className="px-3 py-2.5 text-end font-semibold tabular-nums">{rateText(s.totals.rate)}</td>
                <td className="px-4 py-2.5 text-end">
                  <Button
                    variant="outline"
                    className="h-8 whitespace-nowrap px-3 text-xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpened(s);
                    }}
                  >
                    <Eye className="me-1.5 h-3.5 w-3.5" /> {t("attendanceHistory.open")}
                  </Button>
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-14 text-center text-muted-foreground">
                  {failed ? (
                    <>
                      <p>{failed}</p>
                      <Button variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
                        {t("specialGroups.retry")}
                      </Button>
                    </>
                  ) : (
                    t(loading ? "specialGroups.loading" : "attendanceHistory.noStudents")
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <StudentHistoryDialog
        student={opened?.student ?? null}
        period={period}
        shiftId={sessionId}
        source={source}
        onClose={() => setOpened(null)}
      />
      <DocumentPreviewDialog
        open={preview !== null}
        title={group.name}
        description={`${visible.length} · ${text}`}
        html={preview}
        onClose={() => setPreview(null)}
      />
    </div>
  );
}
