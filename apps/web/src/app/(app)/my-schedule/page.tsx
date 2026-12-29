"use client";


import { useT } from "@/lib/i18n/provider";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import {
  PersonalTimetableView,
  type PersonalTimetableDto,
} from "@/components/timetable/personal-timetable";
import type { TeacherMe } from "@/lib/teachers/api";
import { loadTeacherMe } from "@/lib/teachers/session";
import { toast } from "@/lib/toast";
import { compareNames } from "@ekulmis/shared";

/**
 * A teacher's own week.
 *
 * Shows the published timetable when the school has one, and otherwise falls
 * back to the assignment list this page used to be. A school that has not
 * generated a timetable yet should not be left staring at an empty page while
 * there is still something useful to show.
 */
export default function MySchedulePage() {
  const tr = useT();
  const [timetables, setTimetables] = useState<PersonalTimetableDto[]>([]);
  const [me, setMe] = useState<TeacherMe | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([
      api<PersonalTimetableDto[]>("/teacher-portal/timetable"),
      loadTeacherMe(),
    ])
      .then(([tt, profile]) => {
        if (cancelled) return;
        if (tt.status === "fulfilled") setTimetables(tt.value);
        if (profile.status === "fulfilled") setMe(profile.value);
        if (tt.status === "rejected" && profile.status === "rejected") {
          toast("Could not load your schedule", "error");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(() => {
    if (!me) return [];
    return [...me.assignments].sort((a, b) => {
      const y = compareNames(a.academicYear.name, b.academicYear.name);
      if (y) return y;
      const c = compareNames(a.class.name, b.class.name);
      if (c) return c;
      return compareNames(a.subject.name, b.subject.name);
    });
  }, [me]);

  const hasTimetable = timetables.length > 0;
  const lessonCount = timetables.reduce((sum, t) => sum + t.lessons.length, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{tr("mySchedule.mySchedule")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasTimetable
            ? `Your weekly timetable — ${lessonCount} lessons.`
            : "Your assigned classes, sections, and subjects."}
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : hasTimetable ? (
        <PersonalTimetableView
          timetables={timetables}
          emptyMessage="No timetable published yet."
        />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border bg-card p-8 text-center text-muted-foreground">
          {tr("mySchedule.noTeachingAssignmentsYet")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-start text-muted-foreground">
                <th className="px-4 py-3 font-medium">{tr("mySchedule.academicYear")}</th>
                <th className="px-4 py-3 font-medium">{tr("mySchedule.class")}</th>
                <th className="px-4 py-3 font-medium">{tr("mySchedule.section")}</th>
                <th className="px-4 py-3 font-medium">{tr("mySchedule.subject")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="border-b last:border-0">
                  <td className="px-4 py-3">{a.academicYear.name}</td>
                  <td className="px-4 py-3">{a.class.name}</td>
                  <td className="px-4 py-3">{a.section?.name ?? "All sections"}</td>
                  <td className="px-4 py-3 font-medium">{a.subject.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            {tr("mySchedule.onceYourSchoolPublishesATimetable")}
          </p>
        </div>
      )}
    </div>
  );
}
