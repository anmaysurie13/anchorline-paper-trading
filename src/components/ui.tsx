import Link from "next/link";
import type { ReactNode } from "react";
import MarketClock from "./MarketClock";
import { tickerItems, START_CAPITAL } from "@/lib/data";

export const usd = (n: number | null | undefined) =>
  n == null || isNaN(n) ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
export const pct = (n: number | null | undefined) => (n == null || isNaN(n) ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`);
export const tone = (n: number | null | undefined) => (n == null || isNaN(n) || n === 0 ? "text-ink" : n > 0 ? "text-up" : "text-down");
export const arrow = (n: number | null | undefined) => (n == null || isNaN(n) || n === 0 ? "■" : n > 0 ? "▲" : "▼");

async function Tape() {
  const { data } = await tickerItems();
  const eqChg = data.equity != null ? ((data.equity - START_CAPITAL) / START_CAPITAL) * 100 : null;
  const items: ReactNode[] = [
    <span key="eq" className="mx-5 whitespace-nowrap"><span className="font-semibold text-accent">ANCHORLINE PAPER</span> <span className="num">{usd(data.equity)}</span> <span className={`num ${tone(eqChg)}`}>{arrow(eqChg)} {pct(eqChg)}</span></span>,
    ...data.positions.map((p) => <span key={"p" + p.symbol} className="mx-5 whitespace-nowrap"><span className="font-semibold">{p.symbol}</span> <span className={`num ${tone(p.pct)}`}>{arrow(p.pct)} {pct(p.pct)}</span> <span className="text-muted text-[10px]">HELD</span></span>),
    ...data.decisions.map((d, i) => <span key={"d" + i} className="mx-5 whitespace-nowrap"><span className="font-semibold">{d.ticker}</span> <span className={d.approved ? "text-up" : "text-muted"}>{d.approved ? "● GATE PASSED" : "○ gate rejected"}</span></span>),
  ];
  if (items.length === 1) items.push(<span key="q" className="mx-5 text-muted whitespace-nowrap">No signals yet · quiet market is allowed · no forced trades</span>);
  return (
    <div className="tape overflow-hidden border-y border-line bg-black/40 py-1.5 text-xs" aria-label="Ticker of portfolio and risk-gate decisions">
      <div className="tape-track">{items}{items}</div>
    </div>
  );
}

async function ModeBadge() {
  const { data } = await tickerItems();
  const cls = data.mode === "ACTIVE" ? "border-up/40 bg-up/10 text-up" : data.mode === "PAUSED" ? "border-accent/40 bg-accent/10 text-accent" : "border-down/40 bg-down/10 text-down";
  return <a href="/api/health" title="Live system health (JSON, no secrets)" className={`rounded border px-2 py-0.5 text-[11px] font-semibold tracking-wider ${cls}`}>AGENT {data.mode}</a>;
}

export async function Shell({ active, children }: { active: string; children: ReactNode }) {
  const tabs = [["/", "Summary", "Mr Anand"], ["/karthik", "Investment Desk", "Karthik"], ["/family", "Family Portfolio", "Representative"], ["/demo", "Demo", "Simulation"]];
  return (
    <div className="min-h-screen bg-bg text-ink">
      <header className="border-b border-line bg-gradient-to-b from-[#0b1d38] to-bg">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-md bg-accent font-black text-[#07111f]" aria-hidden>AC</div>
            <div>
              <div className="text-lg font-bold tracking-wide">ANCHORLINE CAPITAL <span className="text-muted font-normal">· NEWS-DRIVEN PILOT</span></div>
              <div className="text-[11px] tracking-wider text-muted">US EQUITIES · 14–18 DEC 2026 · <span className="font-semibold text-accent">PAPER TRADING ONLY</span></div>
            </div>
          </div>
          <div className="flex items-center gap-3"><ModeBadge /><MarketClock /></div>
        </div>
        <Tape />
        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4" aria-label="Dashboard views">
          {tabs.map(([href, label, who]) => (
            <Link key={href} href={href} aria-current={active === href ? "page" : undefined}
              className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm transition-colors ${active === href ? "border-accent font-semibold text-ink" : "border-transparent text-muted hover:text-ink"}`}>
              {label} <span className="text-[11px] text-muted">· {who}</span>
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6">{children}</main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 text-[11px] text-muted">Read-only public view · Alpaca paper account is execution truth, Neon stores decisions and audit trail · Times in IST unless marked · Learning exercise, not investment advice.</footer>
    </div>
  );
}

export function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return <div><h1 className="text-2xl font-bold tracking-tight">{title}</h1>{sub && <p className="text-sm text-muted">{sub}</p>}</div>;
}

export function Card({ title, children, className = "", right }: { title?: string; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={`rounded-lg border border-line bg-panel ${className}`}>
      {title && <div className="flex items-center justify-between border-b border-line px-4 py-2.5"><h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">{title}</h2>{right}</div>}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, delta }: { label: string; value: string; sub?: string; delta?: number | null }) {
  return (
    <div className="rounded-lg border border-line bg-panel p-4">
      <div className="text-[11px] uppercase tracking-[0.12em] text-muted">{label}</div>
      <div className={`num mt-1 text-2xl font-semibold ${delta === undefined ? "text-ink" : tone(delta)}`}>{delta !== undefined && <span className="mr-1 text-base">{arrow(delta)}</span>}{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm italic text-muted">{children}</p>;
}
export function ErrorBox({ error }: { error: string }) {
  return <div role="alert" className="rounded-lg border border-down/40 bg-down/10 p-3 text-sm text-down">Data temporarily unavailable: {error.slice(0, 160)}</div>;
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-muted">{head.map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-line/60 align-top last:border-0 odd:bg-white/[0.015] hover:bg-white/[0.04]">{r.map((c, j) => <td key={j} className="py-2 pr-3">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Pill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${ok ? "bg-up/15 text-up" : "bg-down/15 text-down"}`}>{children}</span>;
}
