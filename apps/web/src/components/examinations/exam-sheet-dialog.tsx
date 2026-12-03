"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Eye, FileDown, Loader2, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { API_URL, TENANT, getAccessToken } from "@/lib/api";
import type { Exam } from "@/lib/examinations/types";
import { toast } from "@/lib/toast";

/**
 * The exam sheet of one class as a PDF, on the school's letterhead: every
 * student in register order with a blank column for each subject chosen here,
 * for marks written by hand in the hall and typed in later.
 */
export function ExamSheetDialog({ exam, onClose }: { exam: Exam | null; onClose: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [withTotal, setWithTotal] = useState(true);
  const [orientation, setOrientation] = useState<"auto" | "portrait" | "landscape">("auto");
  const [busy, setBusy] = useState(false);
  /** The built sheet, shown before it is saved. */
  const [preview, setPreview] = useState<{ url: string; blob: Blob; name: string } | null>(null);

  useEffect(() => {
    if (exam) setPicked(new Set(exam.subjects));
    setPreview(null);
  }, [exam]);

  // A preview belongs to the choices it was built from.
  useEffect(() => {
    setPreview(null);
  }, [picked, withTotal, orientation]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  const subjects = exam?.subjects ?? [];
  const allOn = subjects.length > 0 && picked.size === subjects.length;

  function toggle(s: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  }

  async function build(): Promise<{ blob: Blob; name: string } | null> {
    if (!exam || picked.size === 0) return null;
    setBusy(true);
    try {
      const params = new URLSearchParams();
      // Keep the exam's own order, not the order they were ticked in.
      for (const s of subjects) if (picked.has(s)) params.append("subjects", s);
      if (!withTotal) params.set("total", "0");
      if (orientation !== "auto") params.set("orientation", orientation);
      const token = getAccessToken();
      const res = await fetch(`${API_URL}/api/examinations/${exam.id}/sheet?${params}`, {
        headers: {
          "x-tenant-subdomain": TENANT,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (!res.ok) {
        let msg = "Could not build the exam sheet.";
        try {
          const body = (await res.json()) as { message?: string | string[] };
          if (body.message) msg = Array.isArray(body.message) ? body.message.join(", ") : body.message;
        } catch {
          /* not JSON */
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const star = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
      const plain = /filename="?([^";]+)"?/i.exec(cd)?.[1];
      const name = star ? decodeURIComponent(star) : plain ?? `${exam.name}-${exam.className}.pdf`;
      return { blob, name };
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not build the exam sheet.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function showPreview() {
    const built = await build();
    if (built) setPreview({ ...built, url: URL.createObjectURL(built.blob) });
  }

  async function download() {
    const built = preview ?? (await build());
    if (!built) return;
    const url = URL.createObjectURL(built.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = built.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Exam sheet downloaded", "success");
    onClose();
  }

  function printPreview() {
    const frame = document.getElementById("exam-sheet-frame") as HTMLIFrameElement | null;
    try {
      frame?.contentWindow?.focus();
      frame?.contentWindow?.print();
    } catch {
      if (preview) window.open(preview.url, "_blank");
    }
  }

  return (
    <Dialog
      open={!!exam}
      onClose={onClose}
      title="Exam sheet (PDF)"
      description={
        exam
          ? `${exam.name} · ${exam.className}${exam.section && exam.section !== "—" ? ` — ${exam.section}` : ""} · ${exam.term}`
          : ""
      }
      className={preview ? "max-w-5xl" : "max-w-lg"}
      footer={
        preview ? (
          <>
            <Button variant="outline" onClick={() => setPreview(null)}>
              <ArrowLeft className="me-2 h-4 w-4" />
              Change
            </Button>
            <Button variant="outline" onClick={printPreview}>
              <Printer className="me-2 h-4 w-4" />
              Print
            </Button>
            <Button onClick={() => void download()}>
              <FileDown className="me-2 h-4 w-4" />
              Download PDF
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="outline" disabled={busy || picked.size === 0} onClick={() => void download()}>
              <FileDown className="me-2 h-4 w-4" />
              Download
            </Button>
            <Button disabled={busy || picked.size === 0} onClick={() => void showPreview()}>
              {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Eye className="me-2 h-4 w-4" />}
              Preview
            </Button>
          </>
        )
      }
    >
      {preview ? (
        <iframe
          id="exam-sheet-frame"
          src={preview.url}
          title="Exam sheet preview"
          className="h-[70vh] w-full rounded-xl border bg-muted"
        />
      ) : (
      <div className="space-y-4">
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium">
              Subjects on the sheet ({picked.size}/{subjects.length})
            </span>
            <button
              type="button"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => setPicked(allOn ? new Set() : new Set(subjects))}
            >
              {allOn ? "Clear all" : "Select all"}
            </button>
          </div>
          {subjects.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              This exam has no subjects yet.
            </p>
          ) : (
            <div className="grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border p-2 scrollbar-slim">
              {subjects.map((s) => (
                <label
                  key={s}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted/60"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[hsl(var(--primary))]"
                    checked={picked.has(s)}
                    onChange={() => toggle(s)}
                  />
                  <span className="truncate">{s}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[hsl(var(--primary))]"
              checked={withTotal}
              onChange={(e) => setWithTotal(e.target.checked)}
            />
            Total column
          </label>
          <Select value={orientation} onChange={(e) => setOrientation(e.target.value as typeof orientation)}>
            <option value="auto">Page: automatic</option>
            <option value="portrait">Page: portrait</option>
            <option value="landscape">Page: landscape</option>
          </Select>
        </div>

        <p className="text-xs text-muted-foreground">
          Printed on the school&apos;s letterhead (banner or logo from Settings), with every active student of
          the class in register order and signature lines at the bottom.
        </p>
      </div>
      )}
    </Dialog>
  );
}
