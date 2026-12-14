/** CLI entry used by GitHub Actions: `npx tsx scripts/run-job.ts <job>` */
import { runJob } from "../src/jobs/runner";
import { tradingJob } from "../src/jobs/trading";
import { monitorJob, emergencyExitsAlpacaOnly } from "../src/jobs/monitor";
import { processEmail } from "../src/jobs/email";
import { reportJob } from "../src/jobs/report";
import { learningJob } from "../src/jobs/learning";
import { healthJob } from "../src/jobs/health";

const jobs: Record<string, () => Promise<unknown>> = {
  trading: tradingJob,
  monitor: async () => { const m = await monitorJob(); const l = await learningJob(); return { monitor: m, learning: l }; },
  email: processEmail,
  report: () => reportJob(),
  learning: learningJob,
  health: healthJob,
  "test-report": () => {
    const to = process.env.TEST_INBOX; if (!to) throw new Error("TEST_INBOX not set");
    return reportJob({ to, dedupeSuffix: `:test:${Date.now()}`, force: true });
  },
};

const name = process.argv[2];
if (!jobs[name]) { console.error(`unknown job ${name}; one of ${Object.keys(jobs).join(", ")}`); process.exit(2); }
const lockName = name === "learning" ? "monitor" : name; // learning shares monitor's lock
runJob(lockName, process.env.GITHUB_EVENT_NAME ?? "manual", jobs[name]).then((r) => {
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.status === "error" ? 1 : 0);
}).catch(async (e) => {
  // Neon unreachable (lock/run row cannot be written). Mandatory exits must still happen.
  console.error("job infrastructure failure:", String(e).slice(0, 300));
  if (name === "monitor") console.log("EMERGENCY", JSON.stringify(await emergencyExitsAlpacaOnly().catch((x) => String(x))));
  process.exit(1);
});
