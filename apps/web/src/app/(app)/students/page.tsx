"use client";


import { DivisionSelect } from "@/components/academics/division-select";
import { useOnDivisionChange } from "@/lib/academics/use-division";
import { useT } from "@/lib/i18n/provider";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDownUp,
  Download,
  Eye,
  FileDown,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Pagination } from "@/components/ui/pagination";
import { SummaryCards } from "@/components/students/summary-cards";
import { StudentFormDialog } from "@/components/students/student-form-dialog";
import { StudentAvatar } from "@/components/students/student-avatar";
import { ImportDialog } from "@/components/students/import-dialog";
import { Can } from "@/components/auth/can";
import { ConfirmDialog } from "@/components/students/confirm-dialog";
import {
  bulkDeleteStudents,
  deleteStudent,
  refreshStudents,
  resetStudents,
  summarize,
  useStudentsRefresh,
  useStudentsState,
  withParents,
} from "@/lib/students/store";
import {
  classNamesForYear,
  ensureAcademicsLoaded,
  groupClassNames,
  sectionNamesForClass,
  useAcademicsState,
  activeDivisionName,
} from "@/lib/academics/store";
import { defaultAcademicYear } from "@/lib/academics/year-select";
import { AcademicYearSelect } from "@/components/academics/academic-year-select";
import { genderLabel, money, shortDate } from "@/lib/students/format";
import {
  DEFAULT_STUDENT_EXPORT_FIELDS,
  studentExportFields,
  exportStudentsCsv,
  printStudentProfile,
  printStudentsList,
  studentsExportSpec,
} from "@/lib/students/print";
import { ExportMenu } from "@/components/export/export-menu";
import { exportTable, type ExportFormat } from "@/lib/export/table-export";
import { ApiError } from "@/lib/api";
import { FieldSelectDialog } from "@/components/shared/field-select-dialog";
import type { StudentStatus, StudentWithParent } from "@/lib/students/types";
import {
  studentClassLabel,
  studentClassNames,
  studentSectionNames,
} from "@/lib/students/types";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/lib/use-hydrated";

type SortKey = "serial" | "fullName" | "code" | "registrationDate" | "className";
type SortDir = "asc" | "desc";


const STATUS_TONE: Record<StudentStatus, "success" | "muted" | "info"> = {
  ACTIVE: "success",
  INACTIVE: "muted",
  GRADUATED: "info",
};

export default function StudentsPage() {
  const t = useT();
  const mounted = useHydrated();
  useEffect(() => {
    void ensureAcademicsLoaded();
    void refreshStudents();
  }, []);

  const state = useStudentsState();
  const { loading: studentsLoading, failed: studentsFailed } =
    useStudentsRefresh();
  const academics = useAcademicsState();

  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const yearSet = useRef(false);
  const [klass, setKlass] = useState("");
  const [section, setSection] = useState("");
  const [gender, setGender] = useState("");
  const [status, setStatus] = useState("");
  // The class register by default — each class from S/N 1 up, a new student
  // at the end of theirs. The list used to open newest-first and number its
  // rows, so registering a sixth student made the newcomer "1".
  const [sortKey, setSortKey] = useState<SortKey>("serial");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [page, setPage] = useState(1);
  // How many rows at once. A list of thirteen pages is thirteen clicks
  // to read, and reading all of it is usually why it was opened.
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    if (!mounted) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("add") === "1") setFormOpen(true);
  }, [mounted]);

  useEffect(() => {
    // Once only: afterwards an empty year is the "All years" the user picked.
    if (!mounted || yearSet.current || academics.academicYears.length === 0) return;
    const active = defaultAcademicYear(academics);
    if (active) {
      yearSet.current = true;
      setYear(active);
    }
  }, [mounted, academics.academicYears]);
  // The current roll, as opposed to a past year opened on purpose.
  const onCurrentRoll = !year || year === defaultAcademicYear(academics);

  const classOptions = useMemo(
    () => classNamesForYear(year || undefined),
    [year, academics.classes],
  );
  const classGroups = useMemo(
    () => groupClassNames(classOptions, year || undefined, t("common.defaultGrades")),
    [classOptions, year, academics.structureTrees, t],
  );
  const sectionOptions = useMemo(
    () => (klass ? sectionNamesForClass(klass, year || undefined) : []),
    [klass, year, academics.sections],
  );

  useOnDivisionChange(() => {
    setKlass("");
    setSection("");
    // Ticked rows of the division just left would be acted on unseen.
    setSelected(new Set());
    setPage(1);
  });

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StudentWithParent | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [deleting, setDeleting] = useState<StudentWithParent | null>(null);
  /** Being deleted with a new student registered in their place. */
  const [replacing, setReplacing] = useState<StudentWithParent | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [fieldDialogMode, setFieldDialogMode] = useState<"print" | "export" | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("xlsx");
  const [lastFields, setLastFields] = useState<string[]>(DEFAULT_STUDENT_EXPORT_FIELDS);

  // Cards reflect the selected academic year so they always agree with the
  // table below (an all-years total next to an empty year-filtered table reads
  // as "the data disappeared").
  const summary = useMemo(
    () =>
      summarize(
        year
          ? state.students.filter(
              (s) => s.academicYear === year || (onCurrentRoll && s.status === "GRADUATED"),
            )
          : state.students,
      ),
    [state.students, year, onCurrentRoll],
  );
  const all = useMemo(() => withParents(state), [state]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = all.filter((s) => {
      const graduate = s.status === "GRADUATED";
      // Graduates belong to the year they left in, so on the current roll
      // they stay out until asked for, by status or by name — from any year.
      if (onCurrentRoll && graduate) {
        if (!status && !q) return false;
      } else if (year && s.academicYear !== year) return false;
      // A student can sit in more than one class, so filtering by a class
      // must match any of them — they still appear once in the unfiltered
      // list, as a single record.
      if (klass && !studentClassNames(s).includes(klass)) return false;
      if (section && !studentSectionNames(s).includes(section)) return false;
      if (gender && s.gender !== gender) return false;
      if (status && s.status !== status) return false;
      if (q) {
        const hay =
          `${s.code} ${s.fullName} ${s.parent.name} ${s.parent.phone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
      // With a section chosen the S/N counts that section from 1, in the
      // same register order — as choosing a class counts the class from 1.
      .map((s) =>
        section && s.section === section && s.sectionSerialNo != null
          ? { ...s, serialNo: s.sectionSerialNo }
          : s,
      );

    rows.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "serial")
        cmp =
          a.className.localeCompare(b.className, undefined, { numeric: true }) ||
          (a.serialNo ?? Number.MAX_SAFE_INTEGER) - (b.serialNo ?? Number.MAX_SAFE_INTEGER);
      else if (sortKey === "fullName") cmp = a.fullName.localeCompare(b.fullName);
      else if (sortKey === "code") cmp = a.code.localeCompare(b.code);
      else if (sortKey === "registrationDate")
        cmp =
          new Date(a.registrationDate).getTime() -
          new Date(b.registrationDate).getTime();
      else if (sortKey === "className")
        cmp = a.className.localeCompare(b.className, undefined, {
          numeric: true,
        });
      return sortDir === "asc" ? cmp : -cmp;
    });
    return rows;
  }, [all, search, year, onCurrentRoll, klass, section, gender, status, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  useEffect(() => {
    setPage(1);
  }, [search, year, klass, section, gender, status, sortKey, sortDir]);

  const hasFilters = !!(search || year || klass || section || gender || status);

  function clearFilters() {
    setSearch("");
    setYear(defaultAcademicYear(academics) ?? "");
    setKlass("");
    setSection("");
    setGender("");
    setStatus("");
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "registrationDate" ? "desc" : "asc");
    }
  }

  async function handleDelete() {
    if (!deleting) return;
    const res = await deleteStudent(deleting.id);
    if (res.ok) {
      toast(
        `${deleting.fullName} deleted.${
          res.parentDeleted
            ? " Parent account removed (no other children)."
            : ""
        }`,
      );
    } else {
      toast(res.error ?? "Delete failed", "error");
    }
    setDeleting(null);
  }

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const pageAllSelected =
    pageRows.length > 0 && pageRows.every((s) => selected.has(s.id));

  function togglePage() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (pageAllSelected) pageRows.forEach((s) => next.delete(s.id));
      else pageRows.forEach((s) => next.add(s.id));
      return next;
    });
  }

  async function handleBulkDelete() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBulkBusy(true);
    const res = await bulkDeleteStudents(ids);
    setBulkBusy(false);
    if (res.ok) {
      toast(
        `${res.deletedCount} students deleted.${
          res.parentsDeleted
            ? ` ${res.parentsDeleted} parent account(s) removed.`
            : ""
        } IDs are retired, not reused.`,
        "success",
      );
      setSelected(new Set());
    } else {
      toast(res.error ?? "Bulk delete failed", "error");
    }
    setBulkConfirm(false);
  }

  async function handleExport(fields: string[]) {
    setLastFields(fields);
    const spec = studentsExportSpec(filtered, fields, {
      academicYear: year || "All",
      className: klass || activeDivisionName() || "All",
      section: section || "All",
    });
    const label = { xlsx: "Excel", docx: "Word", pdf: "PDF", csv: "CSV" }[exportFormat];
    try {
      await exportTable(exportFormat, spec);
      toast(`Exported ${filtered.length} students to ${label}.`, "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "The export could not be created.", "error");
    }
  }

  function handlePrint(fields: string[]) {
    setLastFields(fields);
    printStudentsList(
      filtered,
      {
        academicYear: year || "All",
        className: klass || activeDivisionName() || "All",
        section: section || "All",
      },
      fields,
    );
  }

  if (!mounted) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        {t("students.loadingStudents")}
      </div>
    );
  }

  // When the selected year simply has no students but other years do, say so
  // explicitly — otherwise the page looks broken ("students disappeared").
  const activeYearName = defaultAcademicYear(academics);
  const tableEmptyMessage = studentsLoading
    ? "Loading students from the server…"
    : studentsFailed
      ? "Could not load students. Try refreshing the page."
      : year && all.length > 0 && all.every((s) => s.academicYear !== year)
        ? `No students in ${year}. ${
            activeYearName && activeYearName !== year
              ? `Switch the year filter to ${activeYearName} (active year) to see them.`
              : "Choose another academic year."
          }`
        : hasFilters
          ? "No students match your filters."
          : "No students registered yet.";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("students.students")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("students.manageStudentRecordsRegistrationAndProfiles")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Each control asks for the permission the server will ask for. */}
          <Can perform="students.print">
            <Button variant="outline" onClick={() => setFieldDialogMode("print")}>
              <Printer className="me-2 h-4 w-4" /> {t("students.print")}
            </Button>
          </Can>
          <Can perform="students.export">
            <ExportMenu
              label={t("students.export")}
              onPick={(f) => {
                setExportFormat(f);
                setFieldDialogMode("export");
              }}
            />
          </Can>
          <Can perform="students.import">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="me-2 h-4 w-4" /> {t("students.import")}
            </Button>
          </Can>
          <Can perform="students.create">
            <Button
              onClick={() => {
                setEditing(null);
                setReplacing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="me-2 h-4 w-4" /> {t("students.addStudent")}
            </Button>
          </Can>
        </div>
      </div>

      <SummaryCards summary={summary} />

      {/* Toolbar */}
      <div className="rounded-2xl border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
          <div className="relative flex-1 lg:min-w-[14rem]">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("students.searchByIdNameParentOr")}
              className="h-10 w-full rounded-lg border border-input bg-background ps-9 pe-3 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap">
            <AcademicYearSelect
              value={year}
              onChange={setYear}
              allowAll
              className="lg:w-36"
            />
            <DivisionSelect className="lg:w-40" />
            <Select
              value={klass}
              onChange={(e) => {
                setKlass(e.target.value);
                setSection("");
              }}
              className="lg:w-32"
            >
              <option value="">{t("students.allClasses")}</option>
              {classGroups.map((g) =>
                g.label === null ? (
                  g.names.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))
                ) : (
                  <optgroup key={g.label} label={g.label}>
                    {g.names.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </optgroup>
                ),
              )}
            </Select>
            <Select
              value={section}
              onChange={(e) => setSection(e.target.value)}
              className="lg:w-32"
            >
              <option value="">{t("students.allSections")}</option>
              {sectionOptions.map((s) => (
                <option key={s} value={s}>
                  {t("students.section")} {s}
                </option>
              ))}
            </Select>
            <Select
              value={gender}
              onChange={(e) => setGender(e.target.value)}
              className="lg:w-32"
            >
              <option value="">{t("students.allGenders")}</option>
              <option value="MALE">{t("students.male")}</option>
              <option value="FEMALE">{t("students.female")}</option>
            </Select>
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="lg:w-32"
            >
              <option value="">{t("students.allStatus")}</option>
              <option value="ACTIVE">{t("students.active")}</option>
              <option value="INACTIVE">{t("students.inactive")}</option>
              <option value="GRADUATED">{t("students.graduated")}</option>
            </Select>
            {hasFilters && (
              <Button
                variant="ghost"
                onClick={clearFilters}
                className="lg:w-auto"
              >
                <X className="me-1 h-4 w-4" /> {t("students.clear")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Bulk action bar — appears when rows are selected */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
          <p className="text-sm font-medium">
            {selected.size} {t("students.student")}{selected.size === 1 ? "" : "s"} {t("students.selected")}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-9"
              onClick={() => setSelected(new Set())}
            >
              {t("students.clear")}
            </Button>
            <Button
              variant="destructive"
              className="h-9"
              disabled={bulkBusy}
              onClick={() => setBulkConfirm(true)}
            >
              <Trash2 className="me-2 h-4 w-4" />
              {t("students.deleteSelected")}
            </Button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="max-h-[600px] overflow-auto scrollbar-slim">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="sticky top-0 z-10 bg-secondary/95 backdrop-blur">
              <tr className="text-start text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-3 font-medium">
                  <input
                    type="checkbox"
                    aria-label={t("students.selectAllOnThisPage")}
                    checked={pageAllSelected}
                    onChange={togglePage}
                    className="h-4 w-4 cursor-pointer accent-primary"
                  />
                </th>
                <SortableTh
                  label={t("studentReplace.sn")}
                  active={sortKey === "serial"}
                  dir={sortDir}
                  onClick={() => toggleSort("serial")}
                />
                <SortableTh
                  label={t("students.studentId")}
                  active={sortKey === "code"}
                  dir={sortDir}
                  onClick={() => toggleSort("code")}
                />
                <SortableTh
                  label={t("students.name")}
                  active={sortKey === "fullName"}
                  dir={sortDir}
                  onClick={() => toggleSort("fullName")}
                />
                <th className="px-4 py-3 font-medium">{t("students.gender")}</th>
                <th className="px-4 py-3 font-medium">{t("students.parent")}</th>
                <th className="px-4 py-3 font-medium">{t("students.parentPhone")}</th>
                <SortableTh
                  label={t("students.class")}
                  active={sortKey === "className"}
                  dir={sortDir}
                  onClick={() => toggleSort("className")}
                />
                <th className="px-4 py-3 font-medium">{t("students.section")}</th>
                <th className="px-4 py-3 font-medium">{t("students.monthlyFee")}</th>
                <SortableTh
                  label={t("students.regDate")}
                  active={sortKey === "registrationDate"}
                  dir={sortDir}
                  onClick={() => toggleSort("registrationDate")}
                />
                <th className="px-4 py-3 font-medium">{t("students.status")}</th>
                <th className="px-4 py-3 text-end font-medium">{t("students.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={13}
                    className="px-4 py-16 text-center text-muted-foreground"
                  >
                    {studentsLoading ? (
                      <span className="inline-flex items-center gap-2">
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                        {tableEmptyMessage}
                      </span>
                    ) : (
                      tableEmptyMessage
                    )}
                  </td>
                </tr>
              ) : (
                pageRows.map((s, i) => (
                  <tr
                    key={s.id}
                    className={cn(
                      "border-t transition-colors hover:bg-secondary/40",
                      selected.has(s.id) && "bg-primary/5",
                    )}
                  >
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.fullName}`}
                        checked={selected.has(s.id)}
                        onChange={() => toggleOne(s.id)}
                        className="h-4 w-4 cursor-pointer accent-primary"
                      />
                    </td>
                    {/* The student's place in their class register, not
                        the row's place on this page. */}
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {s.serialNo ?? "—"}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium">
                      {s.code}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <StudentAvatar
                          name={s.fullName}
                          studentId={s.id}
                          hasPhoto={s.hasPhoto}
                          photoUrl={s.photoUrl}
                          size="sm"
                          clickable={false}
                        />
                        <Link
                          href={`/students/${s.id}`}
                          className="font-medium text-foreground hover:text-primary hover:underline"
                        >
                          {s.fullName}
                        </Link>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {genderLabel(s.gender)}
                    </td>
                    <td className="px-4 py-3">{s.parent.name}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {s.parent.phone}
                    </td>
                    <td className="px-4 py-3">{studentClassLabel(s)}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {studentSectionNames(s).filter(Boolean).join(" + ") || "—"}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {money(s.monthlyFee)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {shortDate(s.registrationDate)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={STATUS_TONE[s.status]} dot>
                        {s.status.charAt(0) + s.status.slice(1).toLowerCase()}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <RowAction
                          href={`/students/${s.id}`}
                          title={t("students.viewProfile")}
                          icon={Eye}
                        />
                        <RowAction
                          title={t("students.edit")}
                          icon={Pencil}
                          onClick={() => {
                            setEditing(s);
                            setReplacing(null);
                            setFormOpen(true);
                          }}
                        />
                        <RowAction
                          title={t("students.printProfile")}
                          icon={Printer}
                          onClick={() => printStudentProfile(s)}
                        />
                        <RowAction
                          title={t("students.downloadProfile")}
                          icon={Download}
                          onClick={() =>
                            exportStudentsCsv([s], lastFields, `${s.code}.csv`)
                          }
                        />
                        <RowAction
                          title={t("students.delete")}
                          icon={Trash2}
                          danger
                          onClick={() => setDeleting(s)}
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
            total={filtered.length}
            pageSize={pageSize}
            onPageSizeChange={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            onPageChange={setPage}
          />
        </div>
      </div>

      <div className="flex justify-end">
        <button
          onClick={() => {
            resetStudents();
            toast(t("students.listReloaded"), "info");
          }}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="h-3.5 w-3.5" /> {t("students.reloadList")}
        </button>
      </div>

      <StudentFormDialog
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setReplacing(null);
        }}
        student={editing}
        replacing={replacing}
        onSaved={(msg, tone) => toast(msg, tone ?? "success")}
      />
      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onDone={(r) =>
          toast(
            `Import complete: ${r.imported} added, ${r.skipped} skipped, ${r.failed} failed.`,
            r.failed > 0 ? "error" : "success",
          )
        }
      />
      <ConfirmDialog
        open={!!deleting}
        title={t("students.deleteStudent")}
        message={
          deleting
            ? `Delete ${deleting.fullName} (${deleting.code})? If this is the parent's only child, the parent account will also be removed. This cannot be undone.`
            : ""
        }
        onConfirm={handleDelete}
        onClose={() => setDeleting(null)}
        // Delete, and register someone new in this student's place — keeping
        // their ID, their S/N, both or neither. Nothing is deleted until that
        // registration is saved.
        extraAction={{
          label: t("studentReplace.action"),
          onClick: () => {
            if (!deleting) return;
            setEditing(null);
            setReplacing(deleting);
            setDeleting(null);
            setFormOpen(true);
          },
        }}
      />
      <ConfirmDialog
        open={bulkConfirm}
        title={t("students.deleteSelectedStudents")}
        message={`Delete ${selected.size} selected student${
          selected.size === 1 ? "" : "s"
        }? Their IDs are retired and never reused. A parent is removed only if none of their children remain. This cannot be undone.`}
        onConfirm={handleBulkDelete}
        onClose={() => setBulkConfirm(false)}
      />
      <FieldSelectDialog
        open={fieldDialogMode !== null}
        onClose={() => setFieldDialogMode(null)}
        title={
          fieldDialogMode === "print"
            ? t("students.selectFieldsToPrint")
            : t("students.selectFieldsToExport")
        }
        description={
          fieldDialogMode === "print"
            ? t("students.selectFieldsToPrintDesc")
            : t("students.selectFieldsToExportDesc")
        }
        fields={studentExportFields()}
        defaultSelected={lastFields}
        confirmLabel={
          fieldDialogMode === "print" ? t("students.print") : t("students.export")
        }
        onConfirm={(fields) => {
          if (fieldDialogMode === "print") handlePrint(fields);
          else if (fieldDialogMode === "export") void handleExport(fields);
        }}
      />
    </div>
  );
}

function SortableTh({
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
          "inline-flex items-center gap-1 uppercase tracking-wide transition-colors hover:text-foreground",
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

function RowAction({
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
