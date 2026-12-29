"use client";


import { useRef, useState } from "react";
import { useT } from "@/lib/i18n/provider";
import Link from "next/link";
import { Calendar, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { monthLabel } from "@/lib/fees/format";
import {
  activateNextMonth,
  canActivateNextMonth,
  getFeeMonthSetupDay,
  nextActivatableMonth,
} from "@/lib/fees/store";
import { toast } from "@/lib/toast";

interface MonthSetupWidgetProps {
  activeMonthKey: string;
  academicYear: string;
}

export function MonthSetupWidget({
  activeMonthKey,
  academicYear,
}: MonthSetupWidgetProps) {
  const t = useT();
  const nextKey = nextActivatableMonth();
  const canActivate = canActivateNextMonth();
  const { year, month } = (() => {
    const [y, m] = activeMonthKey.split("-").map(Number);
    return { year: y, month: m };
  })();
  const activateAfterDay = getFeeMonthSetupDay();
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const monthName = new Date(year, month - 1, 1).toLocaleString("en", {
    month: "long",
  });

  async function handleSetup() {
    // One press, one answer: five impatient ones used to stack five messages.
    if (running.current) return;
    running.current = true;
    setSaving(true);
    try {
      const res = await activateNextMonth();
      if (!res.ok) toast(res.error ?? "Could not activate month", "error");
      else toast(`Activated ${monthLabel(nextKey)}`, "success");
    } finally {
      running.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="rounded-2xl border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <Calendar className="h-4 w-4 text-primary" />
        {t("feesMonthSetupWidget.monthSetup")}
      </div>

      <div className="mt-5 space-y-4 text-sm">
        <div>
          <p className="text-xs text-muted-foreground">{t("feesMonthSetupWidget.currentActiveMonth")}</p>
          <p className="mt-1 text-lg font-bold text-emerald-600">
            {monthLabel(activeMonthKey)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t("feesMonthSetupWidget.academicYear")}</p>
          <p className="mt-1 text-lg font-bold">{academicYear}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t("feesMonthSetupWidget.status")}</p>
          <Badge tone="success" className="mt-1.5" dot>
            {t("feesMonthSetupWidget.active")}
          </Badge>
        </div>
        <div className="border-t pt-4">
          <p className="text-xs text-muted-foreground">
            {t("feesMonthSetupWidget.nextMonthCanBeActivatedAfter")} {activateAfterDay} {monthName})
          </p>
          <p className="mt-1 text-lg font-bold text-primary">
            {monthLabel(nextKey)}
          </p>
        </div>
      </div>

      <Button
        className="mt-4 h-10 w-full text-sm"
        disabled={!canActivate || saving}
        onClick={handleSetup}
      >
        {t("feesMonthSetupWidget.setupNextMonth")}
        <ChevronRight className="ms-1 h-4 w-4" />
      </Button>

      <Link
        href="/finance/monthly-setup"
        className="mt-3 block text-center text-xs font-medium text-primary hover:underline"
      >
        {t("feesMonthSetupWidget.openMonthlySetup")}
      </Link>
    </div>
  );
}
