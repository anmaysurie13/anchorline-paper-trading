"use client";
import { ComposedChart as LineChart, Line, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from "recharts";

export default function EquityChart({ data }: { data: { t: string; equity: number }[] }) {
  if (!data.length) return <p className="text-sm text-muted italic">No portfolio snapshots recorded yet.</p>;
  const fmt = (t: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit" }).format(new Date(t));
  return (
    <div className="h-72" role="img" aria-label="Portfolio equity over time versus $100,000 start">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ left: 8, right: 8, top: 8 }}>
          <defs><linearGradient id="eqfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#00c076" stopOpacity={0.35} /><stop offset="100%" stopColor="#00c076" stopOpacity={0} /></linearGradient></defs>
          <CartesianGrid stroke="#1c3357" vertical={false} />
          <XAxis dataKey="t" tickFormatter={fmt} tick={{ fontSize: 11, fill: "#8aa0bf" }} />
          <YAxis domain={["auto", "auto"]} tickFormatter={(v) => "$" + Math.round(v).toLocaleString("en-US")} tick={{ fontSize: 11, fill: "#8aa0bf" }} width={76} />
          <Tooltip contentStyle={{ background: "#0c1a2e", border: "1px solid #1c3357", color: "#dbe5f3" }} labelFormatter={(t) => fmt(String(t)) + " IST"} formatter={(v) => [`$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}`, "Equity"]} />
          <ReferenceLine y={100000} stroke="#f5b301" strokeDasharray="4 4" />
          <Area type="monotone" dataKey="equity" stroke="none" fill="url(#eqfill)" />
          <Line type="monotone" dataKey="equity" stroke="#00c076" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
