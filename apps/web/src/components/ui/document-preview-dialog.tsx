"use client";

import { useRef } from "react";
import { FileDown, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

/**
 * A document shown as it will print, before it is printed or saved: a built
 * PDF (`src`, a blob URL) or a full HTML page (`html`).
 */
export function DocumentPreviewDialog({
  open,
  title,
  description,
  src,
  html,
  onClose,
  onDownload,
  downloadLabel = "Download PDF",
}: {
  open: boolean;
  title: string;
  description?: string;
  src?: string | null;
  html?: string | null;
  onClose: () => void;
  onDownload?: () => void;
  downloadLabel?: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);

  function print() {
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
      {open && (
        <iframe
          ref={frame}
          title={title}
          {...(html ? { srcDoc: html } : { src: src ?? undefined })}
          className="h-[72vh] w-full rounded-xl border bg-white"
        />
      )}
    </Dialog>
  );
}
