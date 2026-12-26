"use client";

import { useMemo } from "react";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAcademicsState } from "@/lib/academics/store";
import {
  PERIOD_PRESETS,
  presetRange,
  type PeriodPreset,
} from "@/lib/attendance/student-history";
import { useT } from "@/lib/i18n/provider";

export interface PeriodValue {
  preset: PeriodPreset;
  dateFrom: string;
  dateTo: string;
}

export function initialPeriod(preset: PeriodPreset = "thisMonth"): PeriodValue {
  return { preset, ...presetRange(preset) };
}

/** A named period, with the two dates beside it when they are chosen by hand. */
export function PeriodFilter({
  value,
  onChange,
}: {
  value: PeriodValue;
  onChange: (v: PeriodValue) => void;
}) {
  const t = useT();
  const { academicYears } = useAcademicsState();
  const yearStart = useMemo(
    () => academicYears.find((y) => y.status === "ACTIVE")?.startDate,
    [academicYears],
  );
  const dates = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";

  return (
    <>
      <div className="min-w-0">
        <Label className="mb-1.5 block text-xs font-semibold text-foreground/80">
          {t("attendanceHistory.period")}
        </Label>
        <Select
          value={value.preset}
          onChange={(e) => {
            const preset = e.target.value as PeriodPreset;
            onChange(
              preset === "custom"
                ? { ...value, preset }
                : { preset, ...presetRange(preset, yearStart) },
            );
          }}
        >
          {PERIOD_PRESETS.map((p) => (
            <option key={p} value={p}>
              {t(`attendanceHistory.${p}`)}
            </option>
          ))}
        </Select>
      </div>
      {value.preset === "custom" && (
        <>
          <div className="min-w-0">
            <Label className="mb-1.5 block text-xs font-semibold text-foreground/80">
              {t("attendanceHistory.from")}
            </Label>
            <input
              type="date"
              value={value.dateFrom}
              max={value.dateTo || undefined}
              onChange={(e) => onChange({ ...value, dateFrom: e.target.value })}
              className={dates}
            />
          </div>
          <div className="min-w-0">
            <Label className="mb-1.5 block text-xs font-semibold text-foreground/80">
              {t("attendanceHistory.to")}
            </Label>
            <input
              type="date"
              value={value.dateTo}
              min={value.dateFrom || undefined}
              onChange={(e) => onChange({ ...value, dateTo: e.target.value })}
              className={dates}
            />
          </div>
        </>
      )}
    </>
  );
}
