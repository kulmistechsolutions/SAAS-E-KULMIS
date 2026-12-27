"use client";

import type { ReactNode } from "react";
import { so } from "../dictionaries/so";
import { registerDictionary } from "../registry";

registerDictionary("so", so);

/** Renders its children once the Somali dictionary is here. */
export default function Gate({ children }: { children: ReactNode }) {
  return children;
}
