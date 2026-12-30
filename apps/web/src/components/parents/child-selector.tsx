"use client";

import { cn } from "@/lib/utils";
import type { Student } from "@/lib/students/types";

interface Props {
  students: Student[];
  selectedId: string;
  onChange: (id: string) => void;
  className?: string;
}

/** Child selector for families with multiple students. */
export function ChildSelector({ students, selectedId, onChange, className }: Props) {
  if (students.length <= 1) return null;
  return (
    <div className={cn(
        // One line that slides on a phone; a family of six would otherwise
        // fill the screen above every page.
        "scrollbar-slim flex gap-2 max-sm:-mx-1 max-sm:overflow-x-auto max-sm:px-1 max-sm:pb-1 sm:flex-wrap",
        className,
      )}>
      {students.map((c) => (
        <button
          key={c.id}
          onClick={() => onChange(c.id)}
          className={cn(
            "rounded-lg border px-3 py-2 text-start text-sm transition-colors max-sm:shrink-0 max-sm:whitespace-nowrap",
            selectedId === c.id
              ? "border-primary bg-primary/10 text-primary"
              : "hover:bg-secondary",
          )}
        >
          <span className="font-medium">{c.fullName}</span>
          <span className="ms-2 text-xs text-muted-foreground">
            {c.className}{c.section ? ` - ${c.section}` : ""}
          </span>
        </button>
      ))}
    </div>
  );
}
