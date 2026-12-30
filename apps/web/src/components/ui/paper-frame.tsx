"use client";

import { forwardRef, useEffect, useRef, useState, type IframeHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** An A4 sheet at 96 dots to the inch. */
const PAPER_WIDTH = 794;

/**
 * A printed sheet shown on screen. The sheet is laid out at the width of the
 * paper and shrunk to the space there is, so a phone shows the page that will
 * print, whole, instead of the same page folded into a third of its width.
 */
export const PaperFrame = forwardRef<HTMLIFrameElement, IframeHTMLAttributes<HTMLIFrameElement>>(
  ({ className, title, ...props }, ref) => {
    const box = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState<{ w: number; h: number } | null>(null);

    useEffect(() => {
      const el = box.current;
      if (!el) return;
      const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
      read();
      const watch = new ResizeObserver(read);
      watch.observe(el);
      return () => watch.disconnect();
    }, []);

    // Only a phone needs it; anywhere wider the sheet already has its room.
    const scale = size && size.w > 0 && size.w < 640 ? size.w / PAPER_WIDTH : 1;

    return (
      <div ref={box} className={cn("overflow-hidden", className)} dir="ltr">
        <iframe
          ref={ref}
          title={title}
          {...props}
          className="block border-0 bg-white"
          style={
            scale < 1 && size
              ? {
                  width: PAPER_WIDTH,
                  height: size.h / scale,
                  maxWidth: "none",
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }
              : { width: "100%", height: "100%" }
          }
        />
      </div>
    );
  },
);
PaperFrame.displayName = "PaperFrame";
