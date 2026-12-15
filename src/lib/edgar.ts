import { trackUsage } from "./db";

/** SEC EDGAR 8-K current filings (official). SEC requires a descriptive User-Agent with contact. */
const UA = () => process.env.SEC_USER_AGENT || "AnchorlinePilot research-bot admin@example.com";
let tickerMap: Map<string, string> | null = null;

async function cikToTicker() {
  if (tickerMap) return tickerMap;
  const r = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": UA() }, signal: AbortSignal.timeout(15000) });
  const j = (await r.json()) as Record<string, { cik_str: number; ticker: string }>;
  tickerMap = new Map(Object.values(j).map((v) => [String(v.cik_str), v.ticker.toUpperCase()]));
  return tickerMap;
}

/** Latest 8-K filings via EDGAR Atom feed, mapped to tickers. */
export async function recentFilings() {
  const r = await fetch("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&count=100&output=atom",
    { headers: { "User-Agent": UA() }, signal: AbortSignal.timeout(15000) });
  await trackUsage("sec_edgar", { errors: r.ok ? 0 : 1 });
  if (!r.ok) return [];
  const xml = await r.text();
  const map = await cikToTicker();
  const out: { source: string; providerId: string; headline: string; summary: string; url: string; symbols: string[]; publishedAt: string }[] = [];
  for (const e of xml.split("<entry>").slice(1)) {
    const title = e.match(/<title>([^<]+)<\/title>/)?.[1] ?? "";
    const link = e.match(/<link[^>]+href="([^"]+)"/)?.[1] ?? "";
    const updated = e.match(/<updated>([^<]+)<\/updated>/)?.[1] ?? "";
    const id = e.match(/accession-number=([\d-]+)/)?.[1] ?? e.match(/<id>[^<]*?([\d]{10}-\d{2}-\d{6})/)?.[1] ?? link;
    const cik = title.match(/\((\d{6,10})\)/)?.[1]?.replace(/^0+/, "");
    const summary = (e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "").replace(/&lt;[^&]*&gt;|<[^>]+>/g, " ").replace(/&amp;/g, "&").trim();
    const ticker = cik ? map.get(cik) : undefined;
    if (!ticker || !link.startsWith("https://www.sec.gov/")) continue;
    out.push({ source: "sec-edgar", providerId: id, headline: title.replace(/&amp;/g, "&"), summary, url: link, symbols: [ticker], publishedAt: updated });
  }
  return out;
}
