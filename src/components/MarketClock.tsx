"use client";
import { useEffect, useState } from "react";

function parts(d: Date, tz: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(d);
}
/** Regular US session by NY clock (holidays are handled by the jobs via Alpaca's calendar). */
function session(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  const m = Number(p.hour) * 60 + Number(p.minute);
  if (["Sat", "Sun"].includes(p.weekday)) return { label: "MARKET CLOSED", tone: "closed" };
  if (m >= 570 && m < 960) return { label: "MARKET OPEN", tone: "open" };
  if (m >= 240 && m < 570) return { label: "PRE-MARKET", tone: "pre" };
  return { label: "MARKET CLOSED", tone: "closed" };
}

export default function MarketClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  if (!now) return <div className="h-6" />;
  const s = session(now);
  const color = s.tone === "open" ? "text-up border-up/40 bg-up/10" : s.tone === "pre" ? "text-accent border-accent/40 bg-accent/10" : "text-down border-down/40 bg-down/10";
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs" aria-live="off">
      <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-semibold tracking-wider ${color}`}>
        <span className={`h-1.5 w-1.5 rounded-full bg-current ${s.tone === "open" ? "live-dot" : ""}`} />{s.label}
      </span>
      <span className="text-muted">NEW YORK <span className="num text-ink">{parts(now, "America/New_York")}</span></span>
      <span className="text-muted">MUMBAI/IST <span className="num text-ink">{parts(now, "Asia/Kolkata")}</span></span>
    </div>
  );
}
