import { Shell, Card, Stat, Empty, ErrorBox, Table, usd, pct } from "@/components/ui";
import EquityChart from "@/components/EquityChart";
import { overview, karthik, START_CAPITAL, TARGET_TRADES } from "@/lib/data";
import { ist } from "@/lib/time";

export const dynamic = "force-dynamic";
const CHECK_NAMES: Record<string, string> = { C01: "News validity", C02: "Signal quality", C03: "Eligibility & duplicates", C04: "Max 10% exposure", C05: "Positive cash", C06: "3-day exit", C07: "Source learning", C08: "Email rules", C09: "Operational integrity" };
type Chk = Record<string, { pass: boolean; reason: string }>;

function Checks({ checks }: { checks: unknown }) {
  const c = (typeof checks === "string" ? JSON.parse(checks) : checks) as Chk | null;
  if (!c) return <span className="text-slate-400">—</span>;
  return <div className="flex flex-wrap gap-1">{Object.entries(c).map(([k, v]) => (
    <span key={k} title={`${CHECK_NAMES[k]}: ${v.reason}`} className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${v.pass ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{k} {v.pass ? "✓" : "✗"}</span>))}</div>;
}
const Link = ({ href, children }: { href?: string; children: React.ReactNode }) => href ? <a href={href} target="_blank" rel="noreferrer" className="text-emerald-700 underline underline-offset-2">{children}</a> : <>{children}</>;

export default async function KarthikPage() {
  const [{ data: o, error: e1 }, { data: k, error: e2 }] = await Promise.all([overview(), karthik()]);
  const eq = o?.snap ? Number(o.snap.equity) : null;
  const ret = eq != null ? ((eq - START_CAPITAL) / START_CAPITAL) * 100 : null;
  const activeRules = k?.rules.find((r) => r.is_active);
  const totalCost = (k?.usage ?? []).reduce((a, u) => a + Number(u.cost_usd), 0);
  return (
    <Shell active="/karthik">
      <div><h1 className="text-2xl font-semibold text-[#0b1f3a]">Investment head view</h1>
        <p className="text-sm text-slate-500">Every trade, its reason and news, all nine checks, rules, email, cost and system health.</p></div>
      {(e1 || e2) && <ErrorBox error={(e1 || e2)!} />}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label="Equity" value={usd(eq)} />
        <Stat label="Return" value={pct(ret)} tone={ret == null ? undefined : ret >= 0 ? "up" : "down"} />
        <Stat label="Cash" value={usd(o?.snap ? Number(o.snap.cash) : null)} />
        <Stat label="Completed / target" value={`${o?.completed ?? 0} / ${TARGET_TRADES}`} sub={`${o?.open ?? 0} open`} />
        <Stat label="Operating cost to date" value={usd(totalCost)} sub="free tiers" />
      </div>
      <div className="h-2 rounded bg-slate-200" role="progressbar" aria-valuenow={o?.completed ?? 0} aria-valuemax={TARGET_TRADES} aria-label="Completed trades progress">
        <div className="h-2 rounded bg-emerald-500" style={{ width: `${Math.min(100, ((o?.completed ?? 0) / TARGET_TRADES) * 100)}%` }} /></div>

      <Card title="Equity"><EquityChart data={o?.series ?? []} /></Card>

      <Card title="Open positions & exit deadlines">
        {o?.positions.length ? <Table head={["Symbol", "Qty", "Avg entry", "Value", "% equity", "Unrealised", "Exit by (NY)"]} rows={o.positions.map((p) => {
          const lc = k?.trades.find((t) => t.symbol === p.symbol && ["open", "exiting"].includes(t.status));
          return [p.symbol, p.qty, usd(Number(p.avg_entry_price)), usd(Number(p.market_value)), eq ? `${((Number(p.market_value) / eq) * 100).toFixed(1)}%` : "—", usd(Number(p.unrealized_pl)), lc?.exit_deadline ? String(lc.exit_deadline).slice(0, 10) : "untracked"];
        })} /> : <Empty>No open positions.</Empty>}
      </Card>

      <Card title="Trade ledger (executed)">
        {k?.trades.length ? <Table head={["Symbol", "Status", "Entry", "Exit", "P&L", "News", "Rationale", "Checks"]} rows={k.trades.map((t) => [
          <b key="s">{t.symbol}</b>, t.status,
          t.entry_price ? <span key="e">{usd(Number(t.entry_price))}<br /><span className="text-xs text-slate-500">{ist(t.entry_at)}</span></span> : "—",
          t.exit_price ? <span key="x">{usd(Number(t.exit_price))}<br /><span className="text-xs text-slate-500">{ist(t.exit_at)}</span></span> : "—",
          t.realized_pl != null ? usd(Number(t.realized_pl)) : "—",
          <span key="n" className="block max-w-xs"><Link href={t.url}>{t.headline}</Link><br /><span className="text-xs text-slate-500">{t.source} · {ist(t.published_at)}</span></span>,
          <details key="r" className="max-w-sm"><summary className="cursor-pointer text-slate-700">{String(t.rationale ?? "").slice(0, 90)}…</summary><p className="whitespace-pre-wrap text-xs mt-1">{t.rationale}</p></details>,
          <Checks key="c" checks={t.checks} />])} /> : <Empty>No trades executed yet.</Empty>}
      </Card>

      <Card title="Risk-gate decisions (latest 40, including rejected proposals)">
        {k?.decisions.length ? <Table head={["Time", "Ticker", "Result", "News", "C01–C09"]} rows={k.decisions.map((d) => [ist(d.created_at), d.ticker ?? "—",
          <span key="a" className={d.approved ? "text-emerald-700 font-medium" : "text-slate-500"}>{d.approved ? "approved" : "rejected"}</span>,
          <Link key="n" href={d.url}>{String(d.headline ?? "").slice(0, 80)}</Link>, <Checks key="c" checks={d.checks} />])} /> : <Empty>No proposals evaluated yet.</Empty>}
      </Card>

      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Source credibility (C07)">
          {k?.sources.length ? <Table head={["Source", "Score", "W/L"]} rows={k.sources.map((s) => [s.source, Number(s.score).toFixed(3), `${s.wins}/${s.losses}`])} /> : <Empty>All sources start at 0.50; scores move only after closed trades.</Empty>}
          {!!k?.sourceHistory.length && <div className="mt-3"><Table head={["When", "Source", "Old→New", "P&L"]} rows={k.sourceHistory.map((h) => [ist(h.created_at), h.source, `${Number(h.old_score).toFixed(3)}→${Number(h.new_score).toFixed(3)}`, usd(Number(h.realized_pl))])} /></div>}
        </Card>
        <Card title="Rule versions (C08)">
          {activeRules && <pre className="mb-3 overflow-x-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(activeRules.rules, null, 1)}</pre>}
          <Table head={["Ver", "Changed", "Source", "Effective"]} rows={(k?.rules ?? []).map((r) => [`v${r.version}${r.is_active ? " (active)" : ""}`, (r.changed_keys as unknown as string[]).join(", ") || "—", String(r.source).startsWith("email") ? "email" : r.source, ist(r.effective_at)])} />
        </Card>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Inbound email">
          {k?.emails.length ? <Table head={["Received", "From", "Subject", "Status"]} rows={k.emails.map((e) => [ist(e.received_at), String(e.from_addr).replace(/.*</, "").replace(">", ""), e.subject, <span key="s" title={e.detail}>{e.status}</span>])} /> : <Empty>No inbound email processed yet.</Empty>}
        </Card>
        <Card title="Outbound email (reports & acknowledgements)">
          {k?.outbox.length ? <Table head={["Created", "Subject", "Status", "Tries"]} rows={k.outbox.map((m) => [ist(m.created_at), m.subject, <span key="s" title={m.last_error ?? ""}>{m.status}{m.sent_at ? ` ${ist(m.sent_at)}` : ""}</span>, m.attempts])} /> : <Empty>No email sent yet.</Empty>}
          <p className="mt-2 text-xs text-slate-500">&quot;sent&quot; = accepted by Gmail API; inbox receipt is verified separately.</p>
        </Card>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Daily operating cost & API usage">
          {k?.usage.length ? <Table head={["Day (NY)", "Provider", "Calls", "Tokens in/out", "Cost", "Errors"]} rows={k.usage.map((u) => [u.day, u.provider, u.calls, `${u.tokens_in}/${u.tokens_out}`, usd(Number(u.cost_usd)), u.errors])} /> : <Empty>No API usage recorded yet.</Empty>}
        </Card>
        <Card title="Scheduler & API health (C09)">
          {k?.jobs.length ? <Table head={["Job", "Last status", "Last run", "Error"]} rows={k.jobs.map((j) => [j.job, <span key="s" className={j.status === "ok" ? "text-emerald-700" : "text-rose-700"}>{j.status}</span>, ist(j.started_at), <span key="e" className="text-xs">{j.error ?? ""}</span>])} /> : <Empty>No job runs recorded yet.</Empty>}
          {!!k?.jobCounts.length && <p className="mt-2 text-xs text-slate-500">Last 48h: {k.jobCounts.map((c) => `${c.job}/${c.trigger}/${c.status}: ${c.n}`).join(" · ")}</p>}
        </Card>
      </div>
    </Shell>
  );
}
