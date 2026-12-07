import { useT, type TranslationKey } from "@/lib/i18n/provider";
import { formatMoney } from "@/lib/settings/currency";
import type { ParentAdminSummary, ParentDashboardSummary } from "@/lib/students/store";
import {
  BookOpen,
  CalendarCheck,
  ClipboardList,
  DollarSign,
  GraduationCap,
  Users,
  UserCheck,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const ADMIN_CARDS: {
  key: keyof ParentAdminSummary;
  label: TranslationKey;
  icon: LucideIcon;
  chip: string;
}[] = [
  { key: "totalParents", label: "parentsSummaryCards.totalParents", icon: Users, chip: "bg-muted text-muted-foreground" },
  { key: "activeParents", label: "parentsSummaryCards.activeParents", icon: UserCheck, chip: "bg-muted text-muted-foreground" },
  { key: "inactiveParents", label: "parentsSummaryCards.inactive", icon: Users, chip: "bg-muted text-muted-foreground" },
  { key: "totalChildren", label: "parentsSummaryCards.linkedChildren", icon: GraduationCap, chip: "bg-muted text-muted-foreground" },
  { key: "multiChildFamilies", label: "parentsSummaryCards.multiChildFamilies", icon: Users, chip: "bg-muted text-muted-foreground" },
  { key: "registeredThisMonth", label: "parentsSummaryCards.newThisMonth", icon: UserCheck, chip: "bg-muted text-muted-foreground" },
];

export function AdminSummaryCards({ summary }: { summary: ParentAdminSummary }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {ADMIN_CARDS.map((c) => (
        <div key={c.key} className="rounded-xl border bg-card p-4 shadow-sm transition-all hover:shadow-md">
          <div className="flex items-center justify-between gap-2">
            <span className={cn("flex h-9 w-9 items-center justify-center rounded-lg", c.chip)}>
              <c.icon className="h-[18px] w-[18px]" />
            </span>
            <span className="text-2xl font-bold tabular-nums">{summary[c.key]}</span>
          </div>
          <p className="mt-2 text-xs font-medium text-muted-foreground">{t(c.label)}</p>
        </div>
      ))}
    </div>
  );
}

const DASH_CARDS: {
  key: keyof ParentDashboardSummary;
  label: TranslationKey;
  icon: LucideIcon;
  chip: string;
  format?: (v: number | string) => string;
}[] = [
  { key: "totalChildren", label: "parentsSummaryCards.totalChildren", icon: Users, chip: "bg-muted text-muted-foreground" },
  { key: "activeStudents", label: "parentsSummaryCards.activeStudents", icon: UserCheck, chip: "bg-muted text-muted-foreground" },
  { key: "outstandingFees", label: "parentsSummaryCards.outstandingFees", icon: DollarSign, chip: "bg-muted text-muted-foreground", format: (v) => formatMoney(Number(v), { decimals: 0 }) },
  { key: "totalFeesPaid", label: "parentsSummaryCards.totalFeesPaid", icon: DollarSign, chip: "bg-muted text-muted-foreground", format: (v) => formatMoney(Number(v), { decimals: 0 }) },
  { key: "upcomingExams", label: "parentsSummaryCards.upcomingExams", icon: BookOpen, chip: "bg-muted text-muted-foreground" },
  { key: "activeQuizzes", label: "parentsSummaryCards.activeQuizzes", icon: ClipboardList, chip: "bg-muted text-muted-foreground" },
  { key: "attendancePercentage", label: "parentsSummaryCards.attendance", icon: CalendarCheck, chip: "bg-muted text-muted-foreground", format: (v) => `${v}%` },
  { key: "latestGrade", label: "parentsSummaryCards.latestResult", icon: GraduationCap, chip: "bg-muted text-muted-foreground" },
];

export function ParentDashboardCards({ summary }: { summary: ParentDashboardSummary }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
      {DASH_CARDS.map((c) => {
        const raw = summary[c.key];
        // A dash where the school has no record, rather than a number nobody
        // can trace back to anything.
        const display =
          raw === null || raw === undefined
            ? "—"
            : c.format
              ? c.format(raw)
              : String(raw);
        return (
          <div key={c.key} className="rounded-xl border bg-card p-4 shadow-sm">
            <span className={cn("mb-2 flex h-8 w-8 items-center justify-center rounded-lg", c.chip)}>
              <c.icon className="h-4 w-4" />
            </span>
            <p className="text-xl font-bold tabular-nums">{display}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">{t(c.label)}</p>
          </div>
        );
      })}
    </div>
  );
}
