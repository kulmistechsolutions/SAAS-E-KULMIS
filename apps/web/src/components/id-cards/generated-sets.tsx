"use client";

import { DivisionSelect } from "@/components/academics/division-select";
import { useOnDivisionChange } from "@/lib/academics/use-division";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, FileDown, FileText, Loader2, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { activeAcademicYear, classNamesForYear, useAcademicsState, activeDivisionId, classNameInActiveDivision } from "@/lib/academics/store";
import {
  apiCardBatch,
  apiListCardBatches,
  apiMarkBatchPrinted,
  type CardBatchRow,
} from "@/lib/id-cards/api";
import { reopenBatch } from "@/lib/id-cards/batches";
import type { CardDesign } from "@/lib/id-cards/elements";
import { downloadCardsFile, type CardFileKind } from "@/lib/id-cards/export-file";
import { paginate } from "@/lib/id-cards/layout";
import { printCards, renderCard, type PrintRequest } from "@/lib/id-cards/print";
import { CARD_CSS } from "@/lib/id-cards/templates";
import { CARD_TYPES } from "@/lib/id-cards/types";
import { useT } from "@/lib/i18n/provider";
import { useStudentsState, getState as getStudentsState } from "@/lib/students/store";
import { toast } from "@/lib/toast";

const TYPE_LABEL = new Map(CARD_TYPES.map((c) => [c.id as string, c.label]));
const rowKey = (r: CardBatchRow) => `${r.batchId}|${r.className ?? ""}|${r.academicYear ?? ""}`;

/** Every set of cards the school has generated: pick a class, open it, take it out again. */
export function GeneratedSets({ designs }: { designs: Record<string, CardDesign> }) {
  const t = useT();
  useStudentsState();
  // Whole, not the division on show: an old set may hold any student.
  const register = getStudentsState();
  const academics = useAcademicsState();
  const [klass, setKlass] = useState("");
  const [allRows, setRows] = useState<CardBatchRow[] | null>(null);
  const rows = useMemo(
    () => allRows && allRows.filter((r) => !activeDivisionId() || classNameInActiveDivision(r.className)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read through the store
    [allRows, academics],
  );
  useOnDivisionChange(() => {
    setKlass("");
    setPage(0);
  });
  const [seen, setSeen] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<{ row: CardBatchRow; req: PrintRequest } | null>(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    let stale = false;
    setRows(null);
    apiListCardBatches(klass || undefined)
      .then((r) => {
        if (stale) return;
        setRows(r);
        if (!klass) setSeen([...new Set(r.map((x) => x.className).filter((c): c is string => !!c))]);
      })
      .catch(() => {
        if (stale) return;
        setRows([]);
        toast(t("idCards.setsLoadFailed"), "error");
      });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` only words the error; the request reads the division
  }, [klass, academics.activeDivisionId]);

  // This year's classes first, then any older class that still has cards.
  const classes = useMemo(
    () => [...new Set([...classNamesForYear(activeAcademicYear()), ...seen.filter(classNameInActiveDivision)])],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read through the store
    [academics.classes, seen],
  );

  async function rebuild(row: CardBatchRow): Promise<PrintRequest | null> {
    const batch = await apiCardBatch(row.batchId);
    const req = await reopenBatch(batch, register, designs, { className: row.className });
    if (req.contexts.length === 0) {
      toast(t("idCards.setNoStudents"), "error");
      return null;
    }
    const type = TYPE_LABEL.get(row.cardType) ?? "ID Cards";
    return { ...req, title: [type, row.className].filter(Boolean).join(" - ") };
  }

  async function run(row: CardBatchRow, action: "view" | CardFileKind, ready?: PrintRequest) {
    setBusy(`${rowKey(row)}|${action}`);
    try {
      const req = ready ?? (await rebuild(row));
      if (!req) return;
      if (action === "view") {
        setPage(0);
        setOpen({ row, req });
      } else {
        await downloadCardsFile(req, action);
        void apiMarkBatchPrinted(row.batchId).catch(() => undefined);
      }
    } catch {
      toast(t("idCards.fileFailed"), "error");
    } finally {
      setBusy(null);
    }
  }

  const icon = (row: CardBatchRow, action: "view" | CardFileKind) => {
    if (busy === `${rowKey(row)}|${action}`) return <Loader2 className="me-2 h-4 w-4 animate-spin" />;
    if (action === "view") return <Eye className="me-2 h-4 w-4" />;
    return action === "pdf" ? <FileDown className="me-2 h-4 w-4" /> : <FileText className="me-2 h-4 w-4" />;
  };

  const sheets = useMemo(() => (open ? paginate(open.req.contexts, open.req.grid.perPage) : []), [open]);

  return (
    <div className="rounded-2xl border bg-card p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{t("idCards.generatedSets")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("idCards.generatedSetsHint")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
        <DivisionSelect className="w-44" />
        <Select
          aria-label={t("idCards.class")}
          value={klass}
          onChange={(e) => setKlass(e.target.value)}
          className="w-52"
        >
          <option value="">{t("idCards.allClasses")}</option>
          {classes.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </Select>
        </div>
      </div>

      {rows === null ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          <Loader2 className="me-2 inline h-4 w-4 animate-spin" />
          {t("idCards.loading")}
        </p>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t("idCards.noSets")}</p>
      ) : (
        <ul className="max-h-[460px] divide-y overflow-y-auto rounded-xl border">
          {rows.map((r) => (
            <li key={rowKey(r)} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium">
                  {r.className ?? "—"} · {TYPE_LABEL.get(r.cardType) ?? r.cardType}
                </p>
                <p className="text-xs text-muted-foreground">
                  {new Date(r.createdAt).toLocaleString()} · {r.cards} {t("idCards.cardsWord")}
                  {r.academicYear ? ` · ${r.academicYear}` : ""}
                </p>
                {!r.exact && (
                  <p className="text-xs text-amber-600 dark:text-amber-500">{t("idCards.setOldDesign")}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button disabled={!!busy} onClick={() => void run(r, "view")}>
                  {icon(r, "view")} {t("idCards.viewSet")}
                </Button>
                <Button variant="outline" disabled={!!busy} onClick={() => void run(r, "pdf")}>
                  {icon(r, "pdf")} PDF
                </Button>
                <Button variant="outline" disabled={!!busy} onClick={() => void run(r, "docx")}>
                  {icon(r, "docx")} Word
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={!!open}
        onClose={() => setOpen(null)}
        title={open?.req.title}
        description={open ? `${open.req.contexts.length} ${t("idCards.cardsWord")}` : undefined}
        className="sm:max-w-5xl"
        footer={
          open && (
            <>
              <Button variant="outline" disabled={!!busy} onClick={() => void run(open.row, "docx", open.req)}>
                {icon(open.row, "docx")} Word
              </Button>
              <Button variant="outline" disabled={!!busy} onClick={() => void run(open.row, "pdf", open.req)}>
                {icon(open.row, "pdf")} PDF
              </Button>
              <Button
                disabled={!!busy}
                onClick={() => {
                  if (!printCards(open.req)) return;
                  void apiMarkBatchPrinted(open.row.batchId).catch(() => undefined);
                }}
              >
                <Printer className="me-2 h-4 w-4" /> {t("idCards.printDirectly")}
              </Button>
            </>
          )
        }
      >
        {open && (
          <>
            <style dangerouslySetInnerHTML={{ __html: CARD_CSS }} />
            {sheets.length > 1 && (
              <div className="mb-3 flex items-center justify-center gap-3 text-sm">
                <Button
                  variant="outline"
                  aria-label={t("idCards.previousPage")}
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
                </Button>
                {page + 1} / {sheets.length}
                <Button
                  variant="outline"
                  aria-label={t("idCards.nextPage")}
                  disabled={page >= sheets.length - 1}
                  onClick={() => setPage((p) => p + 1)}
                >
                  <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                </Button>
              </div>
            )}
            <div dir="ltr" className="flex flex-wrap justify-center gap-4 overflow-x-auto">
              {(sheets[page] ?? []).map((c) => (
                <div
                  key={c.studentId}
                  dangerouslySetInnerHTML={{ __html: renderCard(c, open.req.design, { cutLines: false }) }}
                />
              ))}
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}
