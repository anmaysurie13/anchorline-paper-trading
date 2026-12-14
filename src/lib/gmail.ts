import { google, gmail_v1 } from "googleapis";
import { q, trackUsage, audit } from "./db";
import { randomUUID } from "crypto";

export const MAILBOX = () => { const m = process.env.GMAIL_ADDRESS; if (!m) throw new Error("GMAIL_ADDRESS not set"); return m; };

let _gmail: gmail_v1.Gmail | null = null;
export function gmail() {
  if (_gmail) return _gmail;
  const auth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  auth.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN }); // access token auto-refreshes
  return (_gmail = google.gmail({ version: "v1", auth }));
}

/** Verifies the refresh token works (C09 Gmail auth health). */
export async function gmailHealth(): Promise<{ ok: boolean; email?: string; error?: string }> {
  try { const p = await gmail().users.getProfile({ userId: "me" }); return { ok: true, email: p.data.emailAddress ?? undefined }; }
  catch (e) { return { ok: false, error: String((e as Error).message) }; }
}

function b64url(s: string) { return Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

/** Durable enqueue. dedupe_key prevents duplicate reports. Returns outbox id. */
export async function enqueue(dedupeKey: string, to: string, subject: string, html: string) {
  const domain = MAILBOX().split("@")[1];
  const rows = await q<{ id: number }>(
    `INSERT INTO email_outbox(dedupe_key,to_addr,subject,body_html,rfc_message_id) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT (dedupe_key) DO UPDATE SET dedupe_key=EXCLUDED.dedupe_key RETURNING id`,
    [dedupeKey, to, subject, html, `<${randomUUID()}@${domain}>`]
  );
  return rows[0].id;
}

/** Was a message with this RFC Message-ID already accepted by Gmail? (reconcile before retry) */
async function alreadySent(rfcId: string): Promise<string | null> {
  const r = await gmail().users.messages.list({ userId: "me", q: `in:sent rfc822msgid:${rfcId.replace(/[<>]/g, "")}`, maxResults: 1 });
  return r.data.messages?.[0]?.id ?? null;
}

/** Send pending/failed outbox rows with bounded retries. Safe to run repeatedly. */
export async function flushOutbox(maxAttempts = 6) {
  const rows = await q<{ id: number; to_addr: string; subject: string; body_html: string; rfc_message_id: string; attempts: number; status: string }>(
    `UPDATE email_outbox SET status='sending', attempts=attempts+1
     WHERE id IN (SELECT id FROM email_outbox WHERE (status IN ('pending','failed') OR (status='sending' AND created_at < now()-interval '3 minutes'))
                  AND attempts < $1 ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED)
     RETURNING id,to_addr,subject,body_html,rfc_message_id,attempts,status`, [maxAttempts]);
  const results: { id: number; ok: boolean; error?: string }[] = [];
  for (const m of rows) {
    try {
      if (m.attempts > 1) {
        const existing = await alreadySent(m.rfc_message_id);
        if (existing) { await q("UPDATE email_outbox SET status='sent', provider_message_id=$2, sent_at=now() WHERE id=$1", [m.id, existing]); results.push({ id: m.id, ok: true }); continue; }
      }
      const raw = [
        `From: Anchorline Pilot Agent <${MAILBOX()}>`, `To: ${m.to_addr}`, `Subject: ${m.subject}`,
        `Message-ID: ${m.rfc_message_id}`, "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "", m.body_html,
      ].join("\r\n");
      const r = await gmail().users.messages.send({ userId: "me", requestBody: { raw: b64url(raw) } });
      await trackUsage("gmail", {});
      await q("UPDATE email_outbox SET status='sent', provider_message_id=$2, sent_at=now(), last_error=NULL WHERE id=$1", [m.id, r.data.id]);
      results.push({ id: m.id, ok: true });
    } catch (e) {
      const err = String((e as Error).message).slice(0, 500);
      await trackUsage("gmail", { errors: 1 });
      await q("UPDATE email_outbox SET status='failed', last_error=$2 WHERE id=$1", [m.id, err]);
      await audit("gmail", "send_failed", { id: m.id, err });
      results.push({ id: m.id, ok: false, error: err });
    }
  }
  return results;
}

export type InMsg = { id: string; from: string; subject: string; authResults: string; date: string; body: string; isReplyFromSelf: boolean };
function header(h: gmail_v1.Schema$MessagePartHeader[] | undefined, name: string) {
  return (h ?? []).filter((x) => x.name?.toLowerCase() === name.toLowerCase()).map((x) => x.value ?? "").join("; ");
}
function textBody(p: gmail_v1.Schema$MessagePart | undefined): string {
  if (!p) return "";
  if (p.mimeType === "text/plain" && p.body?.data) return Buffer.from(p.body.data, "base64").toString("utf8");
  for (const c of p.parts ?? []) { const t = textBody(c); if (t) return t; }
  if (p.mimeType === "text/html" && p.body?.data) return Buffer.from(p.body.data, "base64").toString("utf8").replace(/<[^>]+>/g, " ");
  return "";
}
export async function listInbox(sinceDays = 3): Promise<InMsg[]> {
  const list = await gmail().users.messages.list({ userId: "me", q: `in:inbox newer_than:${sinceDays}d -from:me`, maxResults: 50 });
  await trackUsage("gmail", {});
  const out: InMsg[] = [];
  for (const m of list.data.messages ?? []) {
    const full = await gmail().users.messages.get({ userId: "me", id: m.id!, format: "full" });
    const h = full.data.payload?.headers;
    out.push({
      id: m.id!, from: header(h, "From"), subject: header(h, "Subject"), authResults: header(h, "Authentication-Results"),
      date: new Date(Number(full.data.internalDate)).toISOString(), body: textBody(full.data.payload), isReplyFromSelf: false,
    });
  }
  return out;
}
