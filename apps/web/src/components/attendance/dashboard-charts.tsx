"use client";

import {
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/** The attendance dashboard's charts, in their own file so it loads lazily. */

export function AttendanceTrendChart({
  data,
}: {
  data: { date: string; rate: number; marked: number }[];
}) {
  // The server sends 0 for a day with no register, and says so in `marked`.
  const points = data.map((d) => ({ ...d, rate: d.marked ? d.rate : null }));
  return (
    <ResponsiveContainer width="100%" height={210}>
      <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
        <XAxis
          dataKey="date"
          tick={{ fontSize: 10 }}
          tickFormatter={(d: string) => d.slice(5)}
          stroke="currentColor"
          className="text-muted-foreground"
        />
        <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} stroke="currentColor" className="text-muted-foreground" />
        <Tooltip
          formatter={(v: number) => [`${v}%`, "Rate"]}
          contentStyle={{ fontSize: 12, borderRadius: 8 }}
        />
        <Line
          type="monotone"
          dataKey="rate"
          stroke="#10b981"
          strokeWidth={2}
          dot={{ r: 3 }}
          /* A day nobody marked has no rate to plot; the line breaks
             rather than dropping to the floor, which would read as a
             catastrophe instead of a holiday. */
          connectNulls={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function GenderDonut({
  data,
}: {
  data: { name: string; value: number }[];
}) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <PieChart>
        <Pie
          data={data}
          dataKey="value"
          innerRadius={45}
          outerRadius={70}
          paddingAngle={2}
        >
          {data.map((d) => (
            <Cell key={d.name} fill={d.name === "Male" ? "#3b82f6" : "#ec4899"} />
          ))}
        </Pie>
        <Tooltip
          formatter={(v: number, n: string) => [`${v} marked`, n]}
          contentStyle={{ fontSize: 12, borderRadius: 8 }}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function CompletionDonut({
  data,
}: {
  data: { name: string; value: number; fill: string }[];
}) {
  return (
    <ResponsiveContainer width={150} height={150}>
      <PieChart>
        <Pie
          data={data}
          dataKey="value"
          innerRadius={48}
          outerRadius={70}
          paddingAngle={2}
        >
          {data.map((d) => (
            <Cell key={d.name} fill={d.fill} />
          ))}
        </Pie>
        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
      </PieChart>
    </ResponsiveContainer>
  );
}
