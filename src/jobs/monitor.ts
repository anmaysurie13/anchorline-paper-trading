import { alpaca } from "@/lib/alpaca";
import { q, audit } from "@/lib/db";
import { activeRules } from "@/lib/rules";
import { c06ExitDue } from "@/lib/checks";
import { nyDate, tradingDaysHeld } from "@/lib/time";
import { reconcile, tradingDays } from "./reconcile";

/**
 * C. Position monitor. Independent of Gemini, news and Gmail.
 * Uses the hard ceiling of 3 trading days if rules are unavailable.
 */
export async function monitorJob() {
  const rec = await reconcile();
  let maxDays = 3, pilotEnd = "2026-12-18", maxPct = 0.10;
  try { const { rules } = await activeRules(); maxDays = rules.max_holding_trading_days; pilotEnd = rules.pilot_end; maxPct = rules.max_position_pct; } catch {}
  const clock = await alpaca.clock();
  const today = nyDate();
  const days = await tradingDays();
  const minutesToClose = (new Date(clock.next_close).getTime() - Date.now()) / 60000;
  const lastPilotDay = days.filter((d) => d <= pilotEnd).pop() === today;
  const actions: unknown[] = [];

  for (const p of rec.positions) {
    const lc = (await q<{ id: number; entry_at: string | null; status: string }>(
      "SELECT id, entry_at, status FROM trade_lifecycles WHERE symbol=$1 AND status IN ('open','exiting') ORDER BY id DESC LIMIT 1", [p.symbol]))[0];
    const entryDate = lc?.entry_at ? nyDate(new Date(lc.entry_at)) : null;
    const held = entryDate ? tradingDaysHeld(entryDate, today, days) : maxDays; // untracked position: treat as due
    // exit on the deadline day, early enough to be filled (held = maxDays-1 means tomorrow would breach)
    const dueToday = held >= maxDays - 1 && minutesToClose < 120;
    const c06 = c06ExitDue(dueToday ? maxDays : held, maxDays, lastPilotDay);
    const pct = Number(p.market_value) / rec.equity;
    const exposureBreach = pct > maxPct + 0.02; // drift after price moves: trim back
    if (!clock.is_open) { actions.push({ symbol: p.symbol, held, c06: c06.reason, note: "market closed" }); continue; }
    let qty = 0, reason = "";
    if (!c06.pass) { qty = Number(p.qty); reason = c06.reason; }
    else if (exposureBreach) { qty = Math.ceil(Number(p.qty) - (maxPct * rec.equity) / Number(p.current_price)); reason = `exposure ${(pct * 100).toFixed(1)}% above cap: trim`; }
    if (qty <= 0) { actions.push({ symbol: p.symbol, held, ok: c06.reason }); continue; }
    const pending = await q("SELECT 1 FROM orders WHERE symbol=$1 AND side='sell' AND status NOT IN ('filled','canceled','expired','rejected')", [p.symbol]);
    if (pending.length) { actions.push({ symbol: p.symbol, note: "exit already pending" }); continue; }
    const cid = `ax-${today}-${p.symbol}-${lc?.id ?? "u"}-${qty}`;
    await q("INSERT INTO orders(client_order_id,lifecycle_id,symbol,side,qty,status,reason) VALUES($1,$2,$3,'sell',$4,'new_local',$5) ON CONFLICT DO NOTHING",
      [cid, lc?.id ?? null, p.symbol, qty, reason]);
    try {
      const existing = await alpaca.orderByClientId(cid);
      const o = existing ?? await alpaca.submitOrder({ symbol: p.symbol, qty, side: "sell", client_order_id: cid });
      await q("UPDATE orders SET alpaca_order_id=$2,status=$3,submitted_at=$4 WHERE client_order_id=$1", [cid, o.id, o.status, o.submitted_at]);
      if (lc) await q("UPDATE trade_lifecycles SET status='exiting', exit_reason=$2 WHERE id=$1", [lc.id, reason]);
      await audit("monitor", "exit_submitted", { symbol: p.symbol, qty, reason });
      actions.push({ symbol: p.symbol, exit: qty, reason });
    } catch (e) {
      await q("UPDATE orders SET status='rejected', reason=$2 WHERE client_order_id=$1", [cid, String(e).slice(0, 300)]);
      await audit("monitor", "exit_failed", { symbol: p.symbol, e: String(e) });
      actions.push({ symbol: p.symbol, error: String(e) });
    }
  }
  // cancel stale unfilled entries older than 30 minutes
  const stale = await q<{ alpaca_order_id: string }>("SELECT alpaca_order_id FROM orders WHERE side='buy' AND alpaca_order_id IS NOT NULL AND status IN ('new','accepted','pending_new','partially_filled') AND submitted_at < now()-interval '30 minutes'");
  for (const s of stale) await alpaca.cancelOrder(s.alpaca_order_id).catch(() => {});
  await new Promise((r) => setTimeout(r, 3000));
  await reconcile();
  return { actions, staleCancelled: stale.length, lastPilotDay };
}
