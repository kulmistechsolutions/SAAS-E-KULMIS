"use client";

import { useEffect, useRef } from "react";
import { useAcademicsState } from "./store";

/** The division being worked in, or null for the whole school. */
export function useActiveDivision(): string | null {
  return useAcademicsState().activeDivisionId;
}

/**
 * Run when another division is entered — from any page's filter or the top bar.
 * A page uses it to let go of a class picked in the division just left, which
 * would otherwise go on filtering while missing from its own dropdown.
 */
export function useOnDivisionChange(onChange: () => void): void {
  const id = useActiveDivision();
  const last = useRef(id);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (last.current === id) return;
    last.current = id;
    latest.current();
  }, [id]);
}
