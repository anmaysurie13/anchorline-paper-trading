/** Exit 0 and print details once the first buy order has a fill; exit 3 otherwise. */
import { q } from "../src/lib/db";
(async () => {
  const r = await q<{ symbol: string; status: string; filled_qty: string }>(`SELECT o.symbol, o.qty, o.filled_qty, o.filled_avg_price, o.status, o.client_order_id, o.submitted_at,
      l.exit_deadline, left(s.rationale, 300) rationale, n.url, n.headline
    FROM orders o LEFT JOIN trade_lifecycles l ON l.id = o.lifecycle_id LEFT JOIN decisions d ON d.id = o.decision_id
    LEFT JOIN signals s ON s.id = d.signal_id LEFT JOIN news_events n ON n.id = s.news_event_id
    WHERE o.side = 'buy' ORDER BY o.id`);
  const filled = r.filter((x) => Number(x.filled_qty) > 0);
  if (filled.length) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
  if (r.length) console.error("orders pending:", JSON.stringify(r.map((x) => [x.symbol, x.status])));
  process.exit(3);
})();
