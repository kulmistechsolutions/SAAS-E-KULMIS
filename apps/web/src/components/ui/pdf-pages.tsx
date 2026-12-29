"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useT } from "@/lib/i18n/provider";

/**
 * A PDF drawn page by page onto canvases with pdf.js.
 *
 * An <iframe> of a PDF only shows something where the browser carries its own
 * PDF viewer; phones and embedded browsers show a blank box. Drawing the pages
 * ourselves looks the same everywhere.
 */
export function PdfPages({ blob, className }: { blob: Blob | null; className?: string }) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    const el = host.current;
    if (!blob || !el) return;
    let cancelled = false;
    // Pages already on show stay until the new ones are drawn.
    setState(el.childElementCount ? "ready" : "loading");
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const doc = await pdfjs.getDocument({
          data: await blob.arrayBuffer(),
          standardFontDataUrl: "/pdfjs/standard_fonts/",
          cMapUrl: "/pdfjs/cmaps/",
          cMapPacked: true,
        }).promise;
        const width = Math.max(320, el.clientWidth - 24);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        for (let n = 1; n <= doc.numPages; n++) {
          if (cancelled) return;
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / base.width) * dpr });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
          canvas.style.maxWidth = "100%";
          canvas.className = "mx-auto mb-3 block bg-white shadow-md";
          await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
          if (cancelled) return;
          if (n === 1) el.replaceChildren(canvas);
          else el.appendChild(canvas);
          if (n === 1) setState("ready");
        }
        if (!cancelled) setState("ready");
      } catch {
        if (cancelled) return;
        el.replaceChildren();
        setState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [blob]);

  return (
    <div className={`relative overflow-y-auto rounded-xl border bg-muted p-3 ${className ?? ""}`}>
      {state === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="me-2 h-4 w-4 animate-spin" /> {t("examinationsSheets.previewLoading")}
        </div>
      )}
      {state === "error" && (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {t("examinationsSheets.previewFailed")}
        </p>
      )}
      <div ref={host} />
    </div>
  );
}
