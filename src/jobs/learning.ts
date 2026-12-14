import { q, audit } from "@/lib/db";
import { c07UpdateScore } from "@/lib/checks";

/**
 * E. Learning: closed trade → realised P&L → linked source → bounded, sample-size-aware score.
 * Outcome is attributed to the source as an association, not proof of causation (noted in history).
 */
export async function learningJob() {
  const closed = await q<{ id: number; realized_pl: string; source: string; symbol: string }>(
    `SELECT l.id, l.realized_pl, n.source, l.symbol FROM trade_lifecycles l JOIN news_events n ON n.id=l.news_event_id
     WHERE l.status='closed' AND NOT l.learned AND l.realized_pl IS NOT NULL ORDER BY l.exit_at`);
  const updates: unknown[] = [];
  for (const c of closed) {
    const pl = Number(c.realized_pl);
    const win = pl > 0;
    const cur = (await q<{ score: string; wins: number; losses: number }>(
      `INSERT INTO source_scores(source) VALUES($1) ON CONFLICT (source) DO UPDATE SET source=EXCLUDED.source RETURNING score, wins, losses`, [c.source]))[0];
    const wins = cur.wins + (win ? 1 : 0), losses = cur.losses + (win ? 0 : 1);
    const ns = c07UpdateScore(wins, losses);
    const hist = await q(`INSERT INTO source_score_history(source,lifecycle_id,old_score,new_score,realized_pl,note) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT (source,lifecycle_id) DO NOTHING RETURNING id`,
      [c.source, c.id, cur.score, ns, pl, `${c.symbol} ${win ? "win" : "loss"}; n=${wins + losses}. Association only; market moves may be unrelated to the news.`]);
    if (hist.length) await q("UPDATE source_scores SET score=$2, wins=$3, losses=$4, updated_at=now() WHERE source=$1", [c.source, ns, wins, losses]);
    await q("UPDATE trade_lifecycles SET learned=true WHERE id=$1", [c.id]);
    updates.push({ source: c.source, from: Number(cur.score), to: ns });
  }
  if (updates.length) await audit("learning", "scores_updated", updates);
  return { updates };
}
