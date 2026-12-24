"use client";

import { Select } from "@/components/ui/select";
import { setActiveDivision, useAcademicsState } from "@/lib/academics/store";
import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";

/**
 * The division ("waax") filter. Every one of these is the same choice: picking
 * a division here narrows the whole system to it until "all" is picked again.
 * A school that runs as one has no divisions and never sees it.
 */
export function DivisionSelect({ className }: { className?: string }) {
  const t = useT();
  const { divisions, activeDivisionId } = useAcademicsState();
  const active = divisions.filter((d) => d.status === "ACTIVE");
  if (active.length === 0) return null;

  return (
    <Select
      aria-label={t("divisions.division")}
      value={activeDivisionId ?? ""}
      onChange={(e) => setActiveDivision(e.target.value || null)}
      className={cn(activeDivisionId && "border-primary font-medium text-primary", className)}
    >
      <option value="">{t("divisions.all")}</option>
      {active.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ))}
    </Select>
  );
}

/** The same filter with its name above it, for bars whose boxes are labelled. */
export function DivisionField({
  className,
  selectClassName,
  labelClassName = "mb-1 block text-xs font-medium text-muted-foreground",
}: {
  className?: string;
  selectClassName?: string;
  labelClassName?: string;
}) {
  const t = useT();
  const { divisions } = useAcademicsState();
  if (!divisions.some((d) => d.status === "ACTIVE")) return null;
  return (
    <div className={className}>
      <span className={labelClassName}>{t("divisions.division")}</span>
      <DivisionSelect className={selectClassName} />
    </div>
  );
}
