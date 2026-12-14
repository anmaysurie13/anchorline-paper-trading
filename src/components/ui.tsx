import Link from "next/link";
import type { ReactNode } from "react";

export const usd = (n: number | null | undefined) =>
  n == null || isNaN(n) ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
export const pct = (n: number | null | undefined) => (n == null || isNaN(n) ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`);

export function Shell({ active, children }: { active: string; children: ReactNode }) {
  const tabs = [["/", "Mr Anand · Summary"], ["/karthik", "Karthik · Investment Head"], ["/family", "Family · Representative"]];
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-[#0b1f3a] text-white">
        <div className="mx-auto max-w-7xl px-4 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-lg font-semibold tracking-wide">ANCHORLINE CAPITAL</div>
            <div className="text-xs text-slate-300">News-driven pilot · 14–18 Dec 2026 · <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300 font-medium">PAPER TRADING ONLY</span></div>
          </div>
          <nav className="flex flex-wrap gap-1" aria-label="Dashboard views">
            {tabs.map(([href, label]) => (
              <Link key={href} href={href} aria-current={active === href ? "page" : undefined}
                className={`rounded-md px-3 py-1.5 text-sm ${active === href ? "bg-white text-[#0b1f3a] font-semibold" : "text-slate-200 hover:bg-white/10"}`}>{label}</Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 space-y-6">{children}</main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 text-xs text-slate-500">Read-only evaluator view. Data from Alpaca paper account (execution truth) and Neon audit records. Times in IST. Not investment advice.</footer>
    </div>
  );
}

export function Card({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white p-4 shadow-sm ${className}`}>
      {title && <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone === "up" ? "text-emerald-600" : tone === "down" ? "text-rose-600" : "text-[#0b1f3a]"}`}>{value}</div>
      {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-slate-500 italic">{children}</p>;
}
export function ErrorBox({ error }: { error: string }) {
  return <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">Data temporarily unavailable: {error.slice(0, 160)}</div>;
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b text-left text-xs uppercase text-slate-500">{head.map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b last:border-0 align-top">{r.map((c, j) => <td key={j} className="py-2 pr-3">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
