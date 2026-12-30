import type { LucideIcon } from "lucide-react";
import { TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

export type StatTheme =
  | "violet"
  | "emerald"
  | "amber"
  | "sky"
  | "rose"
  | "teal";

/**
 * One quiet card for every figure. The theme only picks out a figure whose
 * colour means something — money owed is red — instead of giving each card
 * its own pastel, which read as decoration rather than information.
 */
const NEUTRAL = {
  card: "bg-card",
  icon: "bg-muted text-muted-foreground",
  value: "text-foreground",
  hint: "text-emerald-600 dark:text-emerald-400",
};
const THEMES: Record<
  StatTheme,
  { card: string; icon: string; value: string; hint: string }
> = {
  violet: NEUTRAL,
  emerald: NEUTRAL,
  amber: NEUTRAL,
  sky: NEUTRAL,
  teal: NEUTRAL,
  rose: { ...NEUTRAL, value: "text-rose-600 dark:text-rose-400" },
};

interface StatCardProps {
  label: string;
  value: string | number;
  icon: LucideIcon;
  theme: StatTheme;
  hint?: string;
  hintTone?: "up" | "muted";
}

export function StatCard({
  label,
  value,
  icon: Icon,
  theme,
  hint,
  hintTone = "muted",
}: StatCardProps) {
  const t = THEMES[theme];
  return (
    <div
      className={cn(
        "flex h-full flex-col rounded-xl border p-4 shadow-sm sm:p-5",
        t.card,
      )}
    >
      {/* The label has the card's whole width: beside the icon, "Total
          Students" and "Total Teachers" were both cut to "Total…". */}
      <p className="text-sm font-medium leading-snug text-muted-foreground">
        {label}
      </p>
      <div className="mt-auto flex items-end justify-between gap-2 pt-2">
        <p
          className={cn(
            "min-w-0 text-2xl max-sm:break-words font-bold tabular-nums sm:text-3xl xl:text-2xl 2xl:text-3xl",
            t.value,
          )}
        >
          {value}
        </p>
        <span
          className={cn(
            "hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg sm:flex",
            t.icon,
          )}
        >
          <Icon className="h-5 w-5" />
        </span>
      </div>
      {hint && (
        <p
          className={cn(
            "mt-3 flex items-center gap-1 text-xs font-medium",
            hintTone === "up" ? t.hint : "text-muted-foreground",
          )}
        >
          {hintTone === "up" && <TrendingUp className="h-3.5 w-3.5" />}
          {hint}
        </p>
      )}
    </div>
  );
}
