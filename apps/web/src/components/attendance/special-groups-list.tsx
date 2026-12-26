"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  CircleDashed,
  Loader2,
  Pencil,
  Plus,
  UserCheck,
  Users,
  UsersRound,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  WEEK,
  apiSpecialGroups,
  hoursText,
  localToday,
  weekdayOf,
  type GroupSummary,
} from "@/lib/attendance/special-groups";
import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";
import { SpecialGroupForm } from "./special-group-form";

/** Every group this person may see: all of them, or the ones they take. */
export function SpecialGroupsList({ base, back }: { base: string; back?: string }) {
  const t = useT();
  const router = useRouter();
  const [data, setData] = useState<{ canManage: boolean; groups: GroupSummary[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [form, setForm] = useState<{ group: GroupSummary | null } | null>(null);

  const load = useCallback(() => {
    setFailed(null);
    apiSpecialGroups(localToday())
      .then(setData)
      .catch((e) => setFailed(e instanceof Error ? e.message : t("specialGroups.loadFailed")));
  }, [t]);
  useEffect(load, [load]);

  const today = weekdayOf(localToday());

  return (
    <div className="space-y-5">
      {back && (
        <Link
          href={back}
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t("specialGroups.back")}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <UsersRound className="h-6 w-6" />
          </span>
          <div>
            <h1 className="text-xl font-bold">{t("specialGroups.title")}</h1>
            <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{t("specialGroups.subtitle")}</p>
          </div>
        </div>
        {data?.canManage && (
          <Button onClick={() => setForm({ group: null })}>
            <Plus className="me-2 h-4 w-4" /> {t("specialGroups.newGroup")}
          </Button>
        )}
      </div>

      {failed ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-center text-sm text-rose-700 dark:text-rose-400">
          <p>{failed}</p>
          <Button variant="outline" className="mt-3" onClick={load}>
            {t("specialGroups.retry")}
          </Button>
        </div>
      ) : !data ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          <Loader2 className="me-2 inline h-4 w-4 animate-spin" />
          {t("specialGroups.loading")}
        </p>
      ) : data.groups.length === 0 ? (
        <div className="rounded-2xl border bg-card p-10 text-center">
          <UsersRound className="mx-auto h-9 w-9 text-muted-foreground" />
          <p className="mt-3 font-medium">
            {t(data.canManage ? "specialGroups.noGroups" : "specialGroups.noneAssigned")}
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            {t(data.canManage ? "specialGroups.noGroupsHelp" : "specialGroups.noneAssignedHelp")}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.groups.map((g) => (
            <div key={g.id} className="flex flex-col rounded-2xl border bg-card p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`${base}/${g.id}`} className="font-semibold hover:text-primary">
                    {g.name}
                  </Link>
                  {g.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{g.description}</p>
                  )}
                </div>
                {g.status === "INACTIVE" ? (
                  <Badge tone="muted">{t("specialGroups.closed")}</Badge>
                ) : (
                  data.canManage && (
                    <Button
                      variant="ghost"
                      className="h-8 px-2"
                      aria-label={t("specialGroups.editGroup")}
                      title={t("specialGroups.editGroup")}
                      onClick={() => setForm({ group: g })}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )
                )}
              </div>

              <ul className="mt-3 space-y-2">
                {g.sessions.map((s) => {
                  const due = g.status === "ACTIVE" && s.days.includes(today);
                  return (
                    <li key={s.id} className="rounded-xl bg-secondary/40 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          {s.name}
                          {hoursText(s) && (
                            <span className="ms-2 font-normal tabular-nums text-muted-foreground">{hoursText(s)}</span>
                          )}
                        </span>
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1 font-medium",
                            s.taken > 0
                              ? "text-emerald-700 dark:text-emerald-400"
                              : due
                                ? "text-amber-700 dark:text-amber-400"
                                : "text-muted-foreground",
                          )}
                        >
                          {s.taken > 0 ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            due && <CircleDashed className="h-3.5 w-3.5" />
                          )}
                          {t(
                            s.taken > 0
                              ? "specialGroups.takenToday"
                              : due
                                ? "specialGroups.notTaken"
                                : "specialGroups.notToday",
                          )}
                        </span>
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        {WEEK.filter((d) => s.days.includes(d))
                          .map((d) => t(`specialGroups.d${d}`))
                          .join(" · ")}
                      </p>
                    </li>
                  );
                })}
              </ul>

              <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                <p className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" /> {t("specialGroups.studentCount", { n: g.students })}
                </p>
                <p className="flex items-center gap-1.5">
                  <UserCheck className="h-3.5 w-3.5 shrink-0" />
                  {g.staff.map((s) => s.name).join(", ") || t("specialGroups.noPeople")}
                </p>
              </div>

              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                {g.status === "ACTIVE" && (
                  <Button asChild className="h-9 flex-1 whitespace-nowrap px-3">
                    <Link href={`${base}/${g.id}`}>
                      {t("specialGroups.take")}
                    </Link>
                  </Button>
                )}
                <Button asChild variant="outline" className="h-9 flex-1">
                  <Link href={`${base}/${g.id}?tab=reports`}>{t("specialGroups.reports")}</Link>
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {form && (
        <SpecialGroupForm
          group={form.group}
          onClose={() => setForm(null)}
          onSaved={(id) => {
            setForm(null);
            // A new group is empty: straight to where its students are added.
            if (form.group) load();
            else router.push(`${base}/${id}?tab=students`);
          }}
        />
      )}
    </div>
  );
}
