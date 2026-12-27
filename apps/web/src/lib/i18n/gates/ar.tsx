"use client";

import type { ReactNode } from "react";
import { ar } from "../dictionaries/ar";
import { registerDictionary } from "../registry";

registerDictionary("ar", ar);

/** Renders its children once the Arabic dictionary is here. */
export default function Gate({ children }: { children: ReactNode }) {
  return children;
}
