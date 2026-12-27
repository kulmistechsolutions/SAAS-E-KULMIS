"use client";

import type { ReactNode } from "react";
import { en } from "../dictionaries/en";
import { registerDictionary } from "../registry";

registerDictionary("en", en);

/** Renders its children once the English dictionary is here. */
export default function Gate({ children }: { children: ReactNode }) {
  return children;
}
