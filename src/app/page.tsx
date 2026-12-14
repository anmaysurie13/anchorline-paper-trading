import { Shell, Card, Stat, Empty, ErrorBox, Table, usd, pct } from "@/components/ui";
import EquityChart from "@/components/EquityChart";
import { overview, karthik, START_CAPITAL, TARGET_TRADES } from "@/lib/data";
import { ist } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function AnandPage() {
  const [{ data, error }, { data: k }] = await Promise.all([overview(), karthik()]);
  const eq = data?.snap ? Number(data.snap.equity) : null;
  const ret = eq != null ? ((eq - START_CAPITAL) / START_CAPITAL) * 100 : null;
  const cash = data?.snap ? Number(data.snap.cash) : null;
  const largest = data?.positions.length && eq ? Math.max(...data.positions.map((p) => Number(p.market_value))) / eq * 100 : 0;
  return (
    <Shell active="/">
      <div><h1 className="text-2xl font-bold tracking-tight text-ink">Portfolio summary</h1>
        <p className="text-sm text-muted">For Mr Anand · last sync {ist(data?.snap?.taken_at)}</p></div>
      {error && <ErrorBox error={error} />}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Portfolio value" value={usd(eq)} sub="Start $100,000" />
        <Stat label="Return" value={pct(ret)} delta={ret} />
        <Stat label="Cash" value={usd(cash)} sub={eq && cash != null ? `${((cash / eq) * 100).toFixed(1)}% of equity` : undefined} />
        <Stat label="Completed trades" value={`${data?.completed ?? 0} / ${TARGET_TRADES}`} sub={`Win rate ${data?.completed ? ((data.wins / data.completed) * 100).toFixed(0) + "%" : "—"}`} />
      </div>
      <Card title="Autonomous system status">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {["trading", "monitor", "email", "report", "health"].map((j) => { const r = k?.jobs.find((x) => x.job === j); return (
            <div key={j} className="rounded-md border border-line bg-panel2 px-3 py-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"><span className={`h-2 w-2 rounded-full ${!r ? "bg-muted" : r.status === "ok" ? "bg-up" : r.status === "running" ? "bg-accent" : "bg-down"}`} />{j}</div>
              <div className="mt-0.5 text-[11px] text-muted">{r ? `${r.status} · ${ist(r.started_at)}` : "awaiting first run"}</div>
            </div>); })}
        </div>
      </Card>
      <Card title="Performance (paper equity, hourly)"><EquityChart data={data?.series ?? []} /></Card>
      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Risk summary">
          <ul className="text-sm space-y-1.5">
            <li>Largest single position: <b>{largest.toFixed(1)}%</b> of equity (limit 10%)</li>
            <li>Open positions: <b>{data?.open ?? 0}</b> · each must exit within 3 trading days</li>
            <li>Cash positive: <b>{cash == null ? "unknown" : cash > 0 ? "yes" : "NO"}</b> · long-only, no margin</li>
            <li>Realised P&amp;L: <b>{usd(data?.realized ?? 0)}</b></li>
          </ul>
        </Card>
        <Card title="Current holdings">
          {data?.positions.length ? <Table head={["Symbol", "Value", "Unrealised"]} rows={data.positions.map((p) => [p.symbol, usd(Number(p.market_value)), usd(Number(p.unrealized_pl))])} />
            : <Empty>No open positions.</Empty>}
        </Card>
      </div>
    </Shell>
  );
}
