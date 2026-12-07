import { useT, type TranslationKey } from "@/lib/i18n/provider";
import type { LucideIcon } from "lucide-react";
import {
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  GraduationCap,
  UserX,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { PromotionDashboardSummary } from "@/lib/promotions/types";
import { shortDate } from "@/lib/promotions/format";

interface CardDef {
  key: keyof PromotionDashboardSummary;
  label: TranslationKey;
  icon: LucideIcon;
  chip: string;
  isDate?: boolean;
}

const CARDS: CardDef[] = [
  { key: "currentAcademicYear", label: "promotionsSummaryCards.currentAcademicYear", icon: CalendarCheck, chip: "bg-muted text-muted-foreground" },
  { key: "eligibleForPromotion", label: "promotionsSummaryCards.eligibleForPromotion", icon: Users, chip: "bg-muted text-muted-foreground" },
  { key: "totalPromoted", label: "promotionsSummaryCards.promoted", icon: CheckCircle2, chip: "bg-muted text-muted-foreground" },
  { key: "totalGraduated", label: "promotionsSummaryCards.graduated", icon: GraduationCap, chip: "bg-muted text-muted-foreground" },
  { key: "totalInactive", label: "promotionsSummaryCards.inactiveStudents", icon: UserX, chip: "bg-muted text-muted-foreground" },
  { key: "pendingPromotions", label: "promotionsSummaryCards.pendingPromotions", icon: Clock, chip: "bg-muted text-muted-foreground" },
  { key: "lastPromotionDate", label: "promotionsSummaryCards.lastPromotion", icon: CalendarClock, chip: "bg-muted text-muted-foreground", isDate: true },
];

export function PromotionSummaryCards({
  summary,
}: {
  summary: PromotionDashboardSummary;
}) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
      {CARDS.map((c) => {
        const raw = summary[c.key];
        const value = c.isDate
          ? shortDate(raw as string | null)
          : typeof raw === "number"
            ? raw.toLocaleString()
            : raw || "—";
        return (
          <div
            key={c.key}
            className="group rounded-xl border bg-card p-4 shadow-sm transition-all hover:shadow-md"
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-lg transition-transform",
                  c.chip,
                )}
              >
                <c.icon className="h-[18px] w-[18px]" />
              </span>
              <span className="text-lg font-bold tabular-nums text-foreground">
                {value}
              </span>
            </div>
            <p className="mt-2 truncate text-xs font-medium text-muted-foreground">
              {t(c.label)}
            </p>
          </div>
        );
      })}
    </div>
  );
}
