"use client";

import dynamic from "next/dynamic";
import { ChartSpace } from "@/components/ui/chart-space";

/**
 * The dashboard's charts, fetched after the page itself. The figures a head
 * teacher opened the page for are on screen while the drawing library loads.
 */
export const AttendanceDonut = dynamic(
  () => import("./charts-impl").then((m) => m.AttendanceDonut),
  { ssr: false, loading: () => <ChartSpace height={220} /> },
);
export const FeeAreaChart = dynamic(
  () => import("./charts-impl").then((m) => m.FeeAreaChart),
  { ssr: false, loading: () => <ChartSpace height={220} /> },
);
export const IncomeExpenseBars = dynamic(
  () => import("./charts-impl").then((m) => m.IncomeExpenseBars),
  { ssr: false, loading: () => <ChartSpace height={220} /> },
);
export const AdmissionAreaChart = dynamic(
  () => import("./charts-impl").then((m) => m.AdmissionAreaChart),
  { ssr: false, loading: () => <ChartSpace height={240} /> },
);
