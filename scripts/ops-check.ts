import { q } from "../src/lib/db";
(async () => {
  console.log(await q(`SELECT actor, event, left(data::text, 300) d, at FROM audit_logs WHERE at > now() - interval '12 hours' AND event NOT IN ('rule_seeded') ORDER BY id DESC LIMIT 12`));
  console.log(await q(`SELECT job, status, count(*) n, max(started_at) last FROM job_runs WHERE started_at > now() - interval '12 hours' GROUP BY 1,2 ORDER BY 1`));
  console.log(await q(`SELECT * FROM api_usage ORDER BY day DESC, provider LIMIT 8`));
  console.log(await q(`SELECT n.headline, n.c01_pass, left(n.c01_reason,60) r, (SELECT count(*) FROM signals s WHERE s.news_event_id=n.id) sig FROM news_events n WHERE n.symbols && ARRAY['CHRN','CIVB','CRVS'] ORDER BY n.id`));
  process.exit(0);
})();
