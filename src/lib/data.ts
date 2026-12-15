import { q } from "./db";

export const START_CAPITAL = 100000;
export const TARGET_TRADES = 20;

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<{ data: T; error: string | null }> {
  try { return { data: await fn(), error: null }; } catch (e) { return { data: fallback, error: String((e as Error).message) }; }
}

export async function overview() {
  return safe(async () => {
    const snap = (await q<{ equity: string; cash: string; long_market_value: string; taken_at: string }>("SELECT * FROM portfolio_snapshots ORDER BY taken_at DESC LIMIT 1"))[0] ?? null;
    const series = await q<{ t: string; equity: string }>(
      `SELECT date_trunc('hour', taken_at) t, (array_agg(equity ORDER BY taken_at DESC))[1] equity FROM portfolio_snapshots GROUP BY 1 ORDER BY 1`);
    const lc = await q<{ status: string; realized_pl: string | null }>("SELECT status, realized_pl FROM trade_lifecycles WHERE status<>'cancelled'");
    const closed = lc.filter((l) => l.status === "closed");
    const wins = closed.filter((l) => Number(l.realized_pl) > 0).length;
    const positions = await q<{ symbol: string; qty: string; avg_entry_price: string; market_value: string; unrealized_pl: string }>("SELECT * FROM positions ORDER BY market_value DESC");
    return {
      snap, series: series.map((s) => ({ t: s.t, equity: Number(s.equity) })), positions,
      completed: closed.length, wins, open: lc.filter((l) => ["open", "exiting"].includes(l.status)).length,
      realized: closed.reduce((a, l) => a + Number(l.realized_pl ?? 0), 0),
    };
  }, null);
}

export async function karthik() {
  return safe(async () => ({
    trades: await q<Record<string, string>>(`SELECT l.*, n.url, n.headline, n.source, n.published_at, d.checks
      FROM trade_lifecycles l LEFT JOIN news_events n ON n.id=l.news_event_id
      LEFT JOIN signals s ON s.id=l.signal_id LEFT JOIN decisions d ON d.signal_id=s.id
      ORDER BY l.id DESC LIMIT 100`),
    decisions: await q<Record<string, string>>(`SELECT d.id, d.ticker, d.approved, d.checks, d.created_at, n.headline, n.url
      FROM decisions d LEFT JOIN signals s ON s.id=d.signal_id LEFT JOIN news_events n ON n.id=s.news_event_id ORDER BY d.id DESC LIMIT 40`),
    sources: await q<Record<string, string>>("SELECT * FROM source_scores ORDER BY score DESC"),
    sourceHistory: await q<Record<string, string>>("SELECT * FROM source_score_history ORDER BY id DESC LIMIT 30"),
    rules: await q<Record<string, string>>("SELECT version, rules, changed_keys, source, effective_at, is_active FROM rule_versions ORDER BY version DESC"),
    emails: await q<Record<string, string>>("SELECT gmail_id, from_addr, subject, received_at, status, detail FROM email_events ORDER BY received_at DESC LIMIT 30"),
    outbox: await q<Record<string, string>>("SELECT id, dedupe_key, to_addr, subject, status, attempts, last_error, created_at, sent_at FROM email_outbox ORDER BY id DESC LIMIT 30"),
    usage: await q<Record<string, string>>("SELECT day::text, provider, calls, tokens_in, tokens_out, cost_usd, errors FROM api_usage ORDER BY day DESC, provider"),
    jobs: await q<Record<string, string>>(`SELECT DISTINCT ON (job) job, status, started_at, finished_at, left(error,200) error FROM job_runs WHERE status<>'skipped_locked' ORDER BY job, started_at DESC`),
    jobCounts: await q<Record<string, string>>(`SELECT job, trigger, status, count(*) n FROM job_runs WHERE started_at > now()-interval '2 days' GROUP BY 1,2,3 ORDER BY 1,2,3`),
  }), null);
}

/** Ticker tape: real open positions and latest risk-gate decisions only (never mock prices). */
export async function tickerItems() {
  return safe(async () => {
    const pos = await q<{ symbol: string; unrealized_pl: string; market_value: string }>("SELECT symbol, unrealized_pl, market_value FROM positions");
    const dec = await q<{ ticker: string; approved: boolean; created_at: string }>("SELECT ticker, approved, created_at FROM decisions WHERE ticker IS NOT NULL ORDER BY id DESC LIMIT 14");
    const snap = (await q<{ equity: string }>("SELECT equity FROM portfolio_snapshots ORDER BY taken_at DESC LIMIT 1"))[0];
    const rv = (await q<{ rules: { halt?: boolean; entries_paused?: boolean } }>("SELECT rules FROM rule_versions WHERE is_active ORDER BY version DESC LIMIT 1"))[0];
    return {
      mode: rv?.rules.halt ? "HALTED" : rv?.rules.entries_paused ? "PAUSED" : "ACTIVE",
      equity: snap ? Number(snap.equity) : null,
      positions: pos.map((p) => { const mv = Number(p.market_value), pl = Number(p.unrealized_pl); return { symbol: p.symbol, pct: mv - pl ? (pl / (mv - pl)) * 100 : 0 }; }),
      decisions: dec.map((d) => ({ ticker: d.ticker, approved: d.approved })),
    };
  }, { mode: "UNKNOWN", equity: null as number | null, positions: [] as { symbol: string; pct: number }[], decisions: [] as { ticker: string; approved: boolean }[] });
}

export async function family() {
  return safe(async () => ({
    alloc: (await q<{ family_code: string; display_name: string; share_pct: string; basis: string }>("SELECT * FROM family_allocations WHERE is_representative LIMIT 1"))[0] ?? null,
    activity: await q<{ symbol: string; status: string; entry_at: string; exit_at: string; realized_pl: string; headline: string }>(
      "SELECT l.symbol, l.status, l.entry_at, l.exit_at, l.realized_pl, n.headline FROM trade_lifecycles l LEFT JOIN news_events n ON n.id=l.news_event_id WHERE l.status IN ('open','exiting','closed') ORDER BY l.id DESC LIMIT 20"),
  }), null);
}

/** Public health snapshot (no secrets): heartbeats, operating mode, last health findings. */
export async function healthSnapshot() {
  const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
  const mins = ny.getHours() * 60 + ny.getMinutes(), wd = ny.getDay();
  const marketHours = wd >= 1 && wd <= 5 && mins >= 9 * 60 + 30 && mins <= 16 * 60;
  const maxGap: Record<string, number> = { email: 45, health: 120, ...(marketHours ? { monitor: 45, trading: 90 } : {}) };
  const jobs = await q<{ job: string; last_ok: string | null; last_status: string; age_min: string | null }>(
    `SELECT j.job, (SELECT max(started_at) FROM job_runs WHERE job=j.job AND status='ok') last_ok,
       (SELECT status FROM job_runs WHERE job=j.job ORDER BY id DESC LIMIT 1) last_status,
       extract(epoch from now()-(SELECT max(started_at) FROM job_runs WHERE job=j.job AND status='ok'))/60 age_min
     FROM (VALUES ('trading'),('monitor'),('email'),('report'),('health')) j(job)`);
  const stale = jobs.filter((j) => maxGap[j.job] && (j.age_min == null || Number(j.age_min) > maxGap[j.job])).map((j) => j.job);
  const rule = (await q<{ version: number; rules: { halt?: boolean; entries_paused?: boolean } }>("SELECT version, rules FROM rule_versions WHERE is_active ORDER BY version DESC LIMIT 1"))[0];
  const mode = rule?.rules.halt ? "HALTED" : rule?.rules.entries_paused ? "PAUSED" : "ACTIVE";
  const lastHealth = (await q<{ detail: { ok?: boolean; issues?: string[] } | null; started_at: string }>("SELECT detail, started_at FROM job_runs WHERE job='health' AND status='ok' ORDER BY id DESC LIMIT 1"))[0];
  const failing = lastHealth?.detail?.issues ?? [];
  return {
    status: stale.length || failing.length ? "degraded" : "ok",
    mode, paper_only: true, rules_version: rule?.version ?? null, market_hours: marketHours,
    stale_jobs: stale, failing, last_health_check: lastHealth?.started_at ?? null,
    jobs: jobs.map((j) => ({ job: j.job, last_ok: j.last_ok, last_status: j.last_status, minutes_since_ok: j.age_min == null ? null : Math.round(Number(j.age_min)) })),
    checked_at: new Date().toISOString(),
  };
}
