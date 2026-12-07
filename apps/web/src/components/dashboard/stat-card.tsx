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
        "rounded-xl border p-5 shadow-sm",
        t.card,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-muted-foreground">
            {label}
          </p>
          <p className={cn("mt-2 text-3xl font-bold tabular-nums", t.value)}>
            {value}
          </p>
        </div>
        <span
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
            t.icon,
          )}
        >
          <Icon className="h-5 w-5" />
        </span>
      </div>
      {hint && (
        <p
          className={cn(
            "mt-3 inline-flex items-center gap-1 text-xs font-medium",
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
