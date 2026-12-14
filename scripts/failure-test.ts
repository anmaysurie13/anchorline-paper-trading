/**
 * Failure-injection harness. Run ONLY against an isolated DB branch:
 *   DATABASE_URL=<test branch> GEMINI_API_KEY=invalid npx tsx --env-file=.env.local scripts/failure-test.ts trading
 */
import { runJob } from "../src/jobs/runner";

const job = process.argv[2];
if (!process.env.DATABASE_URL?.includes(process.env.REQUIRE_HOST ?? "ep-restless-dust")) {
  console.error("refusing: not the isolated test branch"); process.exit(2);
}
const jobs: Record<string, () => Promise<unknown>> = {
  trading: async () => (await import("../src/jobs/trading")).tradingJob(),
  monitor: async () => (await import("../src/jobs/monitor")).monitorJob(),
  email: async () => (await import("../src/jobs/email")).processEmail(),
  report: async () => (await import("../src/jobs/report")).reportJob({ to: process.env.TEST_INBOX!, dedupeSuffix: `:failtest:${Date.now()}`, force: true }),
};
if (job === "emergency") (async () => { const { emergencyExitsAlpacaOnly } = await import("../src/jobs/monitor"); console.log(JSON.stringify(await emergencyExitsAlpacaOnly())); process.exit(0); })();
else runJob(`ft-${job}`, "failure-test", jobs[job]).then((r) => { console.log(JSON.stringify(r).slice(0, 600)); process.exit(0); })
  .catch((e) => { console.log("THREW:", String(e).slice(0, 300)); process.exit(0); });
