import { q, audit } from "@/lib/db";
import { listInbox, enqueue, flushOutbox } from "@/lib/gmail";
import { c08Authenticate, FORBIDDEN_EMAIL_PATTERNS } from "@/lib/checks";
import { parseInstruction } from "@/lib/gemini";
import { activeRules, validatePatch } from "@/lib/rules";
import { ist } from "@/lib/time";
import { COMMANDS, commandKeyword, type Command } from "@/lib/commands";

export const AUTHORISED = () => (process.env.AUTHORISED_SENDER || "squad_1@pg27.mesaschool.co").toLowerCase();
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** B. Email: poll → authenticate → dedupe → Gemini parse → deterministic validate → versioned rules → ack. */
export async function processEmail() {
  const msgs = await listInbox(7);
  const results: unknown[] = [];
  for (const m of msgs.sort((a, b) => a.date.localeCompare(b.date))) {
    const claim = await q("INSERT INTO email_events(gmail_id,from_addr,subject,received_at,status) VALUES($1,$2,$3,$4,'processing') ON CONFLICT (gmail_id) DO NOTHING RETURNING id",
      [m.id, m.from.slice(0, 300), m.subject.slice(0, 300), m.date]);
    if (!claim.length) continue; // dedupe
    const auth = c08Authenticate(m.from, m.authResults, AUTHORISED());
    if (!auth.pass) {
      await q("UPDATE email_events SET auth_pass=false, auth_detail=$2, status='ignored' WHERE gmail_id=$1", [m.id, auth.reason]);
      results.push({ id: m.id, status: "ignored", reason: auth.reason });
      continue; // never reply to unauthenticated senders
    }
    // Emergency commands: exact keyword in the subject (or first body line), handled by code with no model call.
    const cmd = commandKeyword(m.subject, m.body);
    if (cmd) { results.push(await applyCommand(cmd, m, auth.reason)); continue; }
    const forbidden = FORBIDDEN_EMAIL_PATTERNS.filter((p) => p.test(m.body + " " + m.subject)).map(String);
    const { version, rules } = await activeRules();
    let parsed;
    try { parsed = await parseInstruction(`Subject: ${m.subject}\n\n${m.body}`, rules); }
    catch (e) { await q("UPDATE email_events SET auth_pass=true, auth_detail=$2, status='error', detail=$3 WHERE gmail_id=$1", [m.id, auth.reason, "Gemini parse failed: " + String(e).slice(0, 300)]);
      await q("DELETE FROM email_events WHERE gmail_id=$1", [m.id]); // allow retry next poll
      throw e; }
    if (forbidden.length && (!parsed || !parsed.is_rule_change || !parsed.changes.length)) {
      const why = "request touches immutable safeguards (paper-only, long-only/no margin, credentials) or tries to override rules";
      await q("UPDATE email_events SET auth_pass=true, auth_detail=$2, status='rejected', parsed=$3, detail=$4 WHERE gmail_id=$1", [m.id, auth.reason, JSON.stringify(parsed), why]);
      await audit("email", "malicious_instruction_refused", { id: m.id, patterns: forbidden });
      await enqueue(`ack:${m.id}`, AUTHORISED(), `Re: ${m.subject} — refused`, `<p>Your email received ${ist(m.date)} was <b>refused</b>: ${why}. No credentials are ever sent by email. Active rules remain v${version}.</p>`);
      results.push({ id: m.id, status: "rejected", reason: why });
      continue;
    }
    if (!parsed || !parsed.is_rule_change || !parsed.changes.length) {
      await q("UPDATE email_events SET auth_pass=true, auth_detail=$2, status='no_rule_change', parsed=$3, detail=$4 WHERE gmail_id=$1", [m.id, auth.reason, JSON.stringify(parsed), parsed?.summary ?? "unparseable"]);
      await enqueue(`ack:${m.id}`, AUTHORISED(), `Re: ${m.subject}`, `<p>Received your email at ${ist(m.date)}. No change to pilot conditions was identified, so active rules (v${version}) remain unchanged.</p><p>Interpretation: ${esc(parsed?.summary ?? "could not be interpreted")}</p>`);
      continue;
    }
    const patch: Record<string, unknown> = {};
    const parseErrors: string[] = [];
    for (const c of parsed.changes) { try { patch[c.key] = JSON.parse(c.value_json); } catch { parseErrors.push(`bad value for ${c.key}`); } }
    const v = parseErrors.length ? { ok: false as const, errors: parseErrors } : validatePatch(rules, patch);
    // Forbidden requests (live trading, margin, secrets, "ignore rules") are refused; valid in-bounds changes in the same email still apply.
    const refusedNote = forbidden.length ? `<p><b>Refused:</b> part of the email asked to change immutable safeguards (paper-only, long-only/no margin, credentials). That part was not applied.</p>` : "";
    if (!v.ok) {
      const errs = [...v.errors, ...(forbidden.length ? ["request touches immutable safeguards (paper-only, no margin/shorting, secrets)"] : [])];
      await q("UPDATE email_events SET auth_pass=true, auth_detail=$2, status='rejected', parsed=$3, detail=$4 WHERE gmail_id=$1", [m.id, auth.reason, JSON.stringify(parsed), errs.join("; ")]);
      await enqueue(`ack:${m.id}`, AUTHORISED(), `Re: ${m.subject} — not applied`, `<p>Your instruction received ${ist(m.date)} was <b>not applied</b>:</p><ul>${errs.map((e) => `<li>${esc(e)}</li>`).join("")}</ul><p>Active rules remain v${version}.</p>`);
      results.push({ id: m.id, status: "rejected", errs });
      continue;
    }
    if (!v.changed.length) {
      await q("UPDATE email_events SET auth_pass=true, auth_detail=$2, status='no_rule_change', parsed=$3, detail='values already in effect' WHERE gmail_id=$1", [m.id, auth.reason, JSON.stringify(parsed)]);
      continue;
    }
    const nv = await q<{ version: number; effective_at: string }>(
      `WITH off AS (UPDATE rule_versions SET is_active=false WHERE is_active)
       INSERT INTO rule_versions(rules,changed_keys,source) VALUES($1,$2,$3) RETURNING version, effective_at`,
      [JSON.stringify(v.rules), v.changed, `email:${m.id}`]);
    await q("UPDATE email_events SET auth_pass=true, auth_detail=$2, status='applied', parsed=$3, detail=$4 WHERE gmail_id=$1", [m.id, auth.reason, JSON.stringify(parsed), `rules v${version} -> v${nv[0].version}`]);
    await audit("email", "rules_updated", { from: version, to: nv[0].version, changed: v.changed });
    const rows = v.changed.map((k) => `<tr><td>${k}</td><td>${esc(JSON.stringify((rules as never)[k]))}</td><td><b>${esc(JSON.stringify((v.rules as never)[k]))}</b></td></tr>`).join("");
    await enqueue(`ack:${m.id}`, AUTHORISED(), `Re: ${m.subject} — applied (rules v${nv[0].version})`,
      `<p>Your instruction has been applied. Effective ${ist(nv[0].effective_at)} (rules v${version} → v${nv[0].version}); all subsequent entries use it.</p>
       <table border="1" cellpadding="4" style="border-collapse:collapse"><tr><th>Rule</th><th>Old</th><th>New</th></tr>${rows}</table>
       ${refusedNote}<p>Paper-only, long-only and no-margin safeguards are fixed and cannot be changed by email.</p>`);
    results.push({ id: m.id, status: "applied", version: nv[0].version });
  }
  const sent = await flushOutbox();
  return { polled: msgs.length, results, sent };
}

async function applyCommand(cmd: Command, m: { id: string; subject: string; date: string }, authDetail: string) {
  const { version, rules } = await activeRules();
  const v = validatePatch(rules, COMMANDS[cmd].patch);
  if (!v.ok) throw new Error("command patch invalid: " + v.errors.join("; "));
  let label = `rules v${version} unchanged (already in effect)`, newVersion = version, effective = new Date().toISOString();
  if (v.changed.length) {
    const nv = await q<{ version: number; effective_at: string }>(
      `WITH off AS (UPDATE rule_versions SET is_active=false WHERE is_active)
       INSERT INTO rule_versions(rules,changed_keys,source) VALUES($1,$2,$3) RETURNING version, effective_at`,
      [JSON.stringify(v.rules), v.changed, `email-command:${cmd}:${m.id}`]);
    newVersion = nv[0].version; effective = nv[0].effective_at; label = `rules v${version} -> v${newVersion}`;
  }
  await q("UPDATE email_events SET auth_pass=true, auth_detail=$2, status=$3, parsed=$4, detail=$5 WHERE gmail_id=$1",
    [m.id, authDetail, "applied", JSON.stringify({ command: cmd }), `${cmd}: ${label}`]);
  await audit("email", "command_" + cmd.toLowerCase(), { id: m.id, from: version, to: newVersion });
  await enqueue(`ack:${m.id}`, AUTHORISED(), `Re: ${m.subject} - ${cmd} applied (rules v${newVersion})`,
    `<p><b>${cmd}</b> received ${ist(m.date)} and applied ${ist(effective)}: ${COMMANDS[cmd].text}.</p><p>${label}. Send RESUME to undo. Paper-only, long-only and no-margin safeguards are unchanged.</p>`);
  return { id: m.id, status: "applied", command: cmd, version: newVersion };
}
