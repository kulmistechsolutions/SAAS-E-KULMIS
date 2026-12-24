"use client";


import { DivisionSelect } from "@/components/academics/division-select";
import { useOnDivisionChange } from "@/lib/academics/use-division";
import { useT } from "@/lib/i18n/provider";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Eye,
  FileText,
  Loader2,
  Lock,
  Search,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  apiDeleteLibraryDocument,
  apiLibraryStorageUsage,
  apiListLibraryDocuments,
  apiUploadLibraryDocument,
  fetchLibraryDocumentFile,
  type LibraryDocument,
  type LibraryStorageUsage,
} from "@/lib/library/api";
import {
  activeAcademicYear,
  ensureAcademicsLoaded,
  groupClassesByStructure,
  useAcademicsState,
  inActiveDivision,
} from "@/lib/academics/store";
import { toast } from "@/lib/toast";

const MAX_PDF_BYTES = 50 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentsTab() {
  const t = useT();
  const tr = useT();
  const academics = useAcademicsState();
  const year = activeAcademicYear();

  const [allDocs, setDocs] = useState<LibraryDocument[]>([]);
  const [usage, setUsage] = useState<LibraryStorageUsage | null>(null);
  const [q, setQ] = useState("");
  const [filterClassId, setFilterClassId] = useState("");
  const [loading, setLoading] = useState(true);

  // Upload form
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [description, setDescription] = useState("");
  const [classId, setClassId] = useState("");
  const [allowDownload, setAllowDownload] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const classes = useMemo(
    () => inActiveDivision(academics.classes).filter((c) => !year || c.academicYear === year),
    [academics.classes, year],
  );
  const classGroups = useMemo(
    () =>
      groupClassesByStructure(
        classes,
        (c) => c.name,
        year || undefined,
        tr("common.defaultGrades"),
      ),
    [classes, year, academics.structureTrees, tr],
  );

  // A document for everyone belongs to every division.
  const docs = useMemo(() => {
    if (!academics.activeDivisionId) return allDocs;
    const own = new Set(inActiveDivision(academics.classes).map((c) => c.id));
    return allDocs.filter((d) => !d.classId || own.has(d.classId));
  }, [allDocs, academics.classes, academics.activeDivisionId]);
  useOnDivisionChange(() => {
    setClassId("");
    setFilterClassId("");
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, u] = await Promise.all([
        apiListLibraryDocuments({
          q: q.trim() || undefined,
          classId: filterClassId || undefined,
        }),
        apiLibraryStorageUsage().catch(() => null),
      ]);
      setDocs(list);
      if (u) setUsage(u);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not load documents", "error");
    } finally {
      setLoading(false);
    }
  }, [q, filterClassId]);

  useEffect(() => {
    void ensureAcademicsLoaded();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  function onPickFile(f: File | null) {
    if (!f) {
      setFile(null);
      return;
    }
    if (f.type !== "application/pdf") {
      toast("Only PDF files can be uploaded", "error");
      return;
    }
    if (f.size > MAX_PDF_BYTES) {
      toast(`That PDF is ${formatBytes(f.size)}. Maximum is 50 MB.`, "error");
      return;
    }
    setFile(f);
    // Offer the filename as the title so the admin rarely has to type one.
    if (!title.trim()) setTitle(f.name.replace(/\.pdf$/i, ""));
  }

  function resetForm() {
    setFile(null);
    setTitle("");
    setAuthor("");
    setDescription("");
    setClassId("");
    setAllowDownload(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function upload() {
    if (!file) return toast("Choose a PDF file", "error");
    if (!title.trim()) return toast("Title is required", "error");
    setUploading(true);
    try {
      await apiUploadLibraryDocument({
        file,
        title: title.trim(),
        description: description.trim() || undefined,
        author: author.trim() || undefined,
        classId: classId || undefined,
        allowDownload,
      });
      toast("Book uploaded", "success");
      resetForm();
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Upload failed", "error");
    } finally {
      setUploading(false);
    }
  }

  async function preview(id: string) {
    setPreviewingId(id);
    try {
      const blob = await fetchLibraryDocumentFile(id);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noreferrer");
      // The new tab holds its own reference once opened; release ours after
      // giving it a moment to load rather than the instant it's revoked.
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not open the PDF", "error");
    } finally {
      setPreviewingId(null);
    }
  }

  async function remove(doc: LibraryDocument) {
    if (!confirm(`Delete "${doc.title}"? This removes the PDF for good.`)) return;
    try {
      await apiDeleteLibraryDocument(doc.id);
      toast("Book deleted", "success");
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Delete failed", "error");
    }
  }

  const usedPct =
    usage?.limitBytes && usage.limitBytes > 0
      ? Math.min(100, Math.round((usage.usedBytes / usage.limitBytes) * 100))
      : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
      {/* ── Upload ── */}
      <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
        <div>
          <h2 className="font-semibold">{tr("libraryDocumentsTab.uploadABook")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {tr("libraryDocumentsTab.pdfOnlyUpTo50Mb")}
          </p>
        </div>

        {usage && (
          <div className="rounded-lg border bg-secondary/40 px-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{tr("libraryDocumentsTab.storageUsed")}</span>
              <span className="text-muted-foreground">
                {formatBytes(usage.usedBytes)}
                {usage.limitMb == null ? " (unlimited)" : ` / ${usage.limitMb} MB`}
              </span>
            </div>
            {usedPct != null && (
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-background">
                <div
                  className={`h-full rounded-full transition-all ${
                    usedPct >= 90 ? "bg-rose-500" : "bg-primary"
                  }`}
                  style={{ width: `${usedPct}%` }}
                />
              </div>
            )}
          </div>
        )}

        <div>
          <Label htmlFor="pdf">{tr("libraryDocumentsTab.pdfFile")}</Label>
          <input
            id="pdf"
            ref={fileRef}
            type="file"
            accept="application/pdf"
            onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
            className="mt-1.5 block w-full text-sm file:me-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground hover:file:bg-primary/90"
          />
          {file && (
            <p className="mt-1 text-xs text-muted-foreground">
              {file.name} · {formatBytes(file.size)}
            </p>
          )}
        </div>

        <div>
          <Label htmlFor="doc-title">{tr("libraryDocumentsTab.title")}</Label>
          <Input
            id="doc-title"
            className="mt-1.5"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div>
          <Label htmlFor="doc-author">{tr("libraryDocumentsTab.authorOptional")}</Label>
          <Input
            id="doc-author"
            className="mt-1.5"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
          />
        </div>

        <div>
          <Label htmlFor="doc-desc">{tr("libraryDocumentsTab.descriptionOptional")}</Label>
          <Textarea
            id="doc-desc"
            className="mt-1.5 min-h-[70px]"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div>
          <Label htmlFor="doc-class">{tr("libraryDocumentsTab.whoCanReadIt")}</Label>
          <Select
            id="doc-class"
            className="mt-1.5"
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
          >
            <option value="">{tr("libraryDocumentsTab.everyStudentInTheSchool")}</option>
            {classGroups.map((g) =>
              g.label === null ? (
                g.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {tr("libraryDocumentsTab.only")} {c.name}
                  </option>
                ))
              ) : (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {tr("libraryDocumentsTab.only")} {c.name}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </Select>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("libraryDocumentsTab.lockedToAClassNoOther")}
          </p>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={allowDownload}
            onChange={(e) => setAllowDownload(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-input"
          />
          <span>
            {tr("libraryDocumentsTab.allowDownload")}
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {tr("libraryDocumentsTab.offReadOnScreenOnlyNo")}
            </span>
          </span>
        </label>

        <div className="flex gap-2">
          <Button onClick={() => void upload()} disabled={uploading || !file}>
            <Upload className="me-2 h-4 w-4" />
            {uploading ? "Uploading…" : "Upload"}
          </Button>
          {file && (
            <Button variant="outline" onClick={resetForm} disabled={uploading}>
              {tr("libraryDocumentsTab.clear")}
            </Button>
          )}
        </div>
      </div>

      {/* ── List ── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 rounded-xl border bg-secondary/30 px-3 py-2 text-xs">
          <p className="text-muted-foreground">
            {tr("libraryDocumentsTab.studentsReadTheseAt")} <span className="font-mono">{tr("libraryDocumentsTab.libraryPortal")}</span> {tr("libraryDocumentsTab.theySignInWithJustTheir")}
          </p>
          <Button
            variant="outline"
            className="h-7 shrink-0 px-2.5 text-xs"
            onClick={() => {
              void navigator.clipboard.writeText(
                `${window.location.origin}/library-portal/login`,
              );
              toast("Portal link copied", "success");
            }}
          >
            {tr("libraryDocumentsTab.copyLink")}
          </Button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="ps-9"
              placeholder={tr("libraryDocumentsTab.searchByTitleAuthor")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <DivisionSelect className="sm:w-44" />
          <Select
            className="sm:w-56"
            value={filterClassId}
            onChange={(e) => setFilterClassId(e.target.value)}
          >
            <option value="">{tr("libraryDocumentsTab.allClasses")}</option>
            {classGroups.map((g) =>
              g.label === null ? (
                g.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))
              ) : (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </Select>
        </div>

        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          {loading ? (
            <p className="px-4 py-12 text-center text-sm text-muted-foreground">
              {tr("libraryDocumentsTab.loading")}
            </p>
          ) : docs.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-muted-foreground">
              <FileText className="mx-auto mb-2 h-7 w-7 opacity-40" />
              {tr("libraryDocumentsTab.noBooksUploadedYet")}
            </div>
          ) : (
            <ul className="divide-y">
              {docs.map((d) => (
                <li key={d.id} className="flex items-start gap-3 px-4 py-3">
                  <FileText className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{d.title}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {d.author ? `${d.author} · ` : ""}
                      {formatBytes(d.fileSizeBytes)}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          d.class
                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        {d.class ? (
                          <>
                            <Lock className="h-3 w-3" /> {d.class.name} {tr("libraryDocumentsTab.only")}
                          </>
                        ) : (
                          <>
                            <Users className="h-3 w-3" /> {tr("libraryDocumentsTab.allStudents")}
                          </>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {d.allowDownload ? (
                          <>
                            <Download className="h-3 w-3" /> {tr("libraryDocumentsTab.downloadAllowed")}
                          </>
                        ) : (
                          <>
                            <Eye className="h-3 w-3" /> {tr("libraryDocumentsTab.readOnly")}
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      onClick={() => void preview(d.id)}
                      disabled={previewingId === d.id}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"
                      aria-label={tr("libraryDocumentsTab.preview")}
                      title={tr("libraryDocumentsTab.preview")}
                    >
                      {previewingId === d.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(d)}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-rose-100 hover:text-rose-600"
                      aria-label={tr("libraryDocumentsTab.delete")}
                      title={tr("libraryDocumentsTab.delete")}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
