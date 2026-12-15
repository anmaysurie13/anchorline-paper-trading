/** Emergency email commands, matched by exact keyword with no model call. */
export const COMMANDS = {
  STOP: { patch: { halt: true, entries_paused: true }, text: "HALT: no new entries; all open positions are being sold by the position monitor" },
  PAUSE: { patch: { entries_paused: true }, text: "new entries paused; open positions keep their normal exits" },
  RESUME: { patch: { halt: false, entries_paused: false }, text: "entries resumed under the current rules" },
} as const;
export type Command = keyof typeof COMMANDS;

/** Subject (ignoring Re:/Fwd:) or first non-empty body line must be exactly STOP, PAUSE or RESUME. */
export function commandKeyword(subject: string, body: string): Command | null {
  const clean = (s: string) => s.replace(/^\s*((re|fwd?):\s*)+/i, "").trim().replace(/[.!]+$/, "").toUpperCase();
  const first = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length) ?? "";
  for (const c of [clean(subject), clean(first)]) if (c in COMMANDS) return c as Command;
  return null;
}
