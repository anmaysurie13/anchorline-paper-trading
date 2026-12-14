/** One-off (15 Dec 2026): 8-K filings scored before full-text enrichment are released once for re-evaluation. Audit rows are kept (renamed). */
import { q, audit } from "../src/lib/db";
(async () => {
  const r = await q<{ id: number }>(
    `UPDATE news_events SET provider_id = provider_id || ':headline-only-v1', content_hash = content_hash || ':v1'
     WHERE source = 'sec-edgar' AND published_at > now() - interval '18 hours' AND provider_id NOT LIKE '%:headline-only-v1'
       AND summary NOT LIKE '%[Exhibit 99%' AND id NOT IN (SELECT news_event_id FROM trade_lifecycles WHERE news_event_id IS NOT NULL)
     RETURNING id`);
  await audit("operator", "reevaluate_headline_only_filings", { count: r.length, ids: r.map((x) => x.id), reason: "scored from EDGAR headline only, before full-text enrichment" });
  console.log("released", r.length);
  process.exit(0);
})();
