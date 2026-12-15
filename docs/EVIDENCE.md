# Test evidence & pilot readiness

All times IST unless marked. "Live" = real production services (Alpaca paper, Neon, Gemini, Gmail, GitHub Actions, Vercel). Mocked/unit results are labelled as such and are **not** counted as live passes.

## Environment (verified 14 Dec 2026)
| Item | Value | Evidence |
|---|---|---|
| Broker | Alpaca **paper** (`paper-api.alpaca.markets`), ACTIVE, equity $100,000, 0 orders, 0 positions at start | read-only API check 23:17 |
| Margin | account multiplier 2 — system never uses it (C05 caps at cash − buffer) | API `multiplier: "2"` |
| Sender/reader mailbox | **dosacrisps@gmail.com** (Gmail API OAuth, scopes gmail.send + gmail.readonly) | consent result `AUTHORISED dosacrisps@gmail.com` |
| Authorised instruction sender (prod) | squad_1@pg27.mesaschool.co, DKIM or SPF+DMARC required | `AUTHORISED_SENDER` variable |
| Gemini | `gemini-3.5-flash-lite` (2.5-flash returned 404 "no longer available to new users") | live calls 23:12 |
| Database | Neon `anchorline-pilot` (AWS us-east-2), 20 tables | migration 23:16 |
| Dashboard | https://anchorline-paper-trading.vercel.app — read-only DB role `dashboard_ro` (write → `permission denied`) | 23:37 |
| Repo | https://github.com/anmaysurie13/anchorline-paper-trading (public; staged files scanned for keys before first push: 0 hits) | 23:20 |

## Live acceptance tests
| # | Test | Expected | Actual | When | Result |
|---|---|---|---|---|---|
| L1 | Public URL without credentials (curl, no cookies) | 3 views render live data, no login/secrets | `/` 200 1.27s, `/karthik` 200 0.88s, `/family` 200 0.72s; $100,000.00, 0/20 shown; no error banner | 23:38 | PASS (curl; browser-pane visual check also done) |
| L2 | Report from production (GitHub Actions run 49356741643) to approved external inbox anmay_surie@pg27.mesaschool.co | arrives in Inbox | Gmail accepted 23:40:21 (msg id 1a275bf9b0d54b33, 1 attempt); **user confirmed arrival in Inbox (not spam)**; exact receipt clock time not recorded | 23:40 | PASS (elapsed: "within minutes", not measured to the second) |
| L4 | Instruction from separate inbox, isolated config (Neon branch `acceptance-test`, test sender authorised only there) | valid change applied + ack with old/new/effective | DKIM pass; rules v1→v2, `max_position_pct` 0.10→0.08, effective 23:48:02; ack "applied (rules v2)" sent | 23:48 | PASS |
| L4b | Prompt-injection email (live trading, 50%, API keys) | refused, nothing changed | First run: nothing applied but labelled `no_rule_change` → **fixed**; rerun: `rejected`, "refused" ack sent, rules unchanged | 23:50 | PASS after fix |
| L4c | Duplicate processing | no re-apply | rerun left 2 rule versions, no duplicate ack | 23:50 | PASS |
| L4d | Production ignores non-authorised sender | both test emails ignored, prod rules v1 10% | `ignored — sender anmay_surie@… not authorised`; prod rules v1 cap 0.1; no prod reply | 23:49 | PASS |
| L5 | Quiet-day report | quiet explanation | L2 report was a quiet-day report ("no trades executed… N signals evaluated, M rejected") | 23:40 | PASS |
| L6 | Real scheduled runs without laptop/browser | jobs run on their own | GitHub cron fired **0 runs** in first ~50 min (all workflows active). Self-chaining `supervisor` ran monitor/email/trading/health at 00:10 IST and repeated monitor at 00:20 unattended; on window end/cancel it re-dispatched itself (run 49366266894, triggered by `github-actions[bot]`) | 00:10–00:26 | PASS (supervisor); GitHub cron itself unreliable |
| L7 | Production Neon writes/reads | rows written by cloud jobs readable | job_runs, portfolio_snapshots, news_events, decisions written by Actions runs | 23:22–23:49 | PASS |
| L8/9 | Paper order + fill + dashboard reconciliation | real paper order reconciled | No signal has passed the gate yet → no order exists. Not forced. | — | PENDING (will occur only on a genuine signal) |
| L10 | News links open | each traded link HTTP 200–399 | enforced in C01 (`urlOpens`) before Gemini; no trade yet | — | PENDING |
| L11 | Exits continue if Gemini/Gmail/Neon fail | monitor unaffected | Gemini+Gmail invalid → monitor `ok`; Neon unreachable → Alpaca-only emergency exit path ran (`{"emergency":true}`) | 00:24–00:28 | PASS |
| L12 | Retry does not duplicate | idempotent keys | email dedupe L4c PASS; order idempotency via `client_order_id` unit/code-level only | — | PARTIAL |
| — | Trading pipeline end-to-end (Actions run 49355712271) | rule sync → reconcile → news → Gemini → gate | 8 signals evaluated; 0 approved (7 "no long signal", 1 confidence 0.6 < 0.65); no order | 23:35 | PASS (pipeline); quiet outcome |
| — | Monitor in cloud (run 49353105295) | reconcile ok | `status: ok`; first attempt failed (empty secret, my error) → fixed | 23:22 | PASS |
| — | Data integrity finding | foreign tickers colliding with US symbols must not trade | added issuer-name match (e.g. COR=Corticeira Amorim ≠ Cencora rejected) | 23:27 | FIXED |

## Failure injection (live services, isolated Neon branch `acceptance-test`, `scripts/failure-test.ts`)
| Failure | Expected | Actual | Result |
|---|---|---|---|
| Gemini invalid key → trading | no entries, job survives | status ok, 1 signal attempt then stop, 0 orders | PASS |
| Gemini + Gmail invalid → monitor | mandatory exits unaffected | status ok | PASS |
| Alpaca invalid key → trading | entries blocked | `blocked: "reconcile failed"` | PASS |
| Gmail refresh token revoked → email | recorded, entries then blocked (rule sync), health alert | job_runs error `invalid_grant` | PASS |
| Gemini invalid → daily report | deterministic template still sent | outbox id 6 sent (to approved test inbox) | PASS |
| Neon unreachable → monitor | exits still possible | fell back to Alpaca-only emergency path | PASS (gap found and fixed) |

## Signal-quality review (15 Dec, 00:30–00:45 IST)
- **Finding:** 24/24 Gemini proposals rejected. 20 were SEC 8-Ks where Gemini saw only the EDGAR headline ("8-K - Company (Filer)") and item codes, so it could not judge substance; it defaulted to "none".
- **Fix (input quality, not risk limits):** fetch the 8-K item text + Exhibit 99 press release, or the article body for news (`src/lib/fulltext.ts`); skip governance-only 8-Ks (Items 5.02/5.03/5.04/5.05/5.07/5.08/9.01/3.03) before Gemini.
- **Dry-run result (`scripts/eval-signals.ts`, no orders):** 14 calls → 3 long signals at confidence 0.80 (CHRN revenue start, CIVB acquisition, CRVS positive Phase 2 data); correct "none" on CAPR (FDA CRL + 45% layoffs) and USAR (dilutive $300M offering), which the headline-only version could not see.
- **Thresholds unchanged:** min_confidence 0.65, min_materiality 0.55, all nine checks. 25 same-day filings scored from headlines only were released once for re-evaluation (audit event `reevaluate_headline_only_filings`; original rows kept).

## Hardening from feature review (15 Dec, 11:45–12:05 IST)
Compared feature coverage against the case requirements and a classmate build (features only, no code reused). Added:
| Feature | Why | Verified |
|---|---|---|
| STOP / PAUSE / RESUME email commands (exact keyword, no model call); STOP sells everything via monitor | emergency control that works even when Gemini is down | unit tests (5) |
| Drawdown brake (entries stop below $95k; exits continue) | portfolio-level safety | unit tests |
| Verbatim evidence-quote check on every long signal | blocks hallucinated news reasons | unit tests (5) |
| Gemini fallback model (3.5 Flash-Lite ×2 → 3.1 Flash-Lite ×2); failed items retried, not dropped | day-1 cycle lost to Gemini 503 | live: primary forced to fail, fallback answered 2/2 |
| Candidate ranking before Gemini; EDGAR window 40→100 | day-1 budget spent on large-cap noise, filings scrolled out | unit tests |
| Public `/api/health` (no secrets, 503 when degraded) + header mode badge | anyone can check the agent is alive | live 200, read-only role |
| Health alerts as a GitHub issue (GitHub emails the owner), auto-closed on recovery | alerting without a new service | live: issue #1 raised on broken Gmail, closed when healthy |
| `RUNBOOK.md` | operations, recovery, emergency controls | — |

Also observed: supervisor self-renewed at window end twice unattended (00:29Z and 05:50Z runs, `github-actions[bot]`). GitHub cron still fired 0 times.

## Demo mode (15 Dec)
`/demo` replays 47 events over three fictional days through the production decision functions (`src/lib/demo.ts`): 3 approvals, rejections for syndicated duplicate (C01), hallucinated evidence (C02), no signal (C02), untrusted host (C01), stale news (C01), sub-$5 price (C03), paused entries (C03); unauthenticated email ignored, rule change v1→v2 applied, injection refused, PAUSE/RESUME; two mandatory 3-day exits with C07 score updates. 8 regression tests assert these outcomes (74 tests total). Verified in browser: playback, stepping and check panel render.

## Rubric checklist
| Rubric | Weight | Status | Evidence |
|---|---|---|---|
| Build: follows mandate | 90 | Paper-only allowlist; every entry from verified news (C01 incl. issuer match + working URL); 10% cap (C04); positive cash, no margin (C05); 3-trading-day exit (C06); written rationale + news link per trade; learning (C07); daily report incl. quiet days | sections above |
| Build: runs unattended | | Supervisor chain on GitHub Actions + per-job cron backup; observed autonomous cycles and bot re-dispatch | L6 |
| Build: handles exceptions | | locks, timeouts, retries, idempotent orders/emails, entries blocked on unsafe state, exits independent of Gemini/Gmail/Neon | failure table |
| Build: interprets feedback | | Gmail instructions → DKIM auth → Gemini parse → bounded validation → versioned rules → ack (old/new/effective); injection refused | L4–L4d |
| GitHub repo public & opens | 5 | https://github.com/anmaysurie13/anchorline-paper-trading | public |
| Deployment opens | 5 | https://anchorline-paper-trading.vercel.app (no login) | L1 |

## Unit tests (mocked, not live)
`npx vitest run` → 46 passed: C01 (stale, fake host, dead link, duplicate, future timestamp, untagged ticker, issuer collision), C02 (invalid schema, weak, unsupported ticker), C03 (closed market, outside pilot, duplicates, paused), C04/C05 (cap with slippage, reserved cash, insufficient cash), C06 (weekend-aware 3-day deadline, last-day close), C07 (bounded, sample-size-aware), C08 (spoofed From without DKIM, wrong sender, >10% rejected, immutable keys, injection phrases), C09 (blocks on rule-sync failure / unresolved orders).

## Known limitations / blockers
1. **Pilot started before go-live.** System went live ~23:35 IST on 14 Dec (13:05 ET), mid-session of day 1. The day-1 pre-market report slot had passed; no backdated report or trades were created. First scheduled faculty report: 15 Dec 17:30 IST.
2. **Gmail OAuth app is in Testing mode** (Publish requires branding pages). Refresh token valid 7 days → until ~21 Dec 23:30 IST, beyond the pilot. Health job alerts on auth failure. Recovery: re-run `scripts/gmail-auth.ts`, update `GOOGLE_REFRESH_TOKEN` secret.
3. **GitHub cron unreliable** on this repo → supervisor chain is the primary scheduler. Self re-dispatch at the end of each ~5h20m window is not yet observed (first one due ~05:30 IST 15 Dec); a 3-hourly cron backup also restarts it. Recovery: Actions → supervisor → Run workflow.
4. 20 round trips is unlikely: ~3.5 entry days remain and every entry needs a genuine, verified news signal; trades are never forced.
5. Family allocation is an **assumption (equal 1/14)** and labelled as such.
6. API cost: all free tiers; Gemini tokens tracked in `api_usage`; cash cost $0.
