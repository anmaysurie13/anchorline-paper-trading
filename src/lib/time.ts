/** Date helpers. Trading logic uses America/New_York; display uses Asia/Kolkata. */
export function nyDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function ist(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(d)) + " IST";
}
/** Nth trading day after `entryDate` (entry day = day 0) using an exchange calendar list (sorted YYYY-MM-DD). */
export function exitDeadline(entryDate: string, tradingDays: string[], n: number): string | null {
  const after = tradingDays.filter((d) => d > entryDate);
  return after[n - 1] ?? null;
}
/** Trading days held, counting days strictly after entry up to and including `today`. */
export function tradingDaysHeld(entryDate: string, today: string, tradingDays: string[]): number {
  return tradingDays.filter((d) => d > entryDate && d <= today).length;
}
export function addDays(date: string, n: number): string {
  const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
