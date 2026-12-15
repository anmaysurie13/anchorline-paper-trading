"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DemoEvent } from "@/lib/demo";

const CHECKS: [string, string][] = [
  ["C01", "News validity"], ["C02", "Signal quality"], ["C03", "Eligibility"], ["C04", "10% exposure"], ["C05", "Positive cash"],
  ["C06", "3-day exit"], ["C07", "Learning"], ["C08", "Email auth"], ["C09", "Integrity"],
];
const KIND: Record<string, string> = { news: "NEWS", gate: "GATE", order: "ORDER", monitor: "MONITOR", exit: "EXIT", email: "EMAIL", learning: "LEARN", report: "REPORT", info: "INFO" };
const VERDICT: Record<string, string> = {
  approved: "bg-up/15 text-up", applied: "bg-up/15 text-up", exit: "bg-accent/15 text-accent", hold: "bg-white/10 text-ink/80",
  rejected: "bg-down/15 text-down", refused: "bg-down/15 text-down", ignored: "bg-white/10 text-muted",
};
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const DAY = ["Mon 14 Dec", "Tue 15 Dec", "Wed 16 Dec"];

export default function DemoPlayer({ events }: { events: DemoEvent[] }) {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const feed = useRef<HTMLOListElement>(null);
  const e = events[i];
  const last = events.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (i >= last) { setPlaying(false); return; }
    const t = setTimeout(() => setI((x) => Math.min(last, x + 1)), 1700 / speed);
    return () => clearTimeout(t);
  }, [playing, i, speed, last]);
  useEffect(() => { feed.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [i]);

  const tally = useMemo(() => {
    const seen = events.slice(0, i + 1);
    return {
      news: seen.filter((x) => x.kind === "news").length,
      approved: seen.filter((x) => x.kind === "gate" && x.verdict === "approved").length,
      rejected: seen.filter((x) => x.kind === "gate" && x.verdict === "rejected").length,
      exits: seen.filter((x) => x.kind === "exit").length,
    };
  }, [events, i]);
  const ret = ((e.equity - 100_000) / 100_000) * 100;

  return (
    <div className="space-y-4">
      <div role="note" className="rounded-lg border border-accent/40 bg-accent/10 p-3 text-sm">
        <b className="text-accent">SIMULATION.</b> Fictional companies, headlines, prices and Gemini outputs, replayed over three pilot days.
        Every check result is computed live by the <b>same decision code</b> the production agent uses (C01–C09, evidence-quote check, email authentication,
        rule validation, STOP/PAUSE/RESUME, learning score). Nothing here touches Alpaca, Gemini, Gmail or the live database.
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel p-3">
        <button onClick={() => { if (i >= last) { setI(0); setPlaying(true); } else setPlaying((p) => !p); }} className="rounded bg-accent px-4 py-1.5 text-sm font-bold text-[#07111f]" aria-label={playing ? "Pause" : "Play"}>
          {playing ? "❚❚ Pause" : i >= last ? "↻ Replay" : "▶ Play"}
        </button>
        <button onClick={() => { setPlaying(false); setI((x) => Math.max(0, x - 1)); }} className="rounded border border-line px-3 py-1.5 text-sm" aria-label="Previous step">◀</button>
        <button onClick={() => { setPlaying(false); setI((x) => Math.min(last, x + 1)); }} className="rounded border border-line px-3 py-1.5 text-sm" aria-label="Next step">▶</button>
        <button onClick={() => { setPlaying(false); setI(0); }} className="rounded border border-line px-3 py-1.5 text-sm">Restart</button>
        <label className="ml-2 text-xs text-muted">Speed{" "}
          <select value={speed} onChange={(x) => setSpeed(Number(x.target.value))} className="rounded border border-line bg-panel2 px-1 py-1 text-ink">
            {[0.5, 1, 2, 4].map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </label>
        <input type="range" min={0} max={last} value={i} onChange={(x) => { setPlaying(false); setI(Number(x.target.value)); }}
          className="mx-2 min-w-40 flex-1 accent-[#f5b301]" aria-label="Timeline position" />
        <span className="num text-xs text-muted">{i + 1}/{events.length}</span>
      </div>

      <div className="grid gap-3 md:grid-cols-6">
        {[
          ["Sim day", `${DAY[e.day]} ${e.time} ET`, ""], ["Equity", usd(e.equity), ret >= 0 ? "text-up" : "text-down"], ["Cash", usd(e.cash), ""],
          ["Realised P&L", usd(e.realized), e.realized >= 0 ? "text-up" : "text-down"],
          ["Rules", `v${e.rulesVersion} · cap ${(e.maxPositionPct * 100).toFixed(0)}%`, ""], ["Mode", e.paused ? "PAUSED" : "ACTIVE", e.paused ? "text-accent" : "text-up"],
        ].map(([l, v, c]) => (
          <div key={l} className="rounded-lg border border-line bg-panel p-3">
            <div className="text-[11px] uppercase tracking-wider text-muted">{l}</div>
            <div className={`num mt-1 text-base font-semibold ${c}`}>{v}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <section className="rounded-lg border border-line bg-panel lg:col-span-2">
          <h2 className="border-b border-line px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Event log</h2>
          <ol ref={feed} className="max-h-[560px] overflow-y-auto p-2 text-sm">
            {events.map((x, k) => (
              <li key={x.id} data-i={k}>
                <button onClick={() => { setPlaying(false); setI(k); }}
                  className={`flex w-full items-start gap-2 rounded px-2 py-1.5 text-left ${k === i ? "bg-accent/15 ring-1 ring-accent/50" : k < i ? "opacity-80 hover:bg-white/5" : "opacity-35 hover:opacity-60"}`}>
                  <span className="num w-20 shrink-0 text-[11px] text-muted">D{x.day + 1} {x.time}</span>
                  <span className="w-16 shrink-0 text-[10px] font-bold tracking-wider text-muted">{KIND[x.kind]}</span>
                  <span className="flex-1">{x.title}</span>
                  {x.verdict && <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${VERDICT[x.verdict]}`}>{x.verdict}</span>}
                </button>
              </li>
            ))}
          </ol>
        </section>

        <div className="space-y-4 lg:col-span-3">
          <section className="rounded-lg border border-line bg-panel p-4" aria-live="polite">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold tracking-wider text-muted">{KIND[e.kind]} · {DAY[e.day]} {e.time} ET</span>
              {e.verdict && <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${VERDICT[e.verdict]}`}>{e.verdict}</span>}
            </div>
            <h3 className="mt-1 text-lg font-semibold">{e.title}</h3>
            <p className="mt-1 text-sm text-ink/80">{e.detail}</p>
            {e.gemini && (
              <div className="mt-3 rounded-md border border-line bg-panel2 p-3 text-sm">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-accent">Gemini proposal (simulated output) · code decides</div>
                <div className="num mt-1 text-xs">direction <b>{e.gemini.direction}</b> · confidence {e.gemini.confidence} · materiality {e.gemini.materiality}</div>
                <p className="mt-1 text-ink/80">{e.gemini.rationale}</p>
                {e.gemini.evidence.length > 0 && <p className="mt-1 text-xs text-muted">Quoted evidence: “{e.gemini.evidence.join("” · “")}”</p>}
              </div>
            )}
            {e.checks && (
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {CHECKS.filter(([id]) => e.checks![id]).map(([id, name]) => {
                  const c = e.checks![id];
                  return (
                    <div key={id} className={`rounded-md border p-2 ${c.pass ? "border-up/40 bg-up/5" : "border-down/50 bg-down/10"}`}>
                      <div className="flex items-center justify-between text-xs font-bold"><span className="num text-accent">{id}</span><span className={c.pass ? "text-up" : "text-down"}>{c.pass ? "PASS" : "FAIL"}</span></div>
                      <div className="text-[11px] text-muted">{name}</div>
                      <div className="mt-1 text-xs leading-snug">{c.reason}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-line bg-panel p-4">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Simulated holdings</h2>
            {e.positions.length ? (
              <table className="mt-2 w-full text-sm">
                <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted"><th className="py-1">Stock</th><th>Qty</th><th>Avg</th><th>Last</th><th>P&L</th><th>Weight</th><th>Held</th></tr></thead>
                <tbody>{e.positions.map((p) => {
                  const pl = (p.price - p.avg) * p.qty;
                  return (
                    <tr key={p.symbol} className="border-t border-line/60">
                      <td className="py-1.5"><b>{p.symbol}</b> <span className="text-xs text-muted">{p.name}</span></td>
                      <td className="num">{p.qty}</td><td className="num">${p.avg.toFixed(2)}</td><td className="num">${p.price.toFixed(2)}</td>
                      <td className={`num ${pl >= 0 ? "text-up" : "text-down"}`}>{pl >= 0 ? "▲" : "▼"} {usd(Math.abs(pl))}</td>
                      <td className="num">{((p.qty * p.price) / e.equity * 100).toFixed(1)}%</td>
                      <td className="num">{e.day - p.day}/3 days</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            ) : <p className="mt-2 text-sm italic text-muted">No open positions.</p>}
            {Object.keys(e.scores).length > 0 && (
              <p className="mt-3 text-xs text-muted">Source scores (C07): {Object.entries(e.scores).map(([s, v]) => `${s} ${v.toFixed(3)}`).join(" · ")}</p>
            )}
            <p className="mt-3 text-xs text-muted">So far: {tally.news} news items · {tally.approved} approved · {tally.rejected} rejected · {tally.exits} exits</p>
          </section>
        </div>
      </div>
    </div>
  );
}
