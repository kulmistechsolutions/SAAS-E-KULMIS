"use client";

import { useRef } from "react";
import { FileDown, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PaperFrame } from "@/components/ui/paper-frame";
import { Dialog } from "@/components/ui/dialog";
import { PdfPages } from "@/components/ui/pdf-pages";

/**
 * A document shown as it will print, before it is printed or saved: a built
 * PDF (`src`, a blob URL) or a full HTML page (`html`).
 */
export function DocumentPreviewDialog({
  open,
  title,
  description,
  src,
  blob,
  html,
  onClose,
  onDownload,
  downloadLabel = "Download PDF",
}: {
  open: boolean;
  title: string;
  description?: string;
  src?: string | null;
  /** A built PDF, drawn page by page so it shows on phones too. */
  blob?: Blob | null;
  html?: string | null;
  onClose: () => void;
  onDownload?: () => void;
  downloadLabel?: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);

  function print() {
    if (blob) {
      // The browser's own PDF viewer prints it best; a phone opens it to share or print.
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }
    const w = frame.current?.contentWindow;
    try {
      w?.focus();
      w?.print();
    } catch {
      if (src) window.open(src, "_blank");
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      className="max-w-5xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button variant="outline" onClick={print}>
            <Printer className="me-2 h-4 w-4" />
            Print
          </Button>
          {onDownload && (
            <Button onClick={onDownload}>
              <FileDown className="me-2 h-4 w-4" />
              {downloadLabel}
            </Button>
          )}
        </>
      }
    >
      {open && blob ? (
        <PdfPages blob={blob} className="h-[72vh]" />
      ) : open && (
        <PaperFrame
          ref={frame}
          title={title}
          {...(html ? { srcDoc: html } : { src: src ?? undefined })}
          className="h-[72vh] w-full rounded-xl border bg-white"
        />
      )}
    </Dialog>
  );
}
