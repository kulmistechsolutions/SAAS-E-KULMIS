"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { money } from "@/lib/expenses/format";

/** The expenses dashboard's charts, in their own file so it loads lazily. */

const CHART_MARGIN = { top: 8, right: 8, left: 0, bottom: 0 };

/** The tooltip sits on the themed card, so it takes the card's colours. */
const TOOLTIP_STYLE = {
  borderRadius: 12,
  border: "1px solid hsl(var(--border))",
  background: "hsl(var(--card))",
  color: "hsl(var(--card-foreground))",
  fontSize: 12,
} as const;

export function SpendingChart({
  data,
}: {
  data: { label: string; amount: number; count: number }[];
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      {data.length < 3 ? (
        // One or two months is not a curve. Drawn as an area it is a
        // lone dot in an empty field, which reads as a broken chart.
        <BarChart data={data} margin={CHART_MARGIN} barSize={54}>
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={56}
            tickFormatter={(v: number) => money(v)}
          />
          <Tooltip
            cursor={{ fill: "hsl(var(--secondary))", opacity: 0.5 }}
            formatter={(v: number) => money(v)}
            contentStyle={TOOLTIP_STYLE}
          />
          <Bar dataKey="amount" fill="#f43f5e" radius={[6, 6, 0, 0]} />
        </BarChart>
      ) : (
        <AreaChart data={data} margin={CHART_MARGIN}>
          <defs>
            <linearGradient id="expenseFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f43f5e" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={56}
            tickFormatter={(v: number) => money(v)}
          />
          <Tooltip
            formatter={(v: number) => money(v)}
            contentStyle={TOOLTIP_STYLE}
          />
          <Area
            type="monotone"
            dataKey="amount"
            stroke="#f43f5e"
            strokeWidth={2}
            fill="url(#expenseFill)"
          />
        </AreaChart>
      )}
    </ResponsiveContainer>
  );
}

export function CategoryDonut({
  data,
  colors,
}: {
  data: { category: string; amount: number }[];
  colors: string[];
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={data}
          dataKey="amount"
          nameKey="category"
          innerRadius={58}
          outerRadius={84}
          paddingAngle={2}
          stroke="none"
        >
          {data.map((b, i) => (
            <Cell key={b.category} fill={colors[i % colors.length]!} />
          ))}
        </Pie>
        <Tooltip
          formatter={(v: number) => money(v)}
          contentStyle={TOOLTIP_STYLE}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}
