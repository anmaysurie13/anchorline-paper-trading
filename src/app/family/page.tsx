import { Shell, Card, Stat, Empty, ErrorBox, Table, usd, pct } from "@/components/ui";
import { overview, family, START_CAPITAL } from "@/lib/data";
import { ist } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function FamilyPage() {
  const [{ data: o, error: e1 }, { data: f, error: e2 }] = await Promise.all([overview(), family()]);
  const eq = o?.snap ? Number(o.snap.equity) : null;
  const share = f?.alloc ? Number(f.alloc.share_pct) / 100 : null;
  const ret = eq != null ? ((eq - START_CAPITAL) / START_CAPITAL) * 100 : null;
  return (
    <Shell active="/family">
      <div><h1 className="text-2xl font-semibold text-[#0b1f3a]">{f?.alloc?.display_name ?? "Representative family"}</h1>
        <p className="text-sm text-slate-500">Your family&apos;s share of the pilot portfolio. Other families&apos; details are not shown.</p></div>
      {(e1 || e2) && <ErrorBox error={(e1 || e2)!} />}
      {!f?.alloc ? <Card><Empty>No family allocation has been configured.</Empty></Card> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Your share" value={`${(share! * 100).toFixed(2)}%`} sub={f.alloc.basis} />
            <Stat label="Starting value" value={usd(START_CAPITAL * share!)} />
            <Stat label="Current value" value={usd(eq != null ? eq * share! : null)} />
            <Stat label="Return" value={pct(ret)} tone={ret == null ? undefined : ret >= 0 ? "up" : "down"} />
          </div>
          <p className="text-xs text-slate-500">The share is <b>{f.alloc.basis}</b>; the case does not state each family&apos;s actual allocation.</p>
        </>
      )}
      <Card title="Recent activity (simplified)">
        {f?.activity.length ? <Table head={["Stock", "Status", "Bought", "Sold", "Result (your share)", "Why"]} rows={f.activity.map((a) => [
          a.symbol, a.status, ist(a.entry_at), ist(a.exit_at),
          a.realized_pl != null && share ? usd(Number(a.realized_pl) * share) : "—", <span key="h" className="text-slate-600">{a.headline}</span>])} />
          : <Empty>No trades yet. A quiet period means no news met the committee&apos;s quality bar.</Empty>}
      </Card>
    </Shell>
  );
}
