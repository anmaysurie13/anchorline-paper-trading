/** Diagnostic: news funnel and every Gemini signal with its reasoning. */
import { q } from "../src/lib/db";

(async () => {
  console.log("FUNNEL", await q(`SELECT count(*) total, count(*) FILTER (WHERE c01_pass IS FALSE) rejected_before_gemini,
    count(*) FILTER (WHERE id IN (SELECT news_event_id FROM signals)) sent_to_gemini FROM news_events`));
  console.log("PRE-GEMINI REJECT REASONS", await q(`SELECT left(c01_reason,80) r, count(*) n FROM news_events WHERE c01_pass IS FALSE GROUP BY 1 ORDER BY 2 DESC LIMIT 12`));
  console.log("SOURCES SEEN", await q(`SELECT source, count(*) n FROM news_events GROUP BY 1 ORDER BY 2 DESC LIMIT 12`));
  const s = await q<Record<string, string>>(`SELECT s.ticker, s.direction, s.confidence, s.materiality, left(n.headline,100) h, n.source,
    left(s.rationale,200) why, extract(epoch from (s.created_at-n.published_at))/3600 age_h FROM signals s JOIN news_events n ON n.id=s.news_event_id
    ORDER BY s.confidence DESC NULLS LAST`);
  for (const r of s) console.log(`${r.direction} c=${r.confidence} m=${r.materiality} age=${Number(r.age_h).toFixed(1)}h ${r.ticker} [${r.source}] ${r.h}\n    -> ${r.why}`);
  process.exit(0);
})();
