import { neon, NeonQueryFunction } from "@neondatabase/serverless";

let _sql: NeonQueryFunction<false, false> | null = null;
export function sql() {
  if (!_sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL not set");
    _sql = neon(url);
  }
  return _sql;
}

/** Parameterised query helper: q("select * from x where id=$1", [1]) */
export async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await sql().query(text, params)) as T[];
}

export async function audit(actor: string, event: string, data: unknown = {}) {
  await q("INSERT INTO audit_logs(actor,event,data) VALUES($1,$2,$3)", [actor, event, JSON.stringify(data)]);
}

export async function trackUsage(provider: string, d: { calls?: number; tokensIn?: number; tokensOut?: number; cost?: number; errors?: number }) {
  await q(
    `INSERT INTO api_usage(provider,calls,tokens_in,tokens_out,cost_usd,errors) VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT (day,provider) DO UPDATE SET calls=api_usage.calls+EXCLUDED.calls, tokens_in=api_usage.tokens_in+EXCLUDED.tokens_in,
     tokens_out=api_usage.tokens_out+EXCLUDED.tokens_out, cost_usd=api_usage.cost_usd+EXCLUDED.cost_usd, errors=api_usage.errors+EXCLUDED.errors`,
    [provider, d.calls ?? 1, d.tokensIn ?? 0, d.tokensOut ?? 0, d.cost ?? 0, d.errors ?? 0]
  ).catch(() => {});
}
