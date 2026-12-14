-- Anchorline Capital pilot schema. Alpaca = execution truth; Neon = context, decisions, audit.
CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS news_events (
  id BIGSERIAL PRIMARY KEY,
  source TEXT NOT NULL,              -- e.g. benzinga (via Alpaca), sec-edgar
  provider_id TEXT NOT NULL,         -- provider article id / accession number
  headline TEXT NOT NULL,
  summary TEXT,
  url TEXT NOT NULL,
  symbols TEXT[] NOT NULL DEFAULT '{}',
  published_at TIMESTAMPTZ NOT NULL,
  content_hash TEXT NOT NULL,        -- normalised headline hash for syndication dedupe
  url_ok BOOLEAN,
  url_checked_at TIMESTAMPTZ,
  c01_pass BOOLEAN,
  c01_reason TEXT,
  is_test BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, provider_id)
);
CREATE INDEX IF NOT EXISTS news_hash_idx ON news_events (content_hash);

CREATE TABLE IF NOT EXISTS signals (
  id BIGSERIAL PRIMARY KEY,
  news_event_id BIGINT NOT NULL REFERENCES news_events(id),
  ticker TEXT,
  direction TEXT,                    -- long | none
  confidence NUMERIC,
  materiality NUMERIC,
  rationale TEXT,
  evidence JSONB,
  contradictory_evidence TEXT,
  model TEXT,
  raw JSONB,
  schema_valid BOOLEAN NOT NULL,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS decisions (
  id BIGSERIAL PRIMARY KEY,
  signal_id BIGINT REFERENCES signals(id),
  ticker TEXT,
  action TEXT NOT NULL,              -- enter | exit | reject
  approved BOOLEAN NOT NULL,
  checks JSONB NOT NULL,             -- {C01:{pass,reason},...}
  proposed_qty NUMERIC,
  proposed_notional NUMERIC,
  rule_version INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  client_order_id TEXT NOT NULL UNIQUE,   -- idempotency key
  alpaca_order_id TEXT UNIQUE,
  decision_id BIGINT REFERENCES decisions(id),
  lifecycle_id BIGINT,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  qty NUMERIC NOT NULL,
  status TEXT NOT NULL,
  filled_qty NUMERIC NOT NULL DEFAULT 0,
  filled_avg_price NUMERIC,
  reason TEXT,
  submitted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fills (
  id BIGSERIAL PRIMARY KEY,
  alpaca_activity_id TEXT NOT NULL UNIQUE,
  alpaca_order_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  qty NUMERIC NOT NULL,
  price NUMERIC NOT NULL,
  filled_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS positions (
  symbol TEXT PRIMARY KEY,
  qty NUMERIC NOT NULL,
  avg_entry_price NUMERIC NOT NULL,
  market_value NUMERIC,
  unrealized_pl NUMERIC,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trade_lifecycles (
  id BIGSERIAL PRIMARY KEY,
  symbol TEXT NOT NULL,
  news_event_id BIGINT REFERENCES news_events(id),
  signal_id BIGINT REFERENCES signals(id),
  status TEXT NOT NULL,              -- pending_entry | open | exiting | closed | cancelled
  entry_qty NUMERIC, entry_price NUMERIC, entry_at TIMESTAMPTZ,
  exit_qty NUMERIC, exit_price NUMERIC, exit_at TIMESTAMPTZ,
  exit_deadline DATE,                -- last trading day allowed
  exit_reason TEXT,
  realized_pl NUMERIC,
  rationale TEXT,
  learned BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_per_symbol ON trade_lifecycles (symbol) WHERE status IN ('pending_entry','open','exiting');

CREATE TABLE IF NOT EXISTS portfolio_snapshots (
  id BIGSERIAL PRIMARY KEY,
  equity NUMERIC NOT NULL, cash NUMERIC NOT NULL, buying_power NUMERIC,
  long_market_value NUMERIC, taken_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS source_scores (
  source TEXT PRIMARY KEY,
  score NUMERIC NOT NULL DEFAULT 0.5,
  wins INT NOT NULL DEFAULT 0, losses INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS source_score_history (
  id BIGSERIAL PRIMARY KEY, source TEXT NOT NULL, lifecycle_id BIGINT,
  old_score NUMERIC, new_score NUMERIC, realized_pl NUMERIC, note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, lifecycle_id)
);

CREATE TABLE IF NOT EXISTS rule_versions (
  version SERIAL PRIMARY KEY,
  rules JSONB NOT NULL,
  changed_keys TEXT[] NOT NULL DEFAULT '{}',
  source TEXT NOT NULL,              -- default | email:<gmail id>
  effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS email_events (
  id BIGSERIAL PRIMARY KEY,
  gmail_id TEXT NOT NULL UNIQUE,
  from_addr TEXT, subject TEXT, received_at TIMESTAMPTZ,
  auth_pass BOOLEAN, auth_detail TEXT,
  status TEXT NOT NULL,              -- ignored | rejected | applied | error
  parsed JSONB, detail TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id BIGSERIAL PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,   -- e.g. report:2026-12-15
  to_addr TEXT NOT NULL, subject TEXT NOT NULL, body_html TEXT NOT NULL,
  rfc_message_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | sending | sent | failed
  attempts INT NOT NULL DEFAULT 0, last_error TEXT,
  provider_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS daily_reports (
  report_date DATE PRIMARY KEY,
  outbox_id BIGINT REFERENCES email_outbox(id),
  generator TEXT, quiet_day BOOLEAN, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_usage (
  id BIGSERIAL PRIMARY KEY, day DATE NOT NULL DEFAULT (now() AT TIME ZONE 'America/New_York')::date,
  provider TEXT NOT NULL, calls INT NOT NULL DEFAULT 0,
  tokens_in BIGINT NOT NULL DEFAULT 0, tokens_out BIGINT NOT NULL DEFAULT 0,
  cost_usd NUMERIC NOT NULL DEFAULT 0, errors INT NOT NULL DEFAULT 0,
  UNIQUE (day, provider)
);

CREATE TABLE IF NOT EXISTS job_runs (
  id BIGSERIAL PRIMARY KEY, job TEXT NOT NULL, status TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ,
  trigger TEXT, detail JSONB, error TEXT
);
CREATE INDEX IF NOT EXISTS job_runs_job_idx ON job_runs (job, started_at DESC);

CREATE TABLE IF NOT EXISTS job_locks (
  job TEXT PRIMARY KEY, holder TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor TEXT NOT NULL, event TEXT NOT NULL, data JSONB
);

CREATE TABLE IF NOT EXISTS family_allocations (
  family_code TEXT PRIMARY KEY, display_name TEXT NOT NULL,
  share_pct NUMERIC NOT NULL, basis TEXT NOT NULL,  -- e.g. 'assumption: equal 1/14'
  is_representative BOOLEAN NOT NULL DEFAULT false
);
