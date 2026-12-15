import { createHash } from "crypto";
import { alpaca, NewsItem } from "@/lib/alpaca";
import { q, audit } from "@/lib/db";
import { activeRules } from "@/lib/rules";
import { proposeSignal, MODEL } from "@/lib/gemini";
import { filingItems, routineOnly, filingText, articleText } from "@/lib/fulltext";
import { c01NewsValidity, c02SignalQuality, c03Eligibility, c04Exposure, c05Cash, c09Integrity, CheckResult, hostTrusted, issuerMatch, sourceKey, evidenceInText, candidatePriority } from "@/lib/checks";
import { nyDate } from "@/lib/time";
import { reconcile, tradingDays } from "./reconcile";
import { processEmail } from "./email";
import { recentFilings } from "@/lib/edgar";

const MAX_SIGNALS_PER_RUN = 12; // Gemini free-tier budget guard

export function headlineHash(h: string) {
  return createHash("sha256").update(h.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim()).digest("hex").slice(0, 32);
}

export async function urlOpens(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(10000),
      headers: { "User-Agent": "AnchorlinePilot/1.0 research-bot (paper trading education project)" } });
    return r.status >= 200 && r.status < 400;
  } catch { return false; }
}

/** A. Trading: rule sync → reconcile → news → Gemini → risk gate → Alpaca paper order → audit. */
export async function tradingJob() {
  // 1) authorised rule sync first (email instructions apply before new entries)
  let rulesSynced = true;
  try { await processEmail(); } catch (e) { rulesSynced = false; await audit("trading", "rule_sync_failed", { e: String(e) }); }
  const { version, rules } = await activeRules();

  // 2) reconcile portfolio
  let rec;
  try { rec = await reconcile(); } catch (e) { await audit("trading", "reconcile_failed", { e: String(e) }); return { blocked: "reconcile failed" }; }
  const integrity = c09Integrity({ reconciled: true, rulesSynced, staleMinutes: 0, unresolvedOrders: rec.unresolved });

  const clock = await alpaca.clock();
  const today = nyDate();
  const days = await tradingDays();
  const minutesToClose = (new Date(clock.next_close).getTime() - Date.now()) / 60000;
  if (!integrity.pass) return { blocked: integrity.reason };
  if (!clock.is_open) return { skipped: "market closed" };
  if (today < rules.pilot_start || today > rules.pilot_end) return { skipped: "outside pilot window" };
  if (rules.halt) return { blocked: "HALT in effect (STOP instruction): no new entries" };
  const floor = 100_000 * (1 - rules.max_drawdown_pct);
  if (rec.equity < floor) { await audit("trading", "drawdown_brake", { equity: rec.equity, floor }); return { blocked: `drawdown brake: equity ${rec.equity.toFixed(0)} below ${floor.toFixed(0)}; entries paused, exits continue` }; }

  // 3) collect news (Alpaca/Benzinga + SEC 8-K filings)
  const since = new Date(Date.now() - rules.max_news_age_hours * 3600_000).toISOString();
  const news: NewsItem[] = await alpaca.news(since, 50);
  const filings = await recentFilings().catch(() => []);
  const items = [
    ...news.filter((n) => n.symbols.length > 0 && n.symbols.length <= 3).map((n) => ({ source: sourceKey(n.url), providerId: `alpaca:${n.id}`, headline: n.headline, summary: n.summary, url: n.url, symbols: n.symbols, publishedAt: n.created_at })),
    ...filings,
  ].filter((it) => hostTrusted(it.url)) // untrusted/foreign hosts never reach Gemini (quota) or the gate
   .sort((a, b) => candidatePriority(a) - candidatePriority(b));

  let signalsUsed = 0;
  const outcomes: Record<string, unknown>[] = [];
  let entriesToday = Number((await q<{ c: string }>(
    "SELECT count(*) c FROM trade_lifecycles WHERE (created_at AT TIME ZONE 'America/New_York')::date = $1::date AND status<>'cancelled'", [today]))[0].c);

  for (const it of items) {
    if (signalsUsed >= MAX_SIGNALS_PER_RUN) break;
    const hash = headlineHash(it.headline);
    const ins = await q<{ id: number }>(
      `INSERT INTO news_events(source,provider_id,headline,summary,url,symbols,published_at,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (source,provider_id) DO NOTHING RETURNING id`,
      [it.source, it.providerId, it.headline, it.summary ?? "", it.url, it.symbols, it.publishedAt, hash]);
    if (!ins.length) continue; // already evaluated in an earlier run
    const newsId = ins[0].id;
    const dup = (await q("SELECT 1 FROM news_events WHERE content_hash=$1 AND id<$2 LIMIT 1", [hash, newsId])).length > 0;
    const skipHeld = it.symbols.every((s) => rec.positions.some((p) => p.symbol === s));
    if (dup || skipHeld) { await q("UPDATE news_events SET c01_pass=false, c01_reason=$2 WHERE id=$1", [newsId, dup ? "syndicated duplicate" : "all symbols already held"]); continue; }

    // issuer check: find a tagged symbol whose US listing is actually the company in the article
    let usAsset: Awaited<ReturnType<typeof alpaca.asset>> = null;
    for (const sym of it.symbols) {
      const a = await alpaca.asset(sym);
      if (a && a.class === "us_equity" && a.tradable && issuerMatch(a.name, `${it.headline} ${it.summary ?? ""}`)) { usAsset = a; break; }
    }
    if (!usAsset) { await q("UPDATE news_events SET c01_pass=false, c01_reason=$2 WHERE id=$1", [newsId, "no tagged symbol matches a tradable US-listed issuer named in the article"]); continue; }
    const urlOk = await urlOpens(it.url);
    await q("UPDATE news_events SET url_ok=$2, url_checked_at=now() WHERE id=$1", [newsId, urlOk]);
    const pre = c01NewsValidity({ ...it, urlOk, duplicateOfEarlier: false, issuerOk: true }, usAsset.symbol, new Date(), rules.max_news_age_hours);
    if (!pre.pass) { await q("UPDATE news_events SET c01_pass=false, c01_reason=$2 WHERE id=$1", [newsId, pre.reason]); continue; }
    it.symbols = [usAsset.symbol]; (it as { issuerName?: string }).issuerName = usAsset.name;

    // 3b) substance: skip governance-only 8-Ks, then give Gemini the real filing/article text
    if (it.source === "sec-edgar") {
      const fi = filingItems(it.summary ?? "");
      if (routineOnly(fi)) { await q("UPDATE news_events SET c01_pass=false, c01_reason=$2 WHERE id=$1", [newsId, `routine filing (Items ${fi.join(", ")}): governance/administrative, no catalyst`]); continue; }
    }
    const body = await (it.source === "sec-edgar" ? filingText(it.url) : articleText(it.url)).catch(() => "");
    if (body.length > (it.summary ?? "").length) {
      it.summary = `${it.summary ? it.summary + "\n\n" : ""}${body}`;
      await q("UPDATE news_events SET summary=$2 WHERE id=$1", [newsId, it.summary.slice(0, 8000)]);
    }

    // 4) Gemini proposes
    const score = Number((await q<{ score: string }>("SELECT score FROM source_scores WHERE source=$1", [it.source]))[0]?.score ?? 0.5);
    signalsUsed++;
    let sig;
    try { sig = await proposeSignal({ ...it, summary: it.summary ?? "", sourceScore: score, issuerName: usAsset.name }); }
    catch (e) {
      // Gemini down: no entries this run, exits unaffected. Release the item so a later run evaluates it (it ages out after max_news_age_hours).
      await audit("trading", "gemini_failed", { newsId, e: String(e).slice(0, 300) });
      await q("DELETE FROM news_events WHERE id=$1", [newsId]);
      break;
    }
    const s = sig.parsed;
    const sigRow = await q<{ id: number }>(
      `INSERT INTO signals(news_event_id,ticker,direction,confidence,materiality,rationale,evidence,contradictory_evidence,model,raw,schema_valid,error)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [newsId, s?.ticker, s?.direction, s?.confidence, s?.materiality, s?.rationale, JSON.stringify(s?.evidence ?? []), s?.contradictory_evidence, sig.model ?? MODEL, JSON.stringify(sig.raw), !!s, sig.error]);
    const signalId = sigRow[0].id;
    const ticker = s?.ticker ?? it.symbols[0];

    // 5) deterministic gate
    const checks: Record<string, CheckResult> = {};
    checks.C01 = c01NewsValidity({ ...it, urlOk, duplicateOfEarlier: false, issuerOk: ticker === usAsset.symbol }, ticker, new Date(), rules.max_news_age_hours);
    await q("UPDATE news_events SET c01_pass=$2, c01_reason=$3 WHERE id=$1", [newsId, checks.C01.pass, checks.C01.reason]);
    // source credibility scales the bar: weak sources need more confidence
    const adjRules = { ...rules, min_confidence: Math.min(0.95, rules.min_confidence + (0.5 - score) * 0.3) };
    checks.C02 = c02SignalQuality(s, !!s, it.symbols, adjRules);
    if (checks.C02.pass && !evidenceInText(s?.evidence, `${it.headline} ${it.summary ?? ""}`))
      checks.C02 = { pass: false, reason: "C02: evidence quote not found verbatim in the source text (possible hallucination)" };
    let qty = 0, notional = 0, price: number | null = null;
    if (checks.C01.pass && checks.C02.pass) {
      const [asset, trade] = await Promise.all([alpaca.asset(ticker), alpaca.latestTrade(ticker).catch(() => null)]);
      price = trade?.p ?? null;
      const pending = await q<{ c: string }>("SELECT count(*) c FROM orders WHERE symbol=$1 AND status NOT IN ('filled','canceled','expired','rejected')", [ticker]);
      const traded = await q("SELECT 1 FROM trade_lifecycles WHERE news_event_id=$1 OR (signal_id IS NOT NULL AND symbol=$2 AND news_event_id IN (SELECT id FROM news_events WHERE content_hash=$3))", [newsId, ticker, hash]);
      checks.C03 = c03Eligibility({
        today, isTradingDay: days.includes(today), marketOpen: clock.is_open, minutesToClose, asset, price,
        hasPosition: rec.positions.some((p) => p.symbol === ticker), hasPendingOrder: Number(pending[0].c) > 0,
        eventAlreadyTraded: traded.length > 0, entriesToday, openPositions: rec.positions.length,
      }, ticker, rules);
      if (checks.C03.pass && price) {
        const desired = Math.min(rules.max_position_pct, 0.04 + 0.06 * (s!.confidence * score * 2 > 1 ? 1 : s!.confidence * score * 2));
        const exp = c04Exposure(rec.equity, 0, 0, price, desired, rules);
        checks.C04 = exp.result; qty = exp.qty; notional = exp.notional;
        if (exp.result.pass) {
          const reserved = Number((await q<{ v: string }>("SELECT coalesce(sum(d.proposed_notional),0) v FROM orders o JOIN decisions d ON d.id=o.decision_id WHERE o.side='buy' AND o.status NOT IN ('filled','canceled','expired','rejected')"))[0].v);
          checks.C05 = c05Cash(rec.cash, reserved, rec.buyingPower, rec.equity, notional, rules);
        }
      }
    }
    checks.C09 = integrity;
    const approved = ["C01", "C02", "C03", "C04", "C05", "C09"].every((k) => checks[k]?.pass);
    const dec = await q<{ id: number }>(
      "INSERT INTO decisions(signal_id,ticker,action,approved,checks,proposed_qty,proposed_notional,rule_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
      [signalId, ticker, approved ? "enter" : "reject", approved, JSON.stringify(checks), qty, notional, version]);
    outcomes.push({ ticker, approved, failed: Object.entries(checks).filter(([, v]) => !v.pass).map(([k, v]) => `${k}: ${v.reason}`) });
    if (!approved) continue;

    // 6) Alpaca paper order with idempotent client_order_id
    const cid = `al-${today}-${ticker}-${newsId}`;
    const rationale = `${s!.rationale}\n\nEvidence: ${s!.evidence.join(" | ")}\nRisks: ${s!.contradictory_evidence}\nSource: ${it.url}`;
    let lcId: number;
    try {
      lcId = (await q<{ id: number }>("INSERT INTO trade_lifecycles(symbol,news_event_id,signal_id,status,rationale) VALUES($1,$2,$3,'pending_entry',$4) RETURNING id",
        [ticker, newsId, signalId, rationale]))[0].id;
    } catch { continue; } // unique active-per-symbol index: duplicate prevented
    await q("INSERT INTO orders(client_order_id,decision_id,lifecycle_id,symbol,side,qty,status,reason) VALUES($1,$2,$3,$4,'buy',$5,'new_local',$6) ON CONFLICT DO NOTHING",
      [cid, dec[0].id, lcId, ticker, qty, "news entry"]);
    try {
      const o = await alpaca.submitOrder({ symbol: ticker, qty, side: "buy", client_order_id: cid });
      await q("UPDATE orders SET alpaca_order_id=$2,status=$3,submitted_at=$4 WHERE client_order_id=$1", [cid, o.id, o.status, o.submitted_at]);
      entriesToday++;
      await audit("trading", "order_submitted", { cid, ticker, qty, notional });
    } catch (e) {
      const existing = await alpaca.orderByClientId(cid).catch(() => null); // uncertain result: reconcile, don't resubmit
      if (existing) await q("UPDATE orders SET alpaca_order_id=$2,status=$3 WHERE client_order_id=$1", [cid, existing.id, existing.status]);
      else { await q("UPDATE orders SET status='rejected', reason=$2 WHERE client_order_id=$1", [cid, String(e).slice(0, 300)]); await q("UPDATE trade_lifecycles SET status='cancelled' WHERE id=$1", [lcId]); }
    }
  }
  await new Promise((r) => setTimeout(r, 4000));
  await reconcile();
  return { ruleVersion: version, newsSeen: items.length, signalsUsed, outcomes };
}
