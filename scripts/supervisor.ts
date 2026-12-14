/**
 * Long-lived in-cloud scheduler (runs inside a GitHub Actions job for ~5h20m, then the workflow re-dispatches itself).
 * Exists because GitHub cron triggers are best-effort and were not firing on this new repo.
 * Every job still takes its own Neon lock, so overlap with cron-triggered runs is safe.
 */
import { runJob } from "../src/jobs/runner";
import { tradingJob } from "../src/jobs/trading";
import { monitorJob, emergencyExitsAlpacaOnly } from "../src/jobs/monitor";
import { processEmail } from "../src/jobs/email";
import { reportJob } from "../src/jobs/report";
import { learningJob } from "../src/jobs/learning";
import { healthJob } from "../src/jobs/health";

const RUN_FOR_MS = Number(process.env.SUPERVISOR_MINUTES ?? 320) * 60_000;
const start = Date.now();
const last: Record<string, number> = {};

function nyParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { wd: p.weekday as string, mins: Number(p.hour) * 60 + Number(p.minute) };
}
const due = (job: string, everyMin: number) => Date.now() - (last[job] ?? 0) >= everyMin * 60_000;

async function tick() {
  const { wd, mins } = nyParts();
  const weekday = !["Sat", "Sun"].includes(wd);
  const market = weekday && mins >= 9 * 60 + 30 && mins < 16 * 60 + 5;   // jobs check Alpaca clock/calendar themselves
  const preMarket = weekday && mins >= 7 * 60 && mins < 9 * 60 + 15;    // 07:00–09:15 ET = 17:30–19:45 IST
  const plan: [string, number, boolean, () => Promise<unknown>][] = [
    ["monitor", 10, market, async () => ({ monitor: await monitorJob(), learning: await learningJob() })],
    ["email", 15, true, processEmail],
    ["report", 15, preMarket, () => reportJob()],                         // dedupe key = one report per day
    ["trading", 20, market && mins >= 9 * 60 + 40, tradingJob],
    ["health", 60, true, healthJob],
  ];
  for (const [job, every, when, fn] of plan) {
    if (!when || !due(job, every)) continue;
    last[job] = Date.now();
    const r = await runJob(job, "supervisor", fn).catch(async (e) => {
      if (job === "monitor") return { status: "emergency", detail: await emergencyExitsAlpacaOnly().catch((x) => String(x)), error: String(e) };
      return { status: "error", error: String(e) };
    });
    console.log(new Date().toISOString(), job, r.status, r.status === "error" ? String((r as { error?: string }).error).slice(0, 200) : "");
  }
}

(async () => {
  while (Date.now() - start < RUN_FOR_MS) {
    try { await tick(); } catch (e) { console.error("tick failed", e); }
    await new Promise((r) => setTimeout(r, 60_000));
  }
  console.log("supervisor window finished; workflow will re-dispatch");
  process.exit(0);
})();
