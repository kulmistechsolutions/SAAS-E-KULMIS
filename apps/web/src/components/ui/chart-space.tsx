"use client";

/**
 * Holds a chart's place while the drawing library arrives, so nothing on the
 * page jumps when it does. The library is the heaviest thing on any screen
 * that has a chart, and the figures around it should not wait for it.
 */
export function ChartSpace({ height }: { height: number | string }) {
  return (
    <div
      aria-hidden
      style={{ height }}
      className="w-full animate-pulse rounded-xl bg-secondary/50"
    />
  );
}
