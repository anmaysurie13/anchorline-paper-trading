import { q } from "@/lib/db";
import { alpaca } from "@/lib/alpaca";
import { activeRules } from "@/lib/rules";
import { enqueue, flushOutbox } from "@/lib/gmail";
import { reportNarrative } from "@/lib/gemini";
import { ist, nyDate } from "@/lib/time";
import { AUTHORISED } from "./email";
import { tradingDays } from "./reconcile";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TARGET = 20, START = 100000;

/** D. Pre-market report from actual Alpaca + Neon records. One per trading day (dedupe key). */
export async function reportJob(opts: { to?: string; dedupeSuffix?: string; force?: boolean } = {}) {
  const today = nyDate();
  const days = await tradingDays();
  if (!opts.force && !days.includes(today)) return { skipped: "not a trading day" };
  const dedupe = `report:${today}${opts.dedupeSuffix ?? ""}`;
  const existing = await q<{ id: number; status: string }>("SELECT id, status FROM email_outbox WHERE dedupe_key=$1", [dedupe]);
  if (existing.length && existing[0].status === "sent") return { alreadySent: existing[0].id };
  if (existing.length) return { flushed: await flushOutbox() };

  const missing: string[] = [];
  const acct = await alpaca.account().catch(() => { missing.push("Alpaca account (equity/cash unavailable)"); return null; });
  const positions = await alpaca.positions().catch(() => { missing.push("Alpaca positions"); return null; });
  const prev = days.filter((d) => d < today).pop() ?? today;
  const sinceRows = await q<{ t: string }>("SELECT max(created_at) t FROM daily_reports WHERE report_date < $1", [today]);
  const since = sinceRows[0]?.t ?? `${prev}T00:00:00-05:00`;

  const fills = await q<{ symbol: string; side: string; qty: string; price: string; filled_at: string; alpaca_order_id: string }>(
    "SELECT symbol, side, qty, price, filled_at, alpaca_order_id FROM fills WHERE filled_at > $1 ORDER BY filled_at", [since]);
  const lcs = await q<{ id: number; symbol: string; status: string; rationale: string; url: string; headline: string; entry_price: string; exit_price: string; realized_pl: string; exit_deadline: string; exit_reason: string; exit_at: string }>(
    `SELECT l.*, n.url, n.headline FROM trade_lifecycles l LEFT JOIN news_events n ON n.id=l.news_event_id WHERE l.status<>'cancelled' ORDER BY l.id`);
  const rejectedProposals = Number((await q<{ c: string }>("SELECT count(*) c FROM decisions WHERE NOT approved AND created_at > $1", [since]))[0].c);
  const signalsEvaluated = Number((await q<{ c: string }>("SELECT count(*) c FROM signals WHERE created_at > $1", [since]))[0].c);
  const completed = lcs.filter((l) => l.status === "closed");
  const wins = completed.filter((l) => Number(l.realized_pl) > 0).length;
  const { version, rules } = await activeRules();
  const ruleChanges = await q<{ version: number; changed_keys: string[]; effective_at: string }>("SELECT version, changed_keys, effective_at FROM rule_versions WHERE source<>'default' ORDER BY version");
  const usage = await q<{ day: string; provider: string; calls: number; tokens_in: string; tokens_out: string; cost_usd: string; errors: number }>(
    "SELECT day::text, provider, calls, tokens_in, tokens_out, cost_usd, errors FROM api_usage WHERE day >= $1::date - 1 ORDER BY day, provider", [today]);
  const failures = await q<{ job: string; started_at: string; error: string }>("SELECT job, started_at, left(error,160) error FROM job_runs WHERE status='error' AND started_at > $1 ORDER BY started_at DESC LIMIT 8", [since]);
  const quiet = fills.length === 0;

  const equity = acct ? Number(acct.equity) : null;
  const lines: string[] = [];
  lines.push(`<h2 style="color:#0b1f3a">Anchorline Capital — Pre-market report, ${today} (PAPER TRADING)</h2>`);
  lines.push(`<p>Generated ${ist(new Date())} · Period since ${ist(since)}</p>`);
  lines.push(`<h3>Portfolio</h3><ul>${equity != null ? `<li>Equity ${usd(equity)} (${(((equity - START) / START) * 100).toFixed(2)}% vs $100,000 start)</li><li>Cash ${usd(Number(acct!.cash))}</li>` : "<li>Equity/cash: <b>unavailable</b> (see missing data)</li>"}
    <li>Completed round trips: <b>${completed.length} / ${TARGET}</b> target · wins ${wins}, losses ${completed.length - wins}</li></ul>`);
  lines.push(`<h3>Executed since last report (confirmed fills)</h3>`);
  if (quiet) lines.push(`<p><b>Quiet period: no trades executed.</b> ${signalsEvaluated} news-driven signals were evaluated and ${rejectedProposals} proposals were rejected by the risk gate (weak/stale/unverifiable news, eligibility, exposure or cash). The committee prefers no trade over a trade without a good reason.</p>`);
  else lines.push(`<table border="1" cellpadding="4" style="border-collapse:collapse"><tr><th>Time</th><th>Side</th><th>Symbol</th><th>Qty</th><th>Price</th><th>Reason / news</th></tr>${fills.map((f) => {
    const lc = lcs.find((l) => l.symbol === f.symbol);
    return `<tr><td>${ist(f.filled_at)}</td><td>${f.side.toUpperCase()}</td><td>${f.symbol}</td><td>${f.qty}</td><td>${usd(Number(f.price))}</td><td>${f.side === "buy" ? `${esc(lc?.rationale?.split("\n")[0]).slice(0, 300)} — <a href="${esc(lc?.url)}">${esc(lc?.headline)}</a>` : esc(lc?.exit_reason ?? "exit")}</td></tr>`; }).join("")}</table>`);
  lines.push(`<h3>Earlier trade outcomes</h3>${completed.length ? `<ul>${completed.map((l) => `<li>${l.symbol}: ${usd(Number(l.entry_price))} → ${usd(Number(l.exit_price))}, realised ${usd(Number(l.realized_pl))} (${esc(l.exit_reason)}) — <a href="${esc(l.url)}">news</a></li>`).join("")}</ul>` : "<p>No completed trades yet.</p>"}`);
  lines.push(`<h3>Open positions</h3>${positions ? (positions.length ? `<ul>${positions.map((p) => { const lc = lcs.find((l) => l.symbol === p.symbol && ["open", "exiting"].includes(l.status)); return `<li>${p.symbol} ${p.qty} sh @ ${usd(Number(p.avg_entry_price))}, value ${usd(Number(p.market_value))}, unrealised ${usd(Number(p.unrealized_pl))}, must exit by ${lc?.exit_deadline ?? "next session"}</li>`; }).join("")}</ul>` : "<p>None.</p>") : "<p><b>Unavailable.</b></p>"}`);
  lines.push(`<h3>Active rules (v${version})</h3><p>Max ${(rules.max_position_pct * 100).toFixed(0)}% per stock · exit within ${rules.max_holding_trading_days} trading days · cash buffer ${(rules.min_cash_buffer_pct * 100).toFixed(0)}% · entries ${rules.entries_paused ? "PAUSED" : "enabled"} · pilot ${rules.pilot_start}→${rules.pilot_end}</p>${ruleChanges.length ? `<p>Changes: ${ruleChanges.map((c) => `v${c.version} (${c.changed_keys.join(", ")}) effective ${ist(c.effective_at)}`).join("; ")}</p>` : "<p>No rule changes received.</p>"}`);
  lines.push(`<h3>Operating cost & API usage</h3><table border="1" cellpadding="4" style="border-collapse:collapse"><tr><th>Day (NY)</th><th>Provider</th><th>Calls</th><th>Tokens in/out</th><th>Cost</th><th>Errors</th></tr>${usage.map((u) => `<tr><td>${u.day}</td><td>${u.provider}</td><td>${u.calls}</td><td>${u.tokens_in}/${u.tokens_out}</td><td>${usd(Number(u.cost_usd))}</td><td>${u.errors}</td></tr>`).join("")}</table><p>All services on free tiers; cash cost $0.00 unless shown.</p>`);
  if (failures.length || missing.length) lines.push(`<h3>Operational issues</h3><ul>${missing.map((m) => `<li>Missing data: ${esc(m)}</li>`).join("")}${failures.map((f) => `<li>${f.job} error at ${ist(f.started_at)}: ${esc(f.error)}</li>`).join("")}</ul>`);
  lines.push(`<p style="color:#64748b">Dashboard: ${esc(process.env.PUBLIC_URL ?? "")} · Paper trading only; not investment advice.</p>`);

  const facts = lines.join("\n").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const narrative = await reportNarrative(facts);
  const html = `<div style="font-family:Arial,sans-serif;max-width:760px">${narrative ? `<p><i>${esc(narrative)}</i></p>` : ""}${lines.join("\n")}</div>`;
  const id = await enqueue(dedupe, opts.to ?? AUTHORISED(), `Anchorline pre-market report ${today}${quiet ? " — quiet day" : ""} (paper)`, html);
  if (!opts.dedupeSuffix) // test sends (to external inbox) are not recorded as the day's report
    await q("INSERT INTO daily_reports(report_date,outbox_id,generator,quiet_day) VALUES($1,$2,$3,$4) ON CONFLICT (report_date) DO NOTHING",
      [today, id, narrative ? "gemini+template" : "template", quiet]);
  return { outboxId: id, quiet, sent: await flushOutbox() };
}
