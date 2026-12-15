/** Dry-run evaluation: current news -> enrichment -> Gemini. No DB writes, no orders. Usage: npx tsx --env-file=.env.local scripts/eval-signals.ts [maxCalls] */
import { alpaca } from "../src/lib/alpaca";
import { recentFilings } from "../src/lib/edgar";
import { hostTrusted, sourceKey, issuerMatch } from "../src/lib/checks";
import { filingItems, routineOnly, filingText, articleText } from "../src/lib/fulltext";
import { proposeSignal } from "../src/lib/gemini";

(async () => {
  const max = Number(process.argv[2] ?? 12);
  const news = await alpaca.news(new Date(Date.now() - 18 * 3600_000).toISOString(), 50);
  const items = [
    ...(await recentFilings()),
    ...news.filter((n) => n.symbols.length > 0 && n.symbols.length <= 3).map((n) => ({ source: sourceKey(n.url), headline: n.headline, summary: n.summary, url: n.url, symbols: n.symbols, publishedAt: n.created_at })),
  ].filter((i) => hostTrusted(i.url));
  let calls = 0, routine = 0, noIssuer = 0;
  for (const it of items) {
    if (calls >= max) break;
    if (it.source === "sec-edgar" && routineOnly(filingItems(it.summary))) { routine++; continue; }
    let asset = null;
    for (const s of it.symbols) { const a = await alpaca.asset(s); if (a?.tradable && a.class === "us_equity" && issuerMatch(a.name, `${it.headline} ${it.summary}`)) { asset = a; break; } }
    if (!asset) { noIssuer++; continue; }
    const body = await (it.source === "sec-edgar" ? filingText(it.url) : articleText(it.url)).catch((e) => `ERR ${e}`);
    const summary = body.startsWith("ERR") ? it.summary : `${it.summary}\n\n${body}`;
    calls++;
    const r = await proposeSignal({ ...it, symbols: [asset.symbol], summary, sourceScore: 0.5, issuerName: asset.name });
    const s = r.parsed; console.log("model used:", r.model);
    console.log(`\n${s?.direction} c=${s?.confidence} m=${s?.materiality} ${asset.symbol} [${it.source}] text=${body.startsWith("ERR") ? body.slice(0, 40) : body.length + "ch"}\n  ${it.headline.slice(0, 110)}\n  -> ${s?.rationale?.slice(0, 260)}`);
  }
  console.log(`\nitems=${items.length} gemini_calls=${calls} routine_skipped=${routine} issuer_mismatch=${noIssuer}`);
  process.exit(0);
})();
