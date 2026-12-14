import { q } from "../src/lib/db";
(async () => {
  const runs = await q(`SELECT id, trigger, status, started_at, left(detail::text, 900) detail FROM job_runs WHERE job='trading' AND started_at > $1 ORDER BY id`, [process.argv[2]]);
  console.log(JSON.stringify(runs, null, 1));
  console.log(await q(`SELECT d.ticker, d.approved, d.action, (SELECT string_agg(k, $q$,$q$) FROM jsonb_each(d.checks) e(k,v) WHERE (v->>$q$pass$q$)::boolean IS FALSE) failed, s.confidence, s.materiality FROM decisions d JOIN signals s ON s.id=d.signal_id WHERE d.created_at > $1 ORDER BY d.id`, [process.argv[2]]));
  console.log(await q(`SELECT symbol, status, client_order_id, filled_qty, filled_avg_price FROM orders WHERE submitted_at > $1`, [process.argv[2]]));
  process.exit(0);
})();
