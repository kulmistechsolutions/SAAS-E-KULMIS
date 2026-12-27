"use client";


import { useT } from "@/lib/i18n/provider";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Megaphone } from "lucide-react";
import { ParentDashboardCards } from "@/components/parents/summary-cards";
import { usePortal } from "@/components/parent-portal/portal-context";
import { useSchoolBranding } from "@/lib/settings/use-school-branding";
import {
  announcementCategoryLabel,
  relativeTime,
} from "@/lib/parent-portal/format";
import {
  listAnnouncements,
  loadChildOverviews,
  portalDashboardSummary,
  usePortalState,
  type ChildOverview,
} from "@/lib/parent-portal/store";
import {
  attendanceHistory,
  loadPortalAttendanceHistory,
} from "@/lib/students/history";
import { money } from "@/lib/students/format";

export default function ParentPortalDashboardPage() {
  const t = useT();
  const { parent, children, selectedChild } = usePortal();

  const branding = useSchoolBranding();
  // Populate the attendance cache (parent endpoint) for every child, then
  // re-render so the summary card and per-child percentage read real numbers
  // instead of 0. Cheap: one small request per child, once.
  const [attReady, setAttReady] = useState(0);
  useEffect(() => {
    if (children.length === 0) return;
    let active = true;
    void Promise.all(
      children.map((c) =>
        loadPortalAttendanceHistory(c.id, 30).catch(() => null),
      ),
    ).then(() => {
      if (active) setAttReady((n) => n + 1);
    });
    return () => {
      active = false;
    };
  }, [children]);

  const [overviews, setOverviews] = useState<Record<string, ChildOverview>>({});
  useEffect(() => {
    if (children.length === 0) return;
    let active = true;
    void loadChildOverviews(children).then((o) => {
      if (active) setOverviews(o);
    });
    return () => {
      active = false;
    };
  }, [children]);

  const summary = useMemo(
    () => portalDashboardSummary(parent.id, overviews),
    // attReady re-runs this once attendance has loaded into the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parent.id, attReady, overviews],
  );
  const portal = usePortalState();
  const announcements = useMemo(
    () => listAnnouncements().slice(0, 3),
    // They arrive after the page does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [portal.announcements],
  );

  const childAtt = selectedChild ? attendanceHistory(selectedChild, 30) : null;
  const overview = selectedChild ? overviews[selectedChild.id] : undefined;
  const childFees = overview?.fees ?? null;
  const latestResult = overview?.latestResult ?? null;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border bg-gradient-to-r from-blue-500/10 via-indigo-500/5 to-transparent p-6">
        <p className="text-sm text-muted-foreground">
          {branding.name} {t("parentPortal.parentPortal")}
        </p>
        <h1 className="mt-1 text-2xl font-bold">{t("parentPortal.welcome")} {parent.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("parentPortal.monitorAttendanceExamsFeesAndSchool")}
        </p>
      </div>

      <ParentDashboardCards summary={summary} />

      {selectedChild && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="font-semibold">
              {t("parentPortal.attendance")} {selectedChild.fullName}
            </h2>
            {childAtt && (
              <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg bg-emerald-500/10 p-2">
                  <p className="text-xs text-muted-foreground">{t("parentPortal.present")}</p>
                  <p className="text-lg font-bold">{childAtt.present}</p>
                </div>
                <div className="rounded-lg bg-rose-500/10 p-2">
                  <p className="text-xs text-muted-foreground">{t("parentPortal.absent")}</p>
                  <p className="text-lg font-bold">{childAtt.absent}</p>
                </div>
                <div className="rounded-lg bg-amber-500/10 p-2">
                  <p className="text-xs text-muted-foreground">{t("parentPortal.late")}</p>
                  <p className="text-lg font-bold">{childAtt.late}</p>
                </div>
                <div className="rounded-lg bg-sky-500/10 p-2">
                  <p className="text-xs text-muted-foreground">{t("parentPortal.rate")}</p>
                  <p className="text-lg font-bold">{childAtt.percentage}%</p>
                </div>
              </div>
            )}
            <Link
              href="/parent-portal/attendance"
              className="mt-3 inline-block text-sm text-primary hover:underline"
            >
              {t("parentPortal.viewFullAttendance")}
            </Link>
          </div>

          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="font-semibold">{t("parentPortal.feeSummary")}</h2>
            {!overview && (
              <div className="mt-3 h-20 animate-pulse rounded-lg bg-secondary/50" />
            )}
            {childFees && (
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{t("parentPortal.monthlyFee")}</dt>
                  <dd className="font-medium">{money(childFees.monthlyFee)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{t("parentPortal.outstanding")}</dt>
                  <dd className="font-medium text-rose-600">
                    {money(childFees.outstanding)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{t("parentPortal.paidMonths")}</dt>
                  <dd className="font-medium">{childFees.paidMonths}</dd>
                </div>
              </dl>
            )}
            <Link
              href="/parent-portal/fees"
              className="mt-3 inline-block text-sm text-primary hover:underline"
            >
              {t("parentPortal.viewFees")}
            </Link>
          </div>

          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="font-semibold">{t("parentPortal.latestResult")}</h2>
            {!overview ? (
              <div className="mt-3 h-10 animate-pulse rounded-lg bg-secondary/50" />
            ) : latestResult ? (
              <div className="mt-3 text-sm">
                <p className="font-medium">{latestResult.examName}</p>
                <p className="text-muted-foreground">
                  {t("parentPortal.grade")} {latestResult.grade} ·{" "}
                  {latestResult.passed ? "Pass" : "Fail"}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                {t("parentPortal.noPublishedResultsYet")}
              </p>
            )}
            <Link
              href="/parent-portal/exams"
              className="mt-3 inline-block text-sm text-primary hover:underline"
            >
              {t("parentPortal.viewAllResults")}
            </Link>
          </div>
        </div>
      )}

      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <Megaphone className="h-4 w-4 text-primary" />
          <h2 className="font-semibold">{t("parentPortal.schoolAnnouncements")}</h2>
        </div>
        <ul className="mt-4 divide-y">
          {announcements.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-start justify-between gap-2 py-3 first:pt-0"
            >
              <div>
                <p className="font-medium">{a.title}</p>
                <p className="text-sm text-muted-foreground line-clamp-1">
                  {a.body}
                </p>
                <span className="mt-1 inline-block text-xs text-primary">
                  {announcementCategoryLabel(a.category)}
                </span>
              </div>
              <span className="text-xs text-muted-foreground">
                {relativeTime(a.publishedAt)}
              </span>
            </li>
          ))}
        </ul>
        <Link
          href="/parent-portal/announcements"
          className="mt-2 inline-block text-sm text-primary hover:underline"
        >
          {t("parentPortal.allAnnouncements")}
        </Link>
      </div>

      {children.length > 1 && (
        <div className="rounded-xl border bg-card p-5">
          <h2 className="font-semibold">{t("parentPortal.yourChildren")}</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {children.map((c) => (
              <li key={c.id} className="rounded-lg border p-3 text-sm">
                <p className="font-medium">{c.fullName}</p>
                <p className="text-muted-foreground">
                  {c.className}
                  {c.section ? ` — ${c.section}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">{c.code}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
