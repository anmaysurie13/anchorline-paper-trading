"use client";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from "recharts";

export default function EquityChart({ data }: { data: { t: string; equity: number }[] }) {
  if (!data.length) return <p className="text-sm text-slate-500 italic">No portfolio snapshots recorded yet.</p>;
  const fmt = (t: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit" }).format(new Date(t));
  return (
    <div className="h-64" role="img" aria-label="Portfolio equity over time versus $100,000 start">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ left: 8, right: 8, top: 8 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="t" tickFormatter={fmt} tick={{ fontSize: 11, fill: "#64748b" }} />
          <YAxis domain={["auto", "auto"]} tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`} tick={{ fontSize: 11, fill: "#64748b" }} width={56} />
          <Tooltip labelFormatter={(t) => fmt(String(t)) + " IST"} formatter={(v) => [`$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}`, "Equity"]} />
          <ReferenceLine y={100000} stroke="#94a3b8" strokeDasharray="4 4" />
          <Line type="monotone" dataKey="equity" stroke="#059669" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
