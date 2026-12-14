/**
 * One-time Gmail OAuth consent (offline access) → refresh token saved to .env.local.
 * Run: npx tsx --env-file=.env.local scripts/gmail-auth.ts   (needs GOOGLE_CLIENT_ID/SECRET of a Desktop OAuth client)
 */
import http from "http";
import { readFileSync, writeFileSync } from "fs";
import { google } from "googleapis";

const PORT = 53682;
const redirect = `http://127.0.0.1:${PORT}/callback`;
const auth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, redirect);
const url = auth.generateAuthUrl({
  access_type: "offline", prompt: "consent", login_hint: process.env.GMAIL_ADDRESS,
  scope: ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"],
});
console.log("OPEN:", url);

http.createServer(async (req, res) => {
  if (!req.url?.startsWith("/callback")) { res.end(); return; }
  const code = new URL(req.url, redirect).searchParams.get("code");
  if (!code) { res.end("no code"); return; }
  const { tokens } = await auth.getToken(code);
  auth.setCredentials(tokens);
  const profile = await google.gmail({ version: "v1", auth }).users.getProfile({ userId: "me" });
  if (!tokens.refresh_token) { res.end("No refresh token returned; revoke access and retry."); process.exit(1); }
  const env = readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("GOOGLE_REFRESH_TOKEN="));
  env.push(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
  writeFileSync(".env.local", env.join("\n") + "\n");
  res.end(`Authorised as ${profile.data.emailAddress}. You can close this tab.`);
  console.log("AUTHORISED", profile.data.emailAddress, "scopes:", tokens.scope);
  process.exit(0);
}).listen(PORT, "127.0.0.1");
