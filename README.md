# Anchorline Capital — Autonomous News-Driven Paper Trading Pilot

**PAPER TRADING ONLY.** Alpaca paper endpoint is hard-allowlisted (`paper-api.alpaca.markets`); the live endpoint is blocked in code. Not investment advice.

Pilot: $100,000 virtual · US trading days 14–18 Dec 2026 · target 20 completed round trips (no forced trades).

## Architecture
**Gemini proposes → deterministic code validates (9 checks) → Alpaca paper executes.** Gemini output never reaches the broker directly.

| Workflow | Schedule (GitHub Actions, UTC) | Code |
|---|---|---|
| A. Trading: rule sync → reconcile → news (Alpaca news + SEC EDGAR 8-K) → Gemini signal → risk gate → paper order → fill reconcile | every 20 min in market hours | `src/jobs/trading.ts` |
| B. Email instructions: Gmail poll → DKIM/SPF+DMARC auth → dedupe → Gemini parse → bounded validation → versioned rules → acknowledgement | every 15 min, 24/7 | `src/jobs/email.ts` |
| C. Position monitor & mandatory exits (no Gemini/news/Gmail dependency) + learning | every 10 min in market hours | `src/jobs/monitor.ts` |
| D. Pre-market report (Gemini narrative optional; deterministic template fallback; quiet-day report) | 12:00/12:30/13:00/13:30 UTC (= 17:30–19:00 IST), dedupe = one per day | `src/jobs/report.ts` |
| E. Learning: closed trade → realised P&L → bounded, sample-size-aware source score + history | with monitor | `src/jobs/learning.ts` |
| F. Health: heartbeats, Gmail auth, unresolved orders, failed mail, outbox retry | hourly | `src/jobs/health.ts` |

**Scheduler:** GitHub cron triggers did not fire on this new repo in the first ~50 min, so `supervisor.yml` runs `scripts/supervisor.ts` inside one GitHub Actions job for ~5h20m (ticking every minute, running each job at its interval), then re-dispatches itself; a 3-hourly cron restarts the chain if it ever breaks. Per-job cron workflows remain as an extra backup.

All jobs use a persistent Neon lock (`job_locks`), a `job_runs` history row, a timeout, bounded retries, and idempotency keys (Alpaca `client_order_id`, email `dedupe_key` + RFC Message-ID reconciliation against Gmail Sent).

## Nine checks (`src/lib/checks.ts`)
| # | Check | Rule |
|---|---|---|
| C01 | News validity | trusted English-language US source host, https, URL opens, timestamp fresh (≤ rule hours), ticker tagged, article names the **US-listed issuer** (feed tags foreign firms with colliding tickers), syndication dedupe by headline hash |
| C02 | Signal quality | zod schema-valid Gemini JSON; long only; confidence/materiality ≥ thresholds (raised for low-credibility sources); evidence quotes; contradictory evidence recorded |
| C03 | Eligibility & duplicates | pilot window, exchange calendar, market open, ≥20 min to close, active tradable US equity, min price, no existing position / pending order / repeat event, daily & open-position limits |
| C04 | Exposure | projected (existing + pending + order × 1.01 slippage) ≤ active cap (≤10%); monitor trims drift |
| C05 | Cash | cash − reserved pending − order ≥ buffer; never uses margin even though paper account has 2× buying power |
| C06 | Lifecycle | fills reconciled from Alpaca; exit deadline = 3rd exchange trading day after entry; exit submitted on deadline day; force-close on last pilot day; round trips counted from confirmed fills |
| C07 | Learning | score = 0.5 + (Beta(wins+1,losses+1) mean − 0.5) × n/(n+5), bounded [0.1, 0.9]; history preserved; noted as association, not causation |
| C08 | Email rules | sender must equal `squad_1@pg27.mesaschool.co` with DKIM or SPF+DMARC pass; only whitelisted keys within hard bounds; paper-only/long-only/no-margin immutable; injection phrases refused |
| C09 | Operational integrity | entries blocked if rule sync or reconciliation fails or orders unresolved; exits continue |

## Dashboard (Vercel, read-only, no login) — https://anchorline-paper-trading.vercel.app
| Path | For | Shows |
|---|---|---|
| `/` | Mr Anand | value, return, cash, completed trades, system status, equity chart, risk summary |
| `/karthik` | Karthik | full ledger with news links and rationale, nine-check results, rule versions, email log, costs, scheduler health |
| `/family` | family representative | their share (an **assumption: equal 1/14**, labelled) and simplified activity |
| `/demo` | anyone | **Demo mode**: three fictional pilot days replayed through the real decision code (approvals, every rejection type, 10% sizing, email rule change, injection refusal, PAUSE/RESUME, 3-day exits, learning). No network, database or broker |
| `/api/health` | watchdogs | JSON health (no secrets), 503 when degraded |

Operations and emergency controls (STOP / PAUSE / RESUME): see [`RUNBOOK.md`](RUNBOOK.md). Evidence: [`docs/EVIDENCE.md`](docs/EVIDENCE.md).

## Setup
```
cp .env.example .env.local   # fill values; never commit
npm ci
npx tsx --env-file=.env.local scripts/migrate.ts
npx vitest run
npx tsx --env-file=.env.local scripts/run-job.ts monitor   # or trading|email|report|health
```
GitHub Actions secrets: `DATABASE_URL, ALPACA_KEY_ID, ALPACA_SECRET_KEY, GEMINI_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN`; variables: `GMAIL_ADDRESS, AUTHORISED_SENDER, GEMINI_MODEL, SEC_USER_AGENT, PUBLIC_URL, TEST_INBOX`. Vercel needs only `DATABASE_URL` (dashboard is read-only).

Test evidence and pilot readiness: see `docs/EVIDENCE.md`.
