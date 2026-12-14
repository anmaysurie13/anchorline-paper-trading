import { trackUsage } from "./db";

/** PAPER-ONLY allowlist. The live endpoint (api.alpaca.markets) is never permitted. */
const TRADING = "https://paper-api.alpaca.markets";
const DATA = "https://data.alpaca.markets";
const ALLOWED_HOSTS = new Set(["paper-api.alpaca.markets", "data.alpaca.markets"]);

function headers() {
  const id = process.env.ALPACA_KEY_ID, secret = process.env.ALPACA_SECRET_KEY;
  if (!id || !secret) throw new Error("Alpaca keys not set");
  return { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret, "Content-Type": "application/json" };
}

export class AlpacaError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function call<T>(base: string, path: string, init: RequestInit = {}, retries = 2): Promise<T> {
  const url = new URL(path, base);
  if (!ALLOWED_HOSTS.has(url.host)) throw new Error(`Blocked non-paper Alpaca host ${url.host}`);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, headers: headers(), signal: AbortSignal.timeout(15000) });
      await trackUsage("alpaca", { errors: res.ok ? 0 : 1 });
      if (res.status === 429 || res.status >= 500) throw new AlpacaError(res.status, await res.text());
      if (!res.ok) { const t = await res.text(); throw Object.assign(new AlpacaError(res.status, t), { noRetry: true }); }
      return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
    } catch (e) {
      if ((e as { noRetry?: boolean }).noRetry || attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

export type Account = { equity: string; cash: string; buying_power: string; long_market_value: string; status: string; trading_blocked: boolean; account_blocked: boolean; multiplier: string };
export type Position = { symbol: string; qty: string; avg_entry_price: string; market_value: string; unrealized_pl: string; current_price: string };
export type Order = { id: string; client_order_id: string; symbol: string; side: "buy" | "sell"; qty: string; filled_qty: string; filled_avg_price: string | null; status: string; submitted_at: string; filled_at: string | null };
export type Asset = { symbol: string; name: string; tradable: boolean; status: string; fractionable: boolean; exchange: string; class: string };
export type Clock = { is_open: boolean; next_open: string; next_close: string; timestamp: string };
export type CalDay = { date: string; open: string; close: string };
export type NewsItem = { id: number; headline: string; summary: string; url: string; symbols: string[]; source: string; created_at: string; updated_at: string; author: string };
export type FillActivity = { id: string; order_id: string; symbol: string; side: string; qty: string; price: string; transaction_time: string };

export const alpaca = {
  account: () => call<Account>(TRADING, "/v2/account"),
  positions: () => call<Position[]>(TRADING, "/v2/positions"),
  orders: (status = "all", after?: string) =>
    call<Order[]>(TRADING, `/v2/orders?status=${status}&limit=500&direction=desc${after ? `&after=${encodeURIComponent(after)}` : ""}`),
  orderByClientId: (cid: string) =>
    call<Order>(TRADING, `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(cid)}`).catch((e) => {
      if (e instanceof AlpacaError && e.status === 404) return null; throw e;
    }),
  asset: (sym: string) => call<Asset>(TRADING, `/v2/assets/${encodeURIComponent(sym)}`).catch(() => null),
  clock: () => call<Clock>(TRADING, "/v2/clock"),
  calendar: (start: string, end: string) => call<CalDay[]>(TRADING, `/v2/calendar?start=${start}&end=${end}`),
  fills: (after: string) => call<FillActivity[]>(TRADING, `/v2/account/activities/FILL?after=${encodeURIComponent(after)}&direction=asc&page_size=100`),
  /** Market order, whole shares, day TIF. client_order_id makes retries idempotent. */
  submitOrder: (o: { symbol: string; qty: number; side: "buy" | "sell"; client_order_id: string }) =>
    call<Order>(TRADING, "/v2/orders", {
      method: "POST",
      body: JSON.stringify({ ...o, qty: String(o.qty), type: "market", time_in_force: "day" }),
    }, 0),
  cancelOrder: (id: string) => call<void>(TRADING, `/v2/orders/${id}`, { method: "DELETE" }),
  latestTrade: async (sym: string) =>
    (await call<{ trade: { p: number; t: string } }>(DATA, `/v2/stocks/${encodeURIComponent(sym)}/trades/latest?feed=iex`)).trade,
  news: (startIso: string, limit = 50) =>
    call<{ news: NewsItem[] }>(DATA, `/v1beta1/news?start=${encodeURIComponent(startIso)}&limit=${limit}&sort=desc&include_content=false`).then((r) => r.news),
};
