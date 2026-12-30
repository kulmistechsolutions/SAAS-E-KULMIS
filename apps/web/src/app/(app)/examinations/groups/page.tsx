"use client";


import { useT } from "@/lib/i18n/provider";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  assignExamGroup,
  createExamGroup,
  publishExamGroup,
  unpublishExamGroup,
  useExaminationsState,
} from "@/lib/examinations/store";
import { apiDownloadGroupResultsExcel, apiDownloadGroupResultsPdf } from "@/lib/examinations/api";
import { AcademicYearSelect } from "@/components/academics/academic-year-select";
import { useAcademicYearSelect } from "@/lib/academics/year-select";
import { toast } from "@/lib/toast";
import { ExportMenu } from "@/components/export/export-menu";
import { compareNames } from "@ekulmis/shared";

export default function ExamGroupsPage() {
  const t = useT();
  const { examGroups, exams } = useExaminationsState();
  const [name, setName] = useState("");
  const { year, setYear } = useAcademicYearSelect("exam-groups-year");
  const [desc, setDesc] = useState("");
  const [managingGroupId, setManagingGroupId] = useState<string | null>(null);
  const [termFilter, setTermFilter] = useState("");
  const [selectedExamIds, setSelectedExamIds] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [publishingGroupId, setPublishingGroupId] = useState<string | null>(null);
  const [unpublishingGroupId, setUnpublishingGroupId] = useState<string | null>(null);
  const [exportClassId, setExportClassId] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  async function handleCreate() {
    if (!name.trim()) {
      toast("Group name required", "error");
      return;
    }
    const res = await createExamGroup(name.trim(), year, desc || undefined);
    if (!res.ok) {
      toast(res.error ?? "Failed to create group", "error");
      return;
    }
    toast("Exam group created", "success");
    setName("");
    setDesc("");
  }

  const managingGroup = examGroups.find((g) => g.id === managingGroupId) ?? null;

  const groupExams = useMemo(
    () => (managingGroup ? exams.filter((e) => e.examGroupId === managingGroup.id) : []),
    [exams, managingGroup],
  );

  const addableExams = useMemo(() => {
    if (!managingGroup) return [];
    return exams.filter(
      (e) =>
        e.academicYear === managingGroup.academicYear &&
        e.examGroupId !== managingGroup.id &&
        (!termFilter || e.term === termFilter),
    );
  }, [exams, managingGroup, termFilter]);

  const availableTerms = useMemo(() => {
    if (!managingGroup) return [];
    const terms = new Set(
      exams.filter((e) => e.academicYear === managingGroup.academicYear).map((e) => e.term),
    );
    return [...terms].sort();
  }, [exams, managingGroup]);

  const groupClasses = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of groupExams) map.set(e.classId, e.className);
    return [...map.entries()]
      .map(([classId, className]) => ({ classId, className }))
      .sort((a, b) => compareNames(a.className, b.className));
  }, [groupExams]);

  function openManage(groupId: string) {
    setManagingGroupId(groupId === managingGroupId ? null : groupId);
    setTermFilter("");
    setSelectedExamIds(new Set());
    setExportClassId("");
  }

  function toggleExamSelected(examId: string) {
    setSelectedExamIds((prev) => {
      const next = new Set(prev);
      if (next.has(examId)) next.delete(examId);
      else next.add(examId);
      return next;
    });
  }

  async function handleAddSelected() {
    if (!managingGroup || selectedExamIds.size === 0) return;
    setAdding(true);
    const ids = [...selectedExamIds];
    const results = await Promise.all(
      ids.map((examId) => assignExamGroup(examId, managingGroup.id)),
    );
    setAdding(false);
    const failed = results.filter((r) => !r.ok).length;
    if (failed > 0) {
      toast(`Added ${ids.length - failed}, ${failed} failed`, "error");
    } else {
      toast(`Added ${ids.length} exam(s) to ${managingGroup.name}`, "success");
    }
    setSelectedExamIds(new Set());
  }

  async function handleRemoveFromGroup(examId: string) {
    const res = await assignExamGroup(examId, null);
    if (!res.ok) toast(res.error ?? "Failed to remove exam from group", "error");
  }

  async function handleExportGroup(groupId: string) {
    setExporting(true);
    try {
      const { blob, filename } = await apiDownloadGroupResultsExcel(
        groupId,
        exportClassId || undefined,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast(t("examinationsGroups.exportDownloaded"), "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setExporting(false);
    }
  }

  async function handleExportGroupPdf(groupId: string) {
    // Unlike Excel (one sheet per class when "All Classes" is picked), a PDF
    // is a single flat table — it needs one specific class to export.
    if (!exportClassId) {
      toast(t("examinationsGroups.pickAClassToExportAPdf"), "error");
      return;
    }
    setExportingPdf(true);
    try {
      const { blob, filename } = await apiDownloadGroupResultsPdf(groupId, exportClassId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast(t("examinationsGroups.exportDownloaded"), "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setExportingPdf(false);
    }
  }

  async function handlePublishGroup(groupId: string, groupName: string) {
    setPublishingGroupId(groupId);
    const res = await publishExamGroup(groupId);
    setPublishingGroupId(null);
    if (!res.ok) {
      toast(res.error ?? "Failed to publish exam group", "error");
      return;
    }
    if (res.failed && res.failed > 0) {
      toast(
        `${groupName}: published ${res.published}, ${res.skipped} already published, ${res.failed} failed`,
        "error",
      );
    } else {
      toast(
        `${groupName}: published ${res.published} exam(s)${res.skipped ? `, ${res.skipped} already published` : ""}`,
        "success",
      );
    }
  }

  async function handleUnpublishGroup(groupId: string, groupName: string) {
    setUnpublishingGroupId(groupId);
    const res = await unpublishExamGroup(groupId);
    setUnpublishingGroupId(null);
    if (!res.ok) {
      toast(res.error ?? "Failed to unpublish exam group", "error");
      return;
    }
    if (res.failed && res.failed > 0) {
      toast(
        `${groupName}: unpublished ${res.unpublished}, ${res.skipped} already unpublished, ${res.failed} failed`,
        "error",
      );
    } else {
      toast(
        `${groupName}: unpublished ${res.unpublished} exam(s)${res.skipped ? `, ${res.skipped} already unpublished` : ""}`,
        "success",
      );
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("examinationsGroups.examGroups")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("examinationsGroups.combineMultipleExaminationsIntoWeightedFinal")}
          </p>
        </div>
        <ExportMenu
          disabled={examGroups.length === 0}
          spec={() => ({
            title: "Exam Groups",
            fileName: "exam-groups",
            subtitle: [`${examGroups.length} group(s)`],
            columns: [
              { key: "name", label: "Group" },
              { key: "year", label: "Academic Year" },
              { key: "count", label: "Exams", align: "right" },
              { key: "exams", label: "Exams in the group" },
              { key: "description", label: "Description" },
            ],
            rows: examGroups.map((g) => {
              const inGroup = exams.filter((e) => e.examGroupId === g.id);
              return {
                name: g.name,
                year: g.academicYear,
                count: inGroup.length,
                exams: inGroup.map((e) => `${e.name} (${e.className})`).join(", "),
                description: g.description ?? "",
              };
            }),
          })}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <h2 className="font-semibold">{t("examinationsGroups.createGroup")}</h2>
          <div className="mt-4 space-y-4">
            <div>
              <Label required>{t("examinationsGroups.groupName")}</Label>
              <Input className="mt-1.5" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("examinationsGroups.eGAcademicFinal")} />
            </div>
            <div>
              <Label>{t("examinationsGroups.academicYear")}</Label>
              <AcademicYearSelect className="mt-1.5" value={year} onChange={setYear} />
            </div>
            <div>
              <Label>{t("examinationsGroups.description")}</Label>
              <Input className="mt-1.5" value={desc} onChange={(e) => setDesc(e.target.value)} />
            </div>
            <Button onClick={handleCreate}>{t("examinationsGroups.createGroup")}</Button>
          </div>
        </div>

        <div className="rounded-2xl border bg-card shadow-sm lg:col-span-2">
          <p className="border-b px-5 py-3 font-semibold">{t("examinationsGroups.existingGroups")}</p>
          <ul className="divide-y">
            {examGroups.map((g) => {
              const groupExamsAll = exams.filter((e) => e.examGroupId === g.id);
              const count = groupExamsAll.length;
              const publishedCount = groupExamsAll.filter((e) => e.status === "PUBLISHED").length;
              const isOpen = managingGroupId === g.id;
              return (
                <li key={g.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="font-medium">{g.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {g.academicYear} · {count} {t("examinationsGroups.examS")}
                        {count > 0 ? ` · ${publishedCount}/${count} ${t("examinationsGroups.published")}` : ""}
                      </p>
                      {g.description && (
                        <p className="mt-1 text-xs text-muted-foreground">{g.description}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        disabled={count === 0 || publishedCount === count || publishingGroupId === g.id}
                        onClick={() => handlePublishGroup(g.id, g.name)}
                      >
                        {publishingGroupId === g.id ? "…" : t("examinationsGroups.publishAll")}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={count === 0 || publishedCount === 0 || unpublishingGroupId === g.id}
                        onClick={() => handleUnpublishGroup(g.id, g.name)}
                      >
                        {unpublishingGroupId === g.id ? "…" : t("examinationsGroups.unpublishAll")}
                      </Button>
                      <Button variant="outline" onClick={() => openManage(g.id)}>
                        {isOpen ? t("examinationsGroups.close") : t("examinationsGroups.manageExams")}
                      </Button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-4 grid gap-4 rounded-xl border bg-secondary/30 p-4 sm:grid-cols-2">
                      <div>
                        <p className="mb-2 text-sm font-medium">{t("examinationsGroups.inThisGroup")}</p>
                        {groupExams.length === 0 ? (
                          <p className="text-xs text-muted-foreground">{t("examinationsGroups.noExamsYet")}</p>
                        ) : (
                          <ul className="max-h-64 space-y-1 overflow-y-auto">
                            {groupExams.map((e) => (
                              <li
                                key={e.id}
                                className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs"
                              >
                                <span>
                                  {e.name} — {e.term} · {e.className} {e.section}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFromGroup(e.id)}
                                  className="text-muted-foreground hover:text-destructive"
                                >
                                  {t("examinationsGroups.remove")}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}

                        {groupExams.length > 0 && (
                          <div className="mt-3 flex items-center gap-2">
                            <Select
                              className="h-8 flex-1 text-xs"
                              value={exportClassId}
                              onChange={(e) => setExportClassId(e.target.value)}
                            >
                              <option value="">{t("examinationsGroups.allClasses")}</option>
                              {groupClasses.map((c) => (
                                <option key={c.classId} value={c.classId}>{c.className}</option>
                              ))}
                            </Select>
                            <Button
                              variant="outline"
                              className="h-8 px-3 text-xs"
                              disabled={exporting}
                              onClick={() => handleExportGroup(g.id)}
                            >
                              {exporting ? "…" : t("examinationsGroups.exportExcel")}
                            </Button>
                            <Button
                              variant="outline"
                              className="h-8 px-3 text-xs"
                              disabled={exportingPdf}
                              onClick={() => handleExportGroupPdf(g.id)}
                            >
                              {exportingPdf ? "…" : t("examinationsGroups.exportPdf")}
                            </Button>
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <p className="text-sm font-medium">{t("examinationsGroups.addExams")}</p>
                          <Select
                            className="h-8 w-auto text-xs"
                            value={termFilter}
                            onChange={(e) => setTermFilter(e.target.value)}
                          >
                            <option value="">{t("examinationsGroups.allTerms")}</option>
                            {availableTerms.map((term) => (
                              <option key={term} value={term}>{term}</option>
                            ))}
                          </Select>
                        </div>
                        {addableExams.length === 0 ? (
                          <p className="text-xs text-muted-foreground">{t("examinationsGroups.noExamsAvailable")}</p>
                        ) : (
                          <ul className="max-h-64 space-y-1 overflow-y-auto">
                            {addableExams.map((e) => (
                              <li key={e.id}>
                                <label className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-xs">
                                  <input
                                    type="checkbox"
                                    checked={selectedExamIds.has(e.id)}
                                    onChange={() => toggleExamSelected(e.id)}
                                  />
                                  <span>
                                    {e.name} — {e.term} · {e.className} {e.section}
                                  </span>
                                </label>
                              </li>
                            ))}
                          </ul>
                        )}
                        <Button
                          className="mt-3"
                          disabled={selectedExamIds.size === 0 || adding}
                          onClick={handleAddSelected}
                        >
                          {adding
                            ? "…"
                            : `${t("examinationsGroups.addSelected")} (${selectedExamIds.size})`}
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
