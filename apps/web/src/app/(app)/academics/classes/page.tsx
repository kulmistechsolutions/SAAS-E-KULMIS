"use client";


import { DivisionSelect } from "@/components/academics/division-select";
import { useT } from "@/lib/i18n/provider";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownUp,
  Eye,
  FileDown,
  Layers,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Pagination } from "@/components/ui/pagination";
import { StatusBadge } from "@/components/academics/status-badge";
import { ClassFormDialog } from "@/components/academics/class-form-dialog";
import { ConfirmDialog } from "@/components/students/confirm-dialog";
import {
  classRows,
  deleteClass,
  divisionNameOfClass,
  exportClassesCsv,
  getAcademicsState,
  useAcademicsState,
} from "@/lib/academics/store";
import {
  CLASS_REPORT_SECTIONS,
  DEFAULT_CLASS_REPORT_SECTIONS,
  printClassReport,
  printTable,
} from "@/lib/academics/print";
import { buildClassReportData } from "@/lib/academics/class-report-data";
import { FieldSelectDialog } from "@/components/shared/field-select-dialog";
import type { ClassRow, SchoolClass } from "@/lib/academics/types";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/lib/use-hydrated";
import { compareNames } from "@ekulmis/shared";

type SortKey = "name" | "studentCount" | "subjectCount";
type SortDir = "asc" | "desc";

export default function ClassesPage() {
  const t = useT();
  const mounted = useHydrated();
  const state = useAcademicsState();

  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const [status, setStatus] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [page, setPage] = useState(1);
  // How many rows at once. A list of thirteen pages is thirteen clicks
  // to read, and reading all of it is usually why it was opened.
  const [pageSize, setPageSize] = useState(10);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SchoolClass | null>(null);
  const [deleting, setDeleting] = useState<ClassRow | null>(null);
  const [reportClassId, setReportClassId] = useState<string | null>(null);

  const years = getAcademicsState().academicYears;
  const hasDivisions = state.divisions.some((d) => d.status === "ACTIVE");
  const divisionShown = state.divisions.find((d) => d.id === state.activeDivisionId)?.name;

  const rows = useMemo(() => {
    const list = classRows({
      academicYear: year || undefined,
      search,
      status: status || undefined,
    });
    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name")
        cmp = compareNames(a.name, b.name);
      else cmp = (a[sortKey] as number) - (b[sortKey] as number);
      return sortDir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [state, search, year, status, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = rows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  useEffect(() => setPage(1), [search, year, status, sortKey, sortDir]);

  const hasFilters = !!(search || year || status);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  async function handleDelete() {
    if (!deleting) return;
    const res = await deleteClass(deleting.id);
    if (!res.ok) toast(res.error ?? "Delete failed.", "error");
    else toast(`${deleting.name} deleted.`, "success");
    setDeleting(null);
  }

  if (!mounted) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        {t("academicsClasses.loadingClasses")}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("academicsClasses.classesGrades")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("academicsClasses.renameGradesHint")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() =>
              printTable({
                title: t("academicsClasses.classesList"),
                academicYear:
                  year ||
                  getAcademicsState().academicYears.find(
                    (y) => y.status === "ACTIVE",
                  )?.name,
                columns: [
                  "Class",
                  "Sections",
                  "Students",
                  "Subjects",
                  "Teachers",
                  "Status",
                ],
                rows: rows.map((r) => [
                  r.name,
                  r.sectionCount,
                  r.studentCount,
                  r.subjectCount,
                  r.teacherCount,
                  r.status,
                ]),
              })
            }
          >
            <Printer className="me-2 h-4 w-4" /> {t("academicsClasses.print")}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              exportClassesCsv();
              toast(`Exported ${rows.length} classes.`, "info");
            }}
          >
            <FileDown className="me-2 h-4 w-4" /> {t("academicsClasses.export")}
          </Button>
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="me-2 h-4 w-4" /> {t("academicsClasses.addClass")}
          </Button>
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("academicsClasses.searchClasses")}
              className="h-10 w-full rounded-lg border bg-background ps-9 pe-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex">
            <DivisionSelect className="lg:w-44" />
            <Select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="lg:w-40"
            >
              <option value="">{t("academicsClasses.allYears")}</option>
              {years.map((y) => (
                <option key={y.id} value={y.name}>
                  {y.name}
                </option>
              ))}
            </Select>
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="lg:w-32"
            >
              <option value="">{t("academicsClasses.allStatus")}</option>
              <option value="ACTIVE">{t("academicsClasses.active")}</option>
              <option value="INACTIVE">{t("academicsClasses.inactive")}</option>
            </Select>
            {hasFilters && (
              <Button
                variant="ghost"
                onClick={() => {
                  setSearch("");
                  setYear("");
                  setStatus("");
                }}
              >
                <X className="me-1 h-4 w-4" /> {t("academicsClasses.clear")}
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="max-h-[600px] overflow-auto scrollbar-slim">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="sticky top-0 z-10 bg-secondary/95 backdrop-blur text-start text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">#</th>
                <SortTh
                  label={t("academicsClasses.className")}
                  active={sortKey === "name"}
                  dir={sortDir}
                  onClick={() => toggleSort("name")}
                />
                {hasDivisions && (
                  <th className="px-4 py-3 font-medium">{t("divisions.division")}</th>
                )}
                <th className="px-4 py-3 font-medium">{t("academicsClasses.academicYear")}</th>
                <th className="px-4 py-3 font-medium">{t("academicsClasses.sections")}</th>
                <SortTh
                  label={t("academicsClasses.students")}
                  active={sortKey === "studentCount"}
                  dir={sortDir}
                  onClick={() => toggleSort("studentCount")}
                />
                <SortTh
                  label={t("academicsClasses.subjects")}
                  active={sortKey === "subjectCount"}
                  dir={sortDir}
                  onClick={() => toggleSort("subjectCount")}
                />
                <th className="px-4 py-3 font-medium">{t("academicsClasses.teachers")}</th>
                <th className="px-4 py-3 font-medium">{t("academicsClasses.status")}</th>
                <th className="px-4 py-3 text-end font-medium">{t("academicsClasses.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="px-4 py-16 text-center text-muted-foreground"
                  >
                    {divisionShown && !hasFilters
                      ? t("divisions.noOwnClasses").replaceAll("{name}", divisionShown)
                      : t("academicsClasses.noClassesMatchYourFilters")}
                  </td>
                </tr>
              ) : (
                pageRows.map((r, i) => (
                  <tr key={r.id} className="border-t hover:bg-secondary/40">
                    <td className="px-4 py-3 text-muted-foreground">
                      {(currentPage - 1) * pageSize + i + 1}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/academics/classes/${r.id}`}
                        className="font-medium hover:text-primary hover:underline"
                      >
                        {r.name}
                      </Link>
                    </td>
                    {hasDivisions && (
                      <td className="px-4 py-3">
                        {divisionNameOfClass(r.name) || (
                          <span className="text-muted-foreground">{t("divisions.none")}</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3 text-muted-foreground">
                      {r.academicYear}
                    </td>
                    <td className="px-4 py-3">
                      {r.hasSections ? (
                        <span className="inline-flex items-center gap-1 text-muted-foreground">
                          <Layers className="h-3.5 w-3.5" /> {r.sectionCount}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {t("academicsClasses.noSections")}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{r.studentCount}</td>
                    <td className="px-4 py-3 tabular-nums">{r.subjectCount}</td>
                    <td className="px-4 py-3 tabular-nums">{r.teacherCount}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Action
                          title={t("academicsClasses.printClassReport")}
                          icon={Printer}
                          onClick={() => setReportClassId(r.id)}
                        />
                        <Action
                          href={`/academics/classes/${r.id}`}
                          title={t("academicsClasses.viewProfile")}
                          icon={Eye}
                        />
                        <Action
                          title={t("academicsClasses.rename")}
                          icon={Pencil}
                          onClick={() => {
                            const cls =
                              getAcademicsState().classes.find(
                                (c) => c.id === r.id,
                              ) ?? null;
                            setEditing(cls);
                            setFormOpen(true);
                          }}
                        />
                        <Action
                          title={t("academicsClasses.delete")}
                          icon={Trash2}
                          danger
                          onClick={() => setDeleting(r)}
                        />
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t px-3">
          <Pagination
            page={currentPage}
            pageCount={pageCount}
            total={rows.length}
            pageSize={pageSize}
            onPageSizeChange={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            onPageChange={setPage}
          />
        </div>
      </div>

      <ClassFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        cls={editing}
      />
      <ConfirmDialog
        open={!!deleting}
        title={t("academicsClasses.deleteClass")}
        message={
          deleting
            ? `Delete ${deleting.name}? Classes with enrolled students cannot be deleted.`
            : ""
        }
        onConfirm={handleDelete}
        onClose={() => setDeleting(null)}
      />
      <FieldSelectDialog
        open={reportClassId !== null}
        onClose={() => setReportClassId(null)}
        title={t("academicsClasses.selectReportSections")}
        description={t("academicsClasses.selectReportSectionsDesc")}
        fields={CLASS_REPORT_SECTIONS}
        defaultSelected={DEFAULT_CLASS_REPORT_SECTIONS}
        confirmLabel={t("academicsClasses.print")}
        onConfirm={(keys) => {
          if (!reportClassId) return;
          const data = buildClassReportData(reportClassId);
          if (data) printClassReport(keys, data);
        }}
      />
    </div>
  );
}

function SortTh({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
}) {
  return (
    <th className="px-4 py-3 font-medium">
      <button
        onClick={onClick}
        className={cn(
          "inline-flex items-center gap-1 hover:text-foreground",
          active && "text-foreground",
        )}
      >
        {label}
        <ArrowDownUp
          className={cn("h-3 w-3", active ? "opacity-100" : "opacity-40")}
        />
        {active && (
          <span className="text-[10px]">{dir === "asc" ? "▲" : "▼"}</span>
        )}
      </button>
    </th>
  );
}

function Action({
  icon: Icon,
  title,
  onClick,
  href,
  danger,
}: {
  icon: typeof Eye;
  title: string;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
}) {
  const cls = cn(
    "flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors",
    danger
      ? "hover:bg-rose-500/10 hover:text-rose-600"
      : "hover:bg-secondary hover:text-foreground",
  );
  if (href)
    return (
      <Link href={href} title={title} className={cls}>
        <Icon className="h-4 w-4" />
      </Link>
    );
  return (
    <button onClick={onClick} title={title} className={cls}>
      <Icon className="h-4 w-4" />
    </button>
  );
}
