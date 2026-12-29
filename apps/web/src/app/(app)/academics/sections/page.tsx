"use client";


import { DivisionSelect } from "@/components/academics/division-select";
import { useOnDivisionChange } from "@/lib/academics/use-division";
import { useT } from "@/lib/i18n/provider";
import { useEffect, useMemo, useState } from "react";
import { FileDown, Pencil, Plus, Printer, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Pagination } from "@/components/ui/pagination";
import { StatusBadge } from "@/components/academics/status-badge";
import { SectionFormDialog } from "@/components/academics/section-form-dialog";
import { ConfirmDialog } from "@/components/students/confirm-dialog";
import {
  activeAcademicYear,
  classesForYear,
  deleteSection,
  exportSectionsCsv,
  getAcademicsState,
  groupClassesByStructure,
  sectionRows,
  useAcademicsState,
} from "@/lib/academics/store";
import { printTable } from "@/lib/academics/print";
import type { Section, SectionRow } from "@/lib/academics/types";
import { toast } from "@/lib/toast";
import { useHydrated } from "@/lib/use-hydrated";
import { compareNames } from "@ekulmis/shared";


export default function SectionsPage() {
  const t = useT();
  const mounted = useHydrated();
  const state = useAcademicsState();

  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const [classId, setClassId] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  // How many rows at once. A list of thirteen pages is thirteen clicks
  // to read, and reading all of it is usually why it was opened.
  const [pageSize, setPageSize] = useState(12);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Section | null>(null);
  const [deleting, setDeleting] = useState<SectionRow | null>(null);

  useOnDivisionChange(() => setClassId(""));

  const years = getAcademicsState().academicYears;
  const activeYearName = activeAcademicYear();
  const filterYear = year || activeYearName;
  const classes = classesForYear(filterYear);
  const classGroups = useMemo(
    () =>
      groupClassesByStructure(
        classes,
        (c) => c.name,
        filterYear,
        t("common.defaultGrades"),
      ),
    [classes, filterYear, state.structureTrees, t],
  );

  const rows = useMemo(() => {
    return sectionRows({
      academicYear: filterYear,
      classId: classId || undefined,
      search,
      status: status || undefined,
    }).sort((a, b) =>
      compareNames(a.className, b.className) ||
      compareNames(a.name, b.name),
    );
  }, [state, search, year, classId, status, filterYear]);

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => setPage(1), [search, year, classId, status]);

  const hasFilters = !!(search || year || classId || status);

  async function handleDelete() {
    if (!deleting) return;
    const res = await deleteSection(deleting.id);
    if (!res.ok) toast(res.error ?? "Delete failed.", "error");
    else toast(`Section deleted.`, "success");
    setDeleting(null);
  }

  if (!mounted) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        {t("academicsSections.loadingSections")}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("academicsSections.sections")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("academicsSections.divideClassesIntoIndependentClassrooms")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() =>
              printTable({
                title: t("academicsSections.sectionsList"),
                columns: ["Section", "Class", "Academic Year", "Students", "Status"],
                rows: rows.map((r) => [r.name, r.className, r.academicYear, r.studentCount, r.status]),
              })
            }
          >
            <Printer className="me-2 h-4 w-4" /> {t("academicsSections.print")}
          </Button>
          <Button variant="outline" onClick={() => { exportSectionsCsv(); toast(`Exported ${rows.length} sections.`, "info"); }}>
            <FileDown className="me-2 h-4 w-4" /> {t("academicsSections.export")}
          </Button>
          <Button onClick={() => { setEditing(null); setFormOpen(true); }}>
            <Plus className="me-2 h-4 w-4" /> {t("academicsSections.addSection")}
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
              placeholder={t("academicsSections.searchSectionsOrClasses")}
              className="h-10 w-full rounded-lg border bg-background ps-9 pe-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex">
            <Select value={year} onChange={(e) => { setYear(e.target.value); setClassId(""); }} className="lg:w-40">
              <option value="">{t("academicsSections.activeYear")}</option>
              {years.map((y) => (
                <option key={y.id} value={y.name}>{y.name}</option>
              ))}
            </Select>
            <DivisionSelect className="lg:w-44" />
            <Select value={classId} onChange={(e) => setClassId(e.target.value)} className="lg:w-44">
              <option value="">{t("academicsSections.allClasses")}</option>
              {classGroups.map((g) =>
                g.label === null ? (
                  g.items.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))
                ) : (
                  <optgroup key={g.label} label={g.label}>
                    {g.items.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </optgroup>
                ),
              )}
            </Select>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="lg:w-32">
              <option value="">{t("academicsSections.allStatus")}</option>
              <option value="ACTIVE">{t("academicsSections.active")}</option>
              <option value="INACTIVE">{t("academicsSections.inactive")}</option>
            </Select>
            {hasFilters && (
              <Button variant="ghost" onClick={() => { setSearch(""); setYear(""); setClassId(""); setStatus(""); }}>
                <X className="me-1 h-4 w-4" /> {t("academicsSections.clear")}
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="max-h-[600px] overflow-auto scrollbar-slim">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="sticky top-0 z-10 bg-secondary/95 backdrop-blur text-start text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">#</th>
                <th className="px-4 py-3 font-medium">{t("academicsSections.section")}</th>
                <th className="px-4 py-3 font-medium">{t("academicsSections.class")}</th>
                <th className="px-4 py-3 font-medium">{t("academicsSections.academicYear")}</th>
                <th className="px-4 py-3 font-medium">{t("academicsSections.students")}</th>
                <th className="px-4 py-3 font-medium">{t("academicsSections.status")}</th>
                <th className="px-4 py-3 text-end font-medium">{t("academicsSections.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-16 text-center text-muted-foreground">
                    {t("academicsSections.noSectionsMatchYourFilters")}
                  </td>
                </tr>
              ) : (
                pageRows.map((r, i) => (
                  <tr key={r.id} className="border-t hover:bg-secondary/40">
                    <td className="px-4 py-3 text-muted-foreground">{(currentPage - 1) * pageSize + i + 1}</td>
                    <td className="px-4 py-3 font-medium">{t("academicsSections.section")} {r.name}</td>
                    <td className="px-4 py-3">{r.className}</td>
                    <td className="px-4 py-3 text-muted-foreground">{r.academicYear}</td>
                    <td className="px-4 py-3 tabular-nums">{r.studentCount}</td>
                    <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button
                          title={t("academicsSections.edit")}
                          onClick={() => {
                            const sec = getAcademicsState().sections.find((s) => s.id === r.id) ?? null;
                            setEditing(sec);
                            setFormOpen(true);
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          title={t("academicsSections.delete")}
                          onClick={() => setDeleting(r)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t px-3">
          <Pagination page={currentPage} pageCount={pageCount} total={rows.length} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} onPageChange={setPage} />
        </div>
      </div>

      <SectionFormDialog open={formOpen} onClose={() => setFormOpen(false)} section={editing} />
      <ConfirmDialog
        open={!!deleting}
        title={t("academicsSections.deleteSection")}
        message={deleting ? `Delete Section ${deleting.name} of ${deleting.className}? Sections with enrolled students cannot be deleted.` : ""}
        onConfirm={handleDelete}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
