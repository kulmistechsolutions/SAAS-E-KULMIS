"use client";

import { useEffect, useRef, useState } from "react";
import { Crown, Trophy } from "lucide-react";
import { AcademicYearSelect } from "@/components/academics/academic-year-select";
import { DivisionField } from "@/components/academics/division-select";
import { ExamNavBar } from "@/components/examinations/widgets";
import { ExportMenu } from "@/components/export/export-menu";
import { StudentAvatar } from "@/components/students/student-avatar";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useAcademicsState } from "@/lib/academics/store";
import { useAcademicYearSelect } from "@/lib/academics/year-select";
import {
  apiTopStudents,
  type TopGroup,
  type TopStudent,
  type TopStudents,
} from "@/lib/examinations/top-students";
import { useT } from "@/lib/i18n/provider";
import { useHydrated } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";

const SIZES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const label = "mb-1 block text-xs font-medium text-muted-foreground";
const fill = (text: string, n: number) => text.replaceAll("{n}", n.toLocaleString());
const titleOf = (g: TopGroup) => (g.sectionName ? `${g.className} — ${g.sectionName}` : g.className);
const keyOf = (g: TopGroup) => `${g.classId}|${g.sectionId ?? ""}`;

/** Gold, silver and bronze. */
const MEDALS = [
  { ring: "ring-amber-400", badge: "bg-amber-400 text-amber-950", step: "bg-amber-400/25", height: "h-20" },
  { ring: "ring-slate-400", badge: "bg-slate-300 text-slate-900", step: "bg-slate-400/25", height: "h-14" },
  { ring: "ring-orange-500", badge: "bg-orange-400 text-orange-950", step: "bg-orange-400/25", height: "h-10" },
];
const medal = (position: number) => MEDALS[Math.min(position, 3) - 1]!;

/** The best of every class, first to tenth. */
export default function TopStudentsPage() {
  const t = useT();
  const mounted = useHydrated();
  const { academicYears, activeDivisionId } = useAcademicsState();
  const { year, setYear } = useAcademicYearSelect();
  const yearId = academicYears.find((y) => y.name === year)?.id ?? "";
  const [exam, setExam] = useState("");
  const [by, setBy] = useState<"class" | "section">("class");
  const [top, setTop] = useState(10);
  const [classOn, setClassOn] = useState("");
  const [data, setData] = useState<TopStudents | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!yearId) return;
    let current = true;
    setState("loading");
    apiTopStudents({ academicYearId: yearId, divisionId: activeDivisionId, exam, by })
      .then((d) => {
        if (!current) return;
        setData(d);
        setState("ready");
      })
      .catch(() => current && setState("failed"));
    return () => {
      current = false;
    };
  }, [yearId, activeDivisionId, exam, by, attempt]);

  if (!mounted) return null;

  const all = (data?.groups ?? []).filter((g) => g.students.length > 0);
  const classes = [...new Map(all.map((g) => [g.classId, g.className])).entries()];
  const picked = classes.some(([id]) => id === classOn) ? classOn : "";
  const groups = all
    .filter((g) => !picked || g.classId === picked)
    .map((g) => ({ ...g, students: g.students.filter((s) => s.position <= top) }));
  const chosen = data?.exams.find((e) => e.key === data.exam);
  const examLabel = (e: TopStudents["exams"][number]) =>
    e.combined
      ? `${e.name} (${t("examinationsTopStudents.allTerms")})`
      : e.term
        ? `${e.name} — ${e.term}`
        : e.name;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-600 dark:text-amber-400">
            <Trophy className="h-7 w-7" />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t("examinationsTopStudents.title")}</h1>
            <p className="text-sm text-muted-foreground">{t("examinationsTopStudents.subtitle")}</p>
          </div>
        </div>
        <ExportMenu
          label={t("examinationsTopStudents.export")}
          disabled={state !== "ready" || groups.length === 0}
          spec={() => ({
            title: t("examinationsTopStudents.title"),
            fileName: `top-${top}-students`,
            orientation: "portrait",
            subtitle: [
              [year, chosen && examLabel(chosen)].filter(Boolean).join(" · "),
              fill(t("examinationsTopStudents.top"), top),
            ],
            columns: [
              { key: "cls", label: t("examinationsTopStudents.classFilter") },
              { key: "place", label: t("examinationsTopStudents.place"), align: "center" },
              { key: "code", label: t("examinationsTopStudents.code") },
              { key: "name", label: t("examinationsTopStudents.name") },
              { key: "total", label: t("examinationsTopStudents.total"), align: "center" },
              { key: "average", label: t("examinationsTopStudents.average"), align: "center" },
              { key: "grade", label: t("examinationsTopStudents.grade"), align: "center" },
            ],
            rows: groups.flatMap((g) =>
              g.students.map((s) => ({
                cls: titleOf(g),
                place: s.position,
                code: s.code,
                name: s.name,
                total: `${s.total} / ${s.totalMax}`,
                average: `${s.average}%`,
                grade: s.grade,
              })),
            ),
          })}
        />
      </div>

      <ExamNavBar />

      <div className="grid gap-3 rounded-2xl border bg-card p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <span className={label}>{t("examinationsTopStudents.academicYear")}</span>
          <AcademicYearSelect value={year} onChange={setYear} />
        </div>
        <DivisionField />
        <label>
          <span className={label}>{t("examinationsTopStudents.exam")}</span>
          <Select
            value={data?.exam ?? ""}
            disabled={!data?.exams.length}
            onChange={(e) => setExam(e.target.value)}
          >
            {!data?.exams.length && <option value="">—</option>}
            {data?.exams.map((e) => (
              <option key={e.key} value={e.key}>
                {examLabel(e)}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className={label}>{t("examinationsTopStudents.classFilter")}</span>
          <Select value={picked} onChange={(e) => setClassOn(e.target.value)}>
            <option value="">{t("examinationsTopStudents.allClasses")}</option>
            {classes.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className={label}>{t("examinationsTopStudents.rankBy")}</span>
          <Select value={by} onChange={(e) => setBy(e.target.value as typeof by)}>
            <option value="class">{t("examinationsTopStudents.byClass")}</option>
            <option value="section">{t("examinationsTopStudents.bySection")}</option>
          </Select>
        </label>
        <label>
          <span className={label}>{t("examinationsTopStudents.show")}</span>
          <Select value={top} onChange={(e) => setTop(Number(e.target.value))}>
            {SIZES.map((n) => (
              <option key={n} value={n}>
                {fill(t("examinationsTopStudents.top"), n)}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {state === "failed" ? (
        <div className="space-y-3 rounded-2xl border border-dashed px-4 py-16 text-center text-sm text-muted-foreground">
          <p>{t("examinationsTopStudents.failed")}</p>
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {t("examinationsTopStudents.retry")}
          </Button>
        </div>
      ) : state === "loading" && !data ? (
        <div className="grid gap-6 xl:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-96 animate-pulse rounded-2xl border bg-muted/50" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-4 py-20 text-center text-sm text-muted-foreground">
          <Trophy className="h-10 w-10 opacity-40" />
          <p className="max-w-md">{t("examinationsTopStudents.noMarks")}</p>
        </div>
      ) : (
        <div
          className={cn(
            "grid items-start gap-6 transition-opacity",
            groups.length > 1 && "xl:grid-cols-2",
            state === "loading" && "opacity-50",
          )}
        >
          {groups.map((g) => (
            <GroupCard key={keyOf(g)} group={g} />
          ))}
        </div>
      )}
    </div>
  );
}

function GroupCard({ group }: { group: TopGroup }) {
  const t = useT();
  const card = useRef<HTMLElement>(null);
  // Photos are asked for as a class comes into view, not four hundred at once.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        setSeen(true);
        io.disconnect();
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const podium = group.students.slice(0, 3);
  const rest = group.students.slice(3);
  return (
    <section ref={card} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <header className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
        <h2 className="min-w-0 truncate text-lg font-bold" title={titleOf(group)}>
          <bdi>{titleOf(group)}</bdi>
        </h2>
        <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
          {fill(t("examinationsTopStudents.ranked"), group.ranked)}
        </span>
      </header>

      <ol className="grid grid-cols-3 items-end gap-2 bg-gradient-to-b from-primary/5 to-transparent px-3 pt-7 sm:gap-4 sm:px-6">
        {podium.map((s, i) => {
          const m = medal(s.position);
          return (
            <li
              key={s.studentId}
              // First in the middle, second before it, third after.
              className={cn(
                "flex min-w-0 flex-col items-center text-center",
                i === 0 ? "order-2" : i === 1 ? "order-1" : "order-3",
                podium.length === 1 && "col-start-2",
              )}
            >
              <span className="relative">
                {s.position === 1 && (
                  <Crown className="absolute -top-6 start-1/2 h-6 w-6 -translate-x-1/2 fill-amber-400 text-amber-500 rtl:translate-x-1/2" />
                )}
                <StudentAvatar
                  name={s.name}
                  studentId={s.studentId}
                  hasPhoto={s.hasPhoto && seen}
                  className={cn("rounded-full ring-4", m.ring, i === 0 && "h-20 w-20 rounded-full text-3xl")}
                />
              </span>
              <p className="mt-3 line-clamp-3 w-full break-words text-sm font-semibold leading-tight" dir="auto" title={s.name}>
                {s.name}
              </p>
              <p className="mt-0.5 max-w-full truncate text-xs text-muted-foreground">{s.code}</p>
              <p className="mt-1 text-base font-extrabold tabular-nums" dir="ltr">
                {s.average}%
              </p>
              <Missing student={s} />
              <div className={cn("mt-2 flex w-full flex-col items-center rounded-t-xl pt-2", m.step, m.height)}>
                <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-sm font-extrabold", m.badge)}>
                  {s.position}
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      {rest.length > 0 && (
        <ol className="divide-y border-t">
          {rest.map((s) => (
            <li key={s.studentId} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <span
                className={cn(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums",
                  s.position <= 3 ? medal(s.position).badge : "bg-muted",
                )}
              >
                {s.position}
              </span>
              <StudentAvatar
                name={s.name}
                studentId={s.studentId}
                hasPhoto={s.hasPhoto && seen}
                size="sm"
                className="rounded-full"
              />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 break-words text-sm font-semibold leading-tight" title={s.name}>
                  <bdi>{s.name}</bdi>
                </p>
                <p className="text-xs text-muted-foreground sm:truncate">
                  {s.code} <Missing student={s} />
                </p>
              </div>
              <div className="shrink-0 text-end" dir="ltr">
                <p className="text-sm font-bold tabular-nums">{s.average}%</p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {s.total} / {s.totalMax}
                </p>
              </div>
              <span className="w-8 shrink-0 text-center text-sm font-bold text-primary">{s.grade}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** A place that may still change says so. */
function Missing({ student }: { student: TopStudent }) {
  const t = useT();
  if (student.missing === 0) return null;
  return (
    <span className="text-xs text-amber-700 dark:text-amber-400">
      {fill(t("examinationsTopStudents.missing"), student.missing)}
    </span>
  );
}
