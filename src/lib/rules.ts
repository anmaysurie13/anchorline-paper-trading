import { z } from "zod";
import { q } from "./db";

/** Pilot conditions. Email may change ONLY these keys, within these hard bounds. */
export const RulesSchema = z.object({
  max_position_pct: z.number().min(0.01).max(0.10),        // hard ceiling: case says 10%
  max_holding_trading_days: z.number().int().min(1).max(3), // hard ceiling: case says 3
  min_cash_buffer_pct: z.number().min(0.01).max(0.5),
  min_confidence: z.number().min(0.5).max(0.99),
  min_materiality: z.number().min(0.3).max(0.99),
  max_news_age_hours: z.number().min(1).max(72),
  max_new_entries_per_day: z.number().int().min(0).max(20),
  max_open_positions: z.number().int().min(1).max(20),
  blocked_symbols: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).max(200),
  allowed_symbols: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).max(500), // empty = any eligible US equity
  entries_paused: z.boolean(),
  pilot_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pilot_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  min_price: z.number().min(1).max(1000),
  halt: z.boolean(),                                         // STOP: no entries, monitor sells everything
  max_drawdown_pct: z.number().min(0.01).max(0.2),           // brake: equity below start*(1-x) pauses entries
});
export type Rules = z.infer<typeof RulesSchema>;

export const DEFAULT_RULES: Rules = {
  max_position_pct: 0.10,
  max_holding_trading_days: 3,
  min_cash_buffer_pct: 0.05,
  min_confidence: 0.65,
  min_materiality: 0.55,
  max_news_age_hours: 18,
  max_new_entries_per_day: 8,
  max_open_positions: 10,
  blocked_symbols: [],
  allowed_symbols: [],
  entries_paused: false,
  pilot_start: "2026-12-14",
  pilot_end: "2026-12-18",
  min_price: 5,
  halt: false,
  max_drawdown_pct: 0.05,
};

/** Hard safety facts that no rule change may alter. */
export const IMMUTABLE = { paper_only: true, long_only: true, no_margin: true } as const;

export async function activeRules(): Promise<{ version: number; rules: Rules }> {
  const rows = await q<{ version: number; rules: Rules }>(
    "SELECT version, rules FROM rule_versions WHERE is_active ORDER BY version DESC LIMIT 1"
  );
  if (rows.length) return { version: rows[0].version, rules: RulesSchema.parse({ ...DEFAULT_RULES, ...rows[0].rules }) };
  const ins = await q<{ version: number }>(
    "INSERT INTO rule_versions(rules,source) VALUES($1,'default') RETURNING version",
    [JSON.stringify(DEFAULT_RULES)]
  );
  return { version: ins[0].version, rules: DEFAULT_RULES };
}

/** Deterministic validation of a proposed patch. Returns merged rules or error list. */
export function validatePatch(current: Rules, patch: Record<string, unknown>) {
  const errors: string[] = [];
  const allowed = Object.keys(RulesSchema.shape);
  for (const k of Object.keys(patch)) if (!allowed.includes(k)) errors.push(`key not changeable: ${k}`);
  if (errors.length) return { ok: false as const, errors };
  const merged = RulesSchema.safeParse({ ...current, ...patch });
  if (!merged.success) return { ok: false as const, errors: merged.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  if (merged.data.pilot_start > merged.data.pilot_end) return { ok: false as const, errors: ["pilot_start after pilot_end"] };
  const changed = Object.keys(patch).filter((k) => JSON.stringify((current as never)[k]) !== JSON.stringify((merged.data as never)[k]));
  return { ok: true as const, rules: merged.data, changed };
}
