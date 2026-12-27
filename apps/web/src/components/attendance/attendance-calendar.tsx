"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { WEEK } from "@/lib/attendance/special-groups";
import {
  STATUS_LETTER,
  dayLabel,
  monthLabelOf,
  rateText,
  type HistoryDay,
} from "@/lib/attendance/student-history";
import type { StudentAttendanceStatus } from "@/lib/attendance/types";
import { useI18n } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";

export const STATUS_KEY = {
  PRESENT: "attendanceHistory.present",
  LATE: "attendanceHistory.late",
  ABSENT: "attendanceHistory.absent",
  EXCUSED: "attendanceHistory.excused",
} as const;

/** Present is quiet; the days somebody opens this page for are not. */
const FILL: Record<StudentAttendanceStatus, string> = {
  PRESENT: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  LATE: "bg-amber-400 text-amber-950",
  ABSENT: "bg-rose-600 text-white",
  EXCUSED: "bg-sky-600 text-white",
};

const MONTHS_FIRST = 6;

/** A calendar for each month that has a mark in it, newest first. */
export function AttendanceCalendars({
  rows,
  only,
}: {
  rows: HistoryDay[];
  /** Light up this status and quieten the rest. */
  only: StudentAttendanceStatus | "";
}) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const months = useMemo(() => {
    const by = new Map<string, HistoryDay[]>();
    for (const r of rows) {
      const month = r.date.slice(0, 7);
      const list = by.get(month);
      if (list) list.push(r);
      else by.set(month, [r]);
    }
    return [...by].sort(([a], [b]) => b.localeCompare(a));
  }, [rows]);

  return (
    <div className="space-y-3">
      <div className={cn("grid gap-3", months.length > 1 && "sm:grid-cols-2 lg:grid-cols-3")}>
        {(all ? months : months.slice(0, MONTHS_FIRST)).map(([month, marks]) => (
          <MonthCard key={month} month={month} marks={marks} only={only} />
        ))}
      </div>
      {!all && months.length > MONTHS_FIRST && (
        <div className="text-center">
          <Button variant="outline" onClick={() => setAll(true)}>
            {t("attendanceHistory.moreMonths", { n: months.length - MONTHS_FIRST })}
          </Button>
        </div>
      )}
    </div>
  );
}

function MonthCard({
  month,
  marks,
  only,
}: {
  month: string;
  marks: HistoryDay[];
  only: StudentAttendanceStatus | "";
}) {
  const { t, lang } = useI18n();
  const [y, m] = month.split("-").map(Number) as [number, number];
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = WEEK.indexOf(new Date(Date.UTC(y, m - 1, 1)).getUTCDay() as 0);
  const byDay = new Map<number, HistoryDay[]>();
  for (const r of marks) {
    const d = Number(r.date.slice(8, 10));
    byDay.set(d, [...(byDay.get(d) ?? []), r]);
  }
  const here = marks.filter((r) => r.status === "PRESENT" || r.status === "LATE").length;
  const absent = marks.filter((r) => r.status === "ABSENT").length;

  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold">{monthLabelOf(month, lang)}</h4>
        <p className="text-xs tabular-nums text-muted-foreground">
          {rateText(Math.round((here / marks.length) * 1000) / 10)}
          {absent > 0 && ` · ${absent} ${t("attendanceHistory.absent")}`}
        </p>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEK.map((d) => (
          <span key={d} className="truncate pb-0.5 text-[11px] text-muted-foreground">
            {t(`specialGroups.d${d}`)}
          </span>
        ))}
        {lead > 0 && <span style={{ gridColumn: `span ${lead}` }} />}
        {Array.from({ length }, (_, i) => (
          <DayCell key={i} day={i + 1} marks={byDay.get(i + 1)} only={only} />
        ))}
      </div>
    </div>
  );
}

function DayCell({
  day,
  marks,
  only,
}: {
  day: number;
  marks?: HistoryDay[];
  only: StudentAttendanceStatus | "";
}) {
  const { t, lang } = useI18n();
  const cell = "flex h-9 flex-col items-center justify-center rounded-md text-xs tabular-nums leading-none";
  if (!marks) return <span className={cn(cell, "text-muted-foreground/50")}>{day}</span>;

  const words = `${dayLabel(marks[0]!.date, lang)}: ${marks
    .map((r) => [r.shift, t(STATUS_KEY[r.status]), r.note].filter(Boolean).join(" – "))
    .join(", ")}`;
  const one = marks.every((r) => r.status === marks[0]!.status) ? marks[0]!.status : null;
  const lit = !only || marks.some((r) => r.status === only);
  return (
    <span
      role="img"
      aria-label={words}
      title={words}
      className={cn(
        cell,
        "font-semibold",
        !lit ? "text-muted-foreground/60" : one ? FILL[one] : "bg-secondary",
      )}
    >
      {day}
      {lit && one && one !== "PRESENT" && (
        <span className="mt-0.5 text-[10px] font-bold">{STATUS_LETTER[one]}</span>
      )}
      {/* A day with several roll calls that disagree shows each of them. */}
      {lit && !one && (
        <span className="mt-0.5 flex gap-px">
          {marks.map((r, i) => (
            <span
              key={i}
              className={cn("rounded-[3px] px-[3px] text-[9px] font-bold leading-3", FILL[r.status])}
            >
              {STATUS_LETTER[r.status]}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

const BAR: Record<StudentAttendanceStatus, string> = {
  PRESENT: "bg-emerald-500",
  LATE: "bg-amber-400",
  EXCUSED: "bg-sky-600",
  ABSENT: "bg-rose-600",
};

/** The one figure that matters, in words, and how it is made up. */
export function AttendanceHeadline({
  totals,
}: {
  totals: { present: number; late: number; absent: number; excused: number; total: number; rate: number | null };
}) {
  const { t } = useI18n();
  const parts = [
    ["PRESENT", totals.present],
    ["LATE", totals.late],
    ["EXCUSED", totals.excused],
    ["ABSENT", totals.absent],
  ] as const;
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-3xl font-bold tabular-nums leading-none">{rateText(totals.rate)}</span>
        <span className="text-sm text-muted-foreground">
          {t("attendanceHistory.attended", { n: totals.present + totals.late, total: totals.total })}
        </span>
      </p>
      <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
        {parts.map(([s, n]) => n > 0 && <span key={s} className={BAR[s]} style={{ flex: n }} />)}
      </div>
    </div>
  );
}

/** Each count is also the button that shows those days. */
export function StatusChips({
  totals,
  value,
  onChange,
}: {
  totals: { present: number; late: number; absent: number; excused: number; total: number };
  value: StudentAttendanceStatus | "";
  onChange: (s: StudentAttendanceStatus | "") => void;
}) {
  const { t } = useI18n();
  const chips = [
    ["", totals.total],
    ["PRESENT", totals.present],
    ["ABSENT", totals.absent],
    ["LATE", totals.late],
    ["EXCUSED", totals.excused],
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {chips.map(([s, n]) => (
        <button
          key={s}
          type="button"
          aria-pressed={value === s}
          onClick={() => onChange(s)}
          className={cn(
            "rounded-xl border bg-card px-3 py-2.5 text-start transition-colors hover:bg-secondary/60",
            value === s && "border-primary ring-1 ring-primary",
          )}
        >
          <span className="block text-xl font-bold tabular-nums leading-tight">{n}</span>
          <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            {s && (
              <span className={cn("inline-flex h-4 w-4 items-center justify-center rounded text-[10px] font-bold", FILL[s])}>
                {STATUS_LETTER[s]}
              </span>
            )}
            {s ? t(STATUS_KEY[s]) : t("attendanceHistory.allDays")}
          </span>
        </button>
      ))}
    </div>
  );
}
