-- Jinx Harness v2.2 — Precision per-user hourly token telemetry & intelligent context compaction log

CREATE TABLE IF NOT EXISTS token_usage (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  ts                INTEGER NOT NULL,
  hour_bucket       INTEGER NOT NULL,
  user_id           INTEGER NOT NULL DEFAULT 0,
  chat_id           INTEGER NOT NULL DEFAULT 0,
  model             TEXT NOT NULL DEFAULT '',
  source            TEXT NOT NULL DEFAULT 'private',
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens     INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens  INTEGER NOT NULL DEFAULT 0,
  total_tokens      INTEGER NOT NULL DEFAULT 0,
  context_tokens    INTEGER NOT NULL DEFAULT 0,
  context_limit     INTEGER NOT NULL DEFAULT 0,
  estimated         INTEGER NOT NULL DEFAULT 0,
  cost_usd          REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tok_user_hour ON token_usage(user_id, hour_bucket DESC);
CREATE INDEX IF NOT EXISTS idx_tok_hour ON token_usage(hour_bucket DESC);
CREATE INDEX IF NOT EXISTS idx_tok_chat_ts ON token_usage(chat_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_tok_model_hour ON token_usage(model, hour_bucket DESC);

CREATE TABLE IF NOT EXISTS context_compactions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  ts                 INTEGER NOT NULL,
  chat_id            INTEGER NOT NULL,
  user_id            INTEGER NOT NULL DEFAULT 0,
  model              TEXT NOT NULL DEFAULT '',
  stage              INTEGER NOT NULL DEFAULT 1,
  strategy           TEXT NOT NULL DEFAULT 'micro',
  tokens_before      INTEGER NOT NULL DEFAULT 0,
  tokens_after       INTEGER NOT NULL DEFAULT 0,
  context_limit      INTEGER NOT NULL DEFAULT 0,
  fill_pct_before    REAL NOT NULL DEFAULT 0,
  messages_compacted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cmp_chat_ts ON context_compactions(chat_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_cmp_user_ts ON context_compactions(user_id, ts DESC);
