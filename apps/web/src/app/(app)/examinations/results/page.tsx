"use client";


import { DivisionField } from "@/components/academics/division-select";
import { useActiveDivision } from "@/lib/academics/use-division";
import { useT } from "@/lib/i18n/provider";
import { useEffect, useMemo, useState } from "react";
import { AcademicYearSelect } from "@/components/academics/academic-year-select";
import { ResultsClassTable } from "@/components/examinations/results-class-table";
import {
  apiResultsClasses,
  type ApiResultsClassOverview,
} from "@/lib/examinations/api";
import {
  activeAcademicYear,
  ensureAcademicsLoaded,
  getAcademicsState,
  classNameInActiveDivision,
} from "@/lib/academics/store";

export default function ExamResultsPage() {
  const t = useT();
  const [mounted, setMounted] = useState(false);
  const [yearName, setYearName] = useState("");
  const [allRows, setRows] = useState<ApiResultsClassOverview[]>([]);
  const division = useActiveDivision();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read through the store
  const rows = useMemo(() => allRows.filter((r) => classNameInActiveDivision(r.className)), [allRows, division]);
  const [loading, setLoading] = useState(true);

  const yearId = useMemo(() => {
    const name = yearName || activeAcademicYear();
    return getAcademicsState().academicYears.find((y) => y.name === name)?.id;
  }, [yearName]);

  useEffect(() => {
    void ensureAcademicsLoaded();
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    setLoading(true);
    void apiResultsClasses(yearId)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [mounted, yearId]);

  if (!mounted) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t("examinationsResults.resultsPublishing")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("examinationsResults.manageResultsByClassTeacherLock")}
        </p>
      </div>

      <div className="max-w-xs space-y-3 rounded-xl border bg-card p-4">
        <DivisionField />
        <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("examinationsResults.academicYear")}
        </label>
        <AcademicYearSelect value={yearName} onChange={setYearName} />
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center rounded-2xl border bg-card py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : (
        <ResultsClassTable
          rows={rows}
          academicYear={yearName || activeAcademicYear()}
        />
      )}
    </div>
  );
}
