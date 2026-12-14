/**
 * Fetch the real text behind a news item so Gemini judges substance, not headlines.
 * Output is untrusted data (the Gemini prompt wraps it in <article> and ignores instructions inside).
 */
const UA = () => process.env.SEC_USER_AGENT || "AnchorlinePilot research-bot admin@example.com";

const strip = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#160;|&nbsp;/g, " ").replace(/&#8220;|&#8221;|&quot;/g, '"').replace(/&#8217;|&#8216;|&#39;/g, "'")
    .replace(/&#8212;|&#8211;/g, "-").replace(/&amp;/g, "&").replace(/&#\d+;/g, " ")
    .replace(/\s+/g, " ").trim();

async function get(url: string, headers: Record<string, string> = {}) {
  const r = await fetch(url, { headers: { "User-Agent": UA(), ...headers }, signal: AbortSignal.timeout(12000), redirect: "follow" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

/** 8-K item numbers from the EDGAR feed summary, e.g. ["2.02","9.01"]. */
export function filingItems(summary: string) {
  return [...new Set([...summary.matchAll(/Item\s+(\d\.\d{2})/gi)].map((m) => m[1]))];
}

/** Governance/administrative-only filings: no plausible 1-3 day upside catalyst. */
const ROUTINE = new Set(["5.02", "5.03", "5.04", "5.05", "5.07", "5.08", "9.01", "3.03"]);
export function routineOnly(items: string[]) {
  return items.length > 0 && items.every((i) => ROUTINE.has(i));
}

/** Main 8-K body from the "Item x.xx" section onward plus the first EX-99 exhibit (usually the press release). */
export async function filingText(indexUrl: string, max = 6000) {
  if (!indexUrl.startsWith("https://www.sec.gov/Archives/")) return "";
  const idx = (await get(indexUrl)).replace(/\n/g, " ");
  const base = "https://www.sec.gov";
  const rows = [...idx.matchAll(/<tr[^>]*>(.*?)<\/tr>/gi)].map((m) => m[1]);
  const doc = (type: RegExp) => {
    for (const r of rows) {
      const href = r.match(/href="(?:\/ix\?doc=)?(\/Archives\/[^"]+\.htm)"/i)?.[1];
      const cells = [...r.matchAll(/<td[^>]*>(.*?)<\/td>/gi)].map((c) => strip(c[1]));
      if (href && cells.some((c) => type.test(c))) return base + href;
    }
    return null;
  };
  const main = doc(/^8-K$/), ex = doc(/^EX-99(\.\d+)?$/);
  let text = "";
  if (main) { const t = strip(await get(main)); const at = t.search(/Item\s+\d\.\d{2}/i); text += (at >= 0 ? t.slice(at) : t).slice(0, Math.floor(max / 2)); }
  if (ex) text += "\n\n[Exhibit 99 press release] " + strip(await get(ex)).slice(0, max - text.length);
  return text.slice(0, max);
}

/** Best-effort article body: paragraph text only. Many publishers block bots; then the provider summary is used. */
export async function articleText(url: string, max = 5000) {
  const html = await get(url, { "User-Agent": "Mozilla/5.0 (compatible; AnchorlinePilot/1.0)", Accept: "text/html" });
  const paras = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => strip(m[1])).filter((p) => p.length > 60);
  return paras.join("\n").slice(0, max);
}
