import { q, audit } from "@/lib/db";
import { gmailHealth, flushOutbox } from "@/lib/gmail";
import { alpaca } from "@/lib/alpaca";
import { nyDate } from "@/lib/time";

const EXPECTED_MAX_GAP_MIN: Record<string, number> = { monitor: 45, email: 45, trading: 90 };

/** F. Operational health: heartbeats, Gmail auth, Alpaca, unresolved orders, missed report, outbox retry. */
export async function healthJob() {
  const issues: string[] = [];
  const gm = await gmailHealth();
  if (!gm.ok) issues.push(`Gmail auth failing: ${gm.error}`);
  const clock = await alpaca.clock().catch((e) => { issues.push(`Alpaca unreachable: ${e}`); return null; });
  for (const [job, gap] of Object.entries(EXPECTED_MAX_GAP_MIN)) {
    const r = await q<{ m: string }>("SELECT extract(epoch from now()-max(started_at))/60 m FROM job_runs WHERE job=$1 AND status='ok'", [job]);
    const m = r[0]?.m == null ? null : Number(r[0].m);
    if (clock?.is_open && (m == null || m > gap)) issues.push(`${job} heartbeat stale (${m == null ? "never" : Math.round(m) + "m"})`);
  }
  const unresolved = await q<{ c: string }>("SELECT count(*) c FROM orders WHERE status NOT IN ('filled','canceled','expired','rejected') AND updated_at < now()-interval '20 minutes'");
  if (Number(unresolved[0].c)) issues.push(`${unresolved[0].c} orders unresolved >20m`);
  const failedMail = await q<{ c: string }>("SELECT count(*) c FROM email_outbox WHERE status='failed'");
  if (Number(failedMail[0].c)) issues.push(`${failedMail[0].c} emails in failed state`);
  const today = nyDate();
  const rep = await q("SELECT 1 FROM daily_reports d JOIN email_outbox o ON o.id=d.outbox_id WHERE d.report_date=$1 AND o.status='sent'", [today]);
  const flushed = await flushOutbox();
  if (issues.length) await audit("health", "issues", issues);
  const alert = await githubAlert(issues).catch((e) => ({ error: String(e).slice(0, 200) }));
  return { ok: issues.length === 0, issues, gmail: gm.ok ? gm.email : null, todaysReportSent: rep.length > 0, flushed, alert };
}

/** Alerting without a new service: one open GitHub issue while unhealthy (GitHub emails the repo owner), closed on recovery. */
const ALERT_TITLE = "Anchorline health alert";
async function githubAlert(issues: string[]) {
  const token = process.env.ALERT_GH_TOKEN, repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) return { skipped: "not running in GitHub Actions" };
  const gh = (path: string, init: RequestInit = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" }, signal: AbortSignal.timeout(15000),
  });
  const open = ((await (await gh("/issues?state=open&labels=health-alert&per_page=5")).json()) as { number: number; title: string }[]).find((i) => i.title === ALERT_TITLE);
  const stamp = new Date().toISOString().slice(0, 16) + "Z";
  if (issues.length) {
    const body = `${stamp}: ${issues.map((i) => "- " + i).join("\n")}\n\nNo secrets are included. See README (Operations) and the Investment Desk view.`;
    if (open) await gh(`/issues/${open.number}/comments`, { method: "POST", body: JSON.stringify({ body }) });
    else await gh("/issues", { method: "POST", body: JSON.stringify({ title: ALERT_TITLE, body, labels: ["health-alert"] }) });
    return { raised: true };
  }
  if (open) {
    await gh(`/issues/${open.number}/comments`, { method: "POST", body: JSON.stringify({ body: `${stamp}: all checks healthy again; closing.` }) });
    await gh(`/issues/${open.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) });
    return { closed: open.number };
  }
  return { ok: true };
}
