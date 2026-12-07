"use client";

import { quizImageUrl } from "@/lib/quiz/image";
import { cn } from "@/lib/utils";

/** A question's picture, sized to the paper and never wider than the screen. */
export function QuizImage({
  imageKey,
  className,
}: {
  imageKey?: string | null;
  className?: string;
}) {
  const src = quizImageUrl(imageKey);
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      draggable={false}
      className={cn("mt-3 block max-h-[420px] max-w-full rounded-lg border bg-white object-contain", className)}
    />
  );
}
