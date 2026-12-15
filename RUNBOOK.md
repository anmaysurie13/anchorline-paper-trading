# Operations runbook — Anchorline paper pilot

Paper trading only. Nothing here can enable live trading: the broker client only talks to `paper-api.alpaca.markets` and `data.alpaca.markets`.

## Where to look
| Question | Look at |
|---|---|
| Is it running? | Header badge **AGENT ACTIVE / PAUSED / HALTED**, or `https://anchorline-paper-trading.vercel.app/api/health` (JSON, no secrets; HTTP 503 when degraded) |
| What did it do and why? | Investment Desk view: ledger with news link and rationale, nine-check results, rule versions, email log, job health |
| Did something break? | An open GitHub issue titled **Anchorline health alert** (label `health-alert`). GitHub emails the repo owner. It closes itself when healthy |
| Scheduler | GitHub Actions → `supervisor` workflow. One run lasts ~5h20m, then starts the next run itself |

## Emergency controls (email from the authorised sender only)
Send an email whose **subject** (or first line) is exactly one word:

| Word | Effect | Model used? |
|---|---|---|
| `STOP` | No new entries; the monitor sells every open position within ~10 minutes (market hours) | No |
| `PAUSE` | No new entries; open positions keep their normal exits | No |
| `RESUME` | Clears STOP/PAUSE | No |

Each creates a new rule version and an acknowledgement email. Other rule changes are written in plain English and parsed by Gemini, then validated by code within hard bounds.

## Automatic brakes
- Equity below $95,000 (5% drawdown, `max_drawdown_pct`): new entries stop, exits continue.
- Gemini overloaded: primary model twice, then fallback model twice; if both fail the run makes no entries and the news item is retried next run.
- Gemini, Gmail or Neon down: mandatory exits still run (Neon down → Alpaca-only emergency exit path).
- Alpaca unreachable or account state unreconciled: no entries (C09).

## Common fixes
| Symptom | Fix |
|---|---|
| Alert: `Gmail auth failing: invalid_grant` | Refresh token expired (Testing-mode apps expire after 7 days). Run `npx tsx --env-file=.env.local scripts/gmail-auth.ts`, then `gh secret set GOOGLE_REFRESH_TOKEN` with the new value |
| Alert: heartbeat stale / no supervisor run in progress | Actions → supervisor → **Run workflow** (or `gh workflow run supervisor.yml`) |
| Need to run a job by hand | `npx tsx --env-file=.env.local scripts/run-job.ts <trading|monitor|email|report|health>` (jobs take a lock, so overlap is safe) |
| Roll back a rule change | Email the old value as a normal instruction, or `RESUME` for STOP/PAUSE. Rule history is never deleted |
| Deploy the dashboard | `npx vercel deploy --prod --yes` from `app/` (dashboard uses a read-only database role) |

## Never
- Never put real keys in the repo; `.env.example` holds names only. Secrets live in GitHub Secrets and Vercel env vars.
- Never reset the Alpaca paper account or backdate trades during the pilot.
- Never test against the production database: use a Neon branch (`scripts/failure-test.ts` refuses anything else).
