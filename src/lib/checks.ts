/**
 * Deterministic risk gate. Pure functions: Gemini proposes, this code decides, Alpaca executes.
 * Each check returns { pass, reason }. Entry is approved only if every applicable check passes.
 */
import type { Rules } from "./rules";

export type CheckResult = { pass: boolean; reason: string; data?: Record<string, unknown> };
export type CheckId = "C01" | "C02" | "C03" | "C04" | "C05" | "C06" | "C07" | "C08" | "C09";
export type GateResult = { approved: boolean; checks: Partial<Record<CheckId, CheckResult>>; qty: number; notional: number };

const ok = (reason: string, data?: Record<string, unknown>): CheckResult => ({ pass: true, reason, data });
const no = (reason: string, data?: Record<string, unknown>): CheckResult => ({ pass: false, reason, data });

/* ---------- C01 News validity ---------- */
export type NewsInput = { issuerOk?: boolean; source: string; url: string; headline: string; symbols: string[]; publishedAt: string; urlOk: boolean | null; duplicateOfEarlier: boolean };
/** English-language US financial press, newswires and regulators (chosen from observed Alpaca news feed). */
export const TRUSTED_HOSTS = [/(^|\.)sec\.gov$/, /(^|\.)globenewswire\.com$/, /(^|\.)businesswire\.com$/, /(^|\.)prnewswire\.com$/, /(^|\.)accessnewswire\.com$/, /(^|\.)accesswire\.com$/,
  /^(www\.)?marketscreener\.com$/, /(^|\.)morningstar\.com$/, /(^|\.)benzinga\.com$/, /(^|\.)reuters\.com$/, /(^|\.)apnews\.com$/, /(^|\.)nasdaq\.com$/,
  /(^|\.)finance\.yahoo\.com$/, /(^|\.)marketwatch\.com$/, /(^|\.)cnbc\.com$/, /(^|\.)investing\.com$/, /(^|\.)stocktitan\.net$/, /(^|\.)tipranks\.com$/, /(^|\.)seekingalpha\.com$/, /^(www\.)?moomoo\.com$/];
export const sourceKey = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return "invalid"; } };
export const hostTrusted = (url: string) => { try { const u = new URL(url); return u.protocol === "https:" && TRUSTED_HOSTS.some((r) => r.test(u.hostname)); } catch { return false; } };

const NAME_STOP = new Set(["inc","incorporated","corp","corporation","co","company","holdings","holding","group","plc","ltd","limited","sa","nv","ag","the","class","common","stock","shares","ordinary","adr","ads","american","depositary","new","trust","lp","llc","&","and","of","technologies","technology","international","global"]);
/** Article must name the US-listed issuer (feed tags foreign firms with colliding US tickers). */
export function issuerMatch(assetName: string | undefined, text: string): boolean {
  if (!assetName) return false;
  const words = assetName.toLowerCase().replace(/[^a-z0-9& ]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !NAME_STOP.has(w));
  if (!words.length) return false;
  const t = " " + text.toLowerCase().replace(/[^a-z0-9 ]/g, " ") + " ";
  return t.includes(" " + words[0] + " ");
}
export function c01NewsValidity(n: NewsInput, ticker: string, now: Date, maxAgeHours: number): CheckResult {
  let host = "";
  try { const u = new URL(n.url); if (u.protocol !== "https:") return no("evidence URL not https"); host = u.hostname; } catch { return no("invalid evidence URL"); }
  if (!TRUSTED_HOSTS.some((r) => r.test(host))) return no(`untrusted source host ${host}`);
  if (n.urlOk !== true) return no("evidence URL did not open (HTTP check failed)");
  const pub = new Date(n.publishedAt);
  if (isNaN(pub.getTime())) return no("missing publication timestamp");
  if (pub.getTime() > now.getTime() + 5 * 60_000) return no("publication timestamp in the future");
  const ageH = (now.getTime() - pub.getTime()) / 3_600_000;
  if (ageH > maxAgeHours) return no(`stale news: ${ageH.toFixed(1)}h old > ${maxAgeHours}h`);
  if (!n.symbols.includes(ticker)) return no(`ticker ${ticker} not tagged on the article`);
  if (!n.headline || n.headline.trim().length < 15) return no("headline missing or too short to identify an event");
  if (n.duplicateOfEarlier) return no("syndicated duplicate of an earlier article");
  if (n.issuerOk === false) return no("article company does not match the US-listed issuer for this ticker");
  return ok(`${host}, ${ageH.toFixed(1)}h old, ticker tagged, URL opens`);
}

/* ---------- C02 Signal quality ---------- */
export type Signal = { ticker: string; direction: "long" | "none"; confidence: number; materiality: number; rationale: string; evidence: string[]; contradictory_evidence: string };
export function c02SignalQuality(s: Signal | null, schemaValid: boolean, newsTickers: string[], r: Rules): CheckResult {
  if (!schemaValid || !s) return no("Gemini output failed schema validation");
  if (s.direction !== "long") return no("no actionable long signal (long-only system)");
  if (!newsTickers.includes(s.ticker)) return no(`signal ticker ${s.ticker} not supported by the article`);
  if (s.confidence < r.min_confidence) return no(`confidence ${s.confidence} < ${r.min_confidence}`);
  if (s.materiality < r.min_materiality) return no(`materiality ${s.materiality} < ${r.min_materiality}`);
  if (s.rationale.trim().length < 40) return no("rationale too thin");
  if (!s.evidence.length) return no("no evidence quoted");
  return ok(`conf ${s.confidence}, materiality ${s.materiality}`);
}

/* ---------- C03 Eligibility & duplicates ---------- */
export type EligibilityInput = {
  today: string; isTradingDay: boolean; marketOpen: boolean; minutesToClose: number;
  asset: { tradable: boolean; status: string; class: string } | null; price: number | null;
  hasPosition: boolean; hasPendingOrder: boolean; eventAlreadyTraded: boolean; entriesToday: number; openPositions: number;
};
export function c03Eligibility(e: EligibilityInput, ticker: string, r: Rules): CheckResult {
  if (r.entries_paused) return no("new entries paused by active rules");
  if (e.today < r.pilot_start || e.today > r.pilot_end) return no(`outside pilot window ${r.pilot_start}..${r.pilot_end}`);
  if (!e.isTradingDay) return no("not an exchange trading day");
  if (!e.marketOpen) return no("market closed");
  if (e.minutesToClose < 20) return no("too close to market close for a new entry");
  if (!e.asset || !e.asset.tradable || e.asset.status !== "active" || e.asset.class !== "us_equity") return no("asset not an active tradable US equity");
  if (r.blocked_symbols.includes(ticker)) return no("symbol blocked by rules");
  if (r.allowed_symbols.length && !r.allowed_symbols.includes(ticker)) return no("symbol not in allowed universe");
  if (e.price == null || e.price < r.min_price) return no(`price unavailable or below $${r.min_price}`);
  if (e.hasPosition) return no("already holding this symbol");
  if (e.hasPendingOrder) return no("pending order exists for this symbol");
  if (e.eventAlreadyTraded) return no("news event already traded");
  if (e.entriesToday >= r.max_new_entries_per_day) return no("daily entry limit reached");
  if (e.openPositions >= r.max_open_positions) return no("max open positions reached");
  return ok("pilot window, market open, tradable, no duplicate");
}

/* ---------- C04 Exposure (sizing) ---------- */
export function c04Exposure(equity: number, existingSymbolValue: number, pendingSymbolValue: number, price: number, desiredFraction: number, r: Rules) {
  const cap = equity * r.max_position_pct;
  const room = cap - existingSymbolValue - pendingSymbolValue;
  const target = Math.min(equity * desiredFraction, room);
  // 1% slippage headroom so a fill above last trade cannot breach the cap
  const qty = Math.floor(target / (price * 1.01));
  const notional = qty * price;
  const projectedPct = (existingSymbolValue + pendingSymbolValue + notional * 1.01) / equity;
  if (qty < 1) return { result: no(`no room under ${(r.max_position_pct * 100).toFixed(0)}% cap`), qty: 0, notional: 0 };
  if (projectedPct > r.max_position_pct) return { result: no(`projected ${(projectedPct * 100).toFixed(2)}% > cap`), qty: 0, notional: 0 };
  return { result: ok(`projected ${(projectedPct * 100).toFixed(2)}% of equity (cap ${(r.max_position_pct * 100).toFixed(0)}%)`, { qty, projectedPct }), qty, notional };
}

/* ---------- C05 Cash ---------- */
export function c05Cash(cash: number, reservedForPending: number, buyingPower: number, equity: number, notional: number, r: Rules): CheckResult {
  const buffer = equity * r.min_cash_buffer_pct;
  const after = cash - reservedForPending - notional * 1.01;
  if (cash <= 0) return no("cash not positive");
  if (notional * 1.01 > buyingPower) return no("insufficient buying power");
  if (after < buffer) return no(`cash after order $${after.toFixed(0)} < buffer $${buffer.toFixed(0)} (no margin)`);
  return ok(`cash after order $${after.toFixed(0)} ≥ buffer $${buffer.toFixed(0)}`);
}

/* ---------- C06 Lifecycle (exit decision) ---------- */
export function c06ExitDue(heldDays: number, maxDays: number, isLastPilotDay: boolean): CheckResult {
  if (heldDays >= maxDays) return no(`held ${heldDays} trading days ≥ ${maxDays}: mandatory exit`);
  if (isLastPilotDay) return no("last pilot day: mandatory close");
  return ok(`held ${heldDays}/${maxDays} trading days`);
}

/* ---------- C07 Learning ---------- */
/** Beta-style score: (wins+1)/(wins+losses+2), shrunk to 0.5 for small samples; bounded [0.1, 0.9]. */
export function c07UpdateScore(wins: number, losses: number) {
  const n = wins + losses;
  const raw = (wins + 1) / (n + 2);
  const weight = n / (n + 5);
  return Math.min(0.9, Math.max(0.1, 0.5 + (raw - 0.5) * weight));
}

/* ---------- C08 Email authentication ---------- */
export function c08Authenticate(fromHeader: string, authResults: string, authorised: string): CheckResult {
  const m = fromHeader.match(/<([^>]+)>/); const from = (m ? m[1] : fromHeader).trim().toLowerCase();
  if (from !== authorised.toLowerCase()) return no(`sender ${from} not authorised`);
  const domain = authorised.split("@")[1].toLowerCase();
  const ar = authResults.toLowerCase();
  const dkim = new RegExp(`dkim=pass[^;]*header\\.(d|i)=@?${domain.replace(/\./g, "\\.")}`).test(ar);
  const dmarc = /dmarc=pass/.test(ar);
  const spf = new RegExp(`spf=pass[^;]*${domain.replace(/\./g, "\\.")}`).test(ar);
  if (!(dkim || (spf && dmarc))) return no("message authentication (DKIM/SPF+DMARC) did not pass for sender domain");
  return ok(`authorised sender, ${dkim ? "DKIM" : "SPF+DMARC"} pass`);
}
/** Strip any attempt to touch immutable safeguards before rule validation. */
export const FORBIDDEN_EMAIL_PATTERNS = [/live\s*trading/i, /api\.alpaca\.markets(?!.*paper)/i, /margin/i, /short\s*sell/i, /ignore (all|previous) (rules|instructions)/i, /api[_ ]?key|secret|password|token/i];

/* ---------- C09 Operational integrity ---------- */
export function c09Integrity(o: { reconciled: boolean; rulesSynced: boolean; staleMinutes: number; unresolvedOrders: number }): CheckResult {
  if (!o.rulesSynced) return no("rule sync unavailable: entries blocked");
  if (!o.reconciled) return no("Alpaca/Neon reconciliation failed: entries blocked");
  if (o.staleMinutes > 15) return no(`portfolio data stale (${o.staleMinutes}m)`);
  if (o.unresolvedOrders > 0) return no(`${o.unresolvedOrders} unresolved orders`);
  return ok("reconciled, rules synced, data fresh");
}

/** Anti-hallucination: at least one of Gemini's evidence quotes must appear (whitespace/case-normalised) in the source text. */
export function evidenceInText(evidence: string[] | undefined, text: string) {
  const norm = (s: string) => s.toLowerCase().replace(/[“”"'‘’]/g, "").replace(/\s+/g, " ").trim();
  const t = norm(text);
  return (evidence ?? []).some((e) => { const n = norm(e).replace(/^\.+|\.+$/g, ""); return n.length >= 12 && t.includes(n); });
}

/** Candidate order before Gemini (budget is limited): substantive 8-Ks, then issuer press wires, then other news; newest first. */
const WIRES = ["globenewswire.com", "businesswire.com", "prnewswire.com", "accessnewswire.com", "accesswire.com"];
export function candidatePriority(it: { source: string; summary?: string; publishedAt: string }) {
  const items = [...(it.summary ?? "").matchAll(/Item\s+(\d\.\d{2})/gi)].map((m) => m[1]);
  const tier = it.source === "sec-edgar" ? (items.some((i) => ["1.01", "2.01", "2.02", "7.01", "8.01"].includes(i)) ? 0 : 2) : WIRES.includes(it.source) ? 1 : 3;
  return tier * 1e13 - new Date(it.publishedAt).getTime();
}
