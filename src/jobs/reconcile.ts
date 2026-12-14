import { alpaca } from "@/lib/alpaca";
import { q, audit } from "@/lib/db";
import { nyDate, exitDeadline, addDays } from "@/lib/time";
import { activeRules } from "@/lib/rules";

let calCache: string[] | null = null;
export async function tradingDays(): Promise<string[]> {
  if (calCache) return calCache;
  const today = nyDate();
  calCache = (await alpaca.calendar(addDays(today, -20), addDays(today, 30))).map((d) => d.date);
  return calCache;
}

/**
 * C06/C09: Alpaca is execution truth. Sync orders, fills, positions, snapshots; advance lifecycles.
 * Counts completed round trips only from confirmed fills.
 */
export async function reconcile() {
  const [acct, positions] = await Promise.all([alpaca.account(), alpaca.positions()]);
  if (acct.trading_blocked || acct.account_blocked) throw new Error("Alpaca account blocked");
  await q("INSERT INTO portfolio_snapshots(equity,cash,buying_power,long_market_value) VALUES($1,$2,$3,$4)",
    [acct.equity, acct.cash, acct.buying_power, acct.long_market_value]);

  // positions table mirrors Alpaca
  await q("DELETE FROM positions WHERE NOT (symbol = ANY($1))", [positions.map((p) => p.symbol)]);
  for (const p of positions)
    await q(`INSERT INTO positions(symbol,qty,avg_entry_price,market_value,unrealized_pl,synced_at) VALUES($1,$2,$3,$4,$5,now())
             ON CONFLICT(symbol) DO UPDATE SET qty=$2,avg_entry_price=$3,market_value=$4,unrealized_pl=$5,synced_at=now()`,
      [p.symbol, p.qty, p.avg_entry_price, p.market_value, p.unrealized_pl]);

  // refresh non-terminal orders from Alpaca
  const open = await q<{ client_order_id: string; lifecycle_id: number; side: string }>(
    "SELECT client_order_id, lifecycle_id, side FROM orders WHERE status NOT IN ('filled','canceled','expired','rejected')");
  const days = await tradingDays();
  const { rules } = await activeRules();
  let unresolved = 0;
  for (const o of open) {
    const a = await alpaca.orderByClientId(o.client_order_id);
    if (!a) { // submission never reached Alpaca
      await q("UPDATE orders SET status='rejected', reason=coalesce(reason,'')||' not found at broker', updated_at=now() WHERE client_order_id=$1", [o.client_order_id]);
      if (o.side === "buy") await q("UPDATE trade_lifecycles SET status='cancelled' WHERE id=$1 AND status='pending_entry'", [o.lifecycle_id]);
      continue;
    }
    await q(`UPDATE orders SET alpaca_order_id=$2,status=$3,filled_qty=$4,filled_avg_price=$5,updated_at=now() WHERE client_order_id=$1`,
      [o.client_order_id, a.id, a.status, a.filled_qty, a.filled_avg_price]);
    const filledQty = Number(a.filled_qty), px = Number(a.filled_avg_price);
    const terminal = ["filled", "canceled", "expired", "rejected"].includes(a.status);
    if (!terminal) { unresolved++; continue; }
    if (o.side === "buy") {
      if (filledQty > 0) {
        const entryDate = nyDate(new Date(a.filled_at ?? a.submitted_at));
        await q(`UPDATE trade_lifecycles SET status='open', entry_qty=$2, entry_price=$3, entry_at=$4, exit_deadline=$5 WHERE id=$1 AND status='pending_entry'`,
          [o.lifecycle_id, filledQty, px, a.filled_at ?? a.submitted_at, exitDeadline(entryDate, days, rules.max_holding_trading_days)]);
      } else await q("UPDATE trade_lifecycles SET status='cancelled' WHERE id=$1 AND status='pending_entry'", [o.lifecycle_id]);
    } else {
      const lc = (await q<{ entry_qty: string; entry_price: string; exit_qty: string | null }>("SELECT entry_qty, entry_price, exit_qty FROM trade_lifecycles WHERE id=$1", [o.lifecycle_id]))[0];
      if (!lc) continue;
      if (filledQty > 0) {
        const held = positions.find((p) => p.symbol === a.symbol);
        const closed = !held || Number(held.qty) <= 0;
        await q(`UPDATE trade_lifecycles SET status=$2, exit_qty=coalesce(exit_qty,0)+$3, exit_price=$4, exit_at=$5,
                 realized_pl=coalesce(realized_pl,0)+($4-entry_price)*$3 WHERE id=$1`,
          [o.lifecycle_id, closed ? "closed" : "open", filledQty, px, a.filled_at]);
      } else await q("UPDATE trade_lifecycles SET status='open' WHERE id=$1 AND status='exiting'", [o.lifecycle_id]);
    }
  }

  // fills ledger (idempotent on activity id)
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  for (const f of await alpaca.fills(since))
    await q(`INSERT INTO fills(alpaca_activity_id,alpaca_order_id,symbol,side,qty,price,filled_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [f.id, f.order_id, f.symbol, f.side, f.qty, f.price, f.transaction_time]);

  // drift: a broker position with no open lifecycle, or vice versa
  const lcOpen = await q<{ symbol: string }>("SELECT symbol FROM trade_lifecycles WHERE status IN ('open','exiting')");
  const drift = {
    untracked: positions.filter((p) => !lcOpen.some((l) => l.symbol === p.symbol)).map((p) => p.symbol),
    missing: lcOpen.filter((l) => !positions.some((p) => p.symbol === l.symbol)).map((l) => l.symbol),
  };
  if (drift.untracked.length || drift.missing.length) await audit("reconcile", "drift", drift);
  return { equity: Number(acct.equity), cash: Number(acct.cash), buyingPower: Number(acct.buying_power), positions, unresolved, drift };
}
