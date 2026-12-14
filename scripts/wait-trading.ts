import { q } from "../src/lib/db";
(async () => {
  const done = await q(`SELECT 1 FROM job_runs WHERE job='trading' AND started_at > $1 AND status <> 'running'`, [process.argv[2]]);
  process.exit(done.length ? 0 : 3);
})();
