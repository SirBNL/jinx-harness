-- Jinx Harness v2.4.0 — 24/7 Proactive Autonomous Engine
-- Zero-token deterministic watchers, inbound webhooks, long-horizon missions,
-- deduplicated event bus, quiet hours & daily digest queue.

CREATE TABLE IF NOT EXISTS watchers (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  chat_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- 'url' | 'rss' | 'json' | 'uptime' | 'webhook'
  target_url TEXT NOT NULL DEFAULT '',
  condition_expr TEXT NOT NULL DEFAULT '',
  prompt_hint TEXT NOT NULL DEFAULT '',
  config_json TEXT NOT NULL DEFAULT '{}',
  interval_sec INTEGER NOT NULL DEFAULT 300,
  enabled INTEGER NOT NULL DEFAULT 1,
  paused_reason TEXT,
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  backoff_until INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER NOT NULL DEFAULT 0,
  next_check_at INTEGER NOT NULL DEFAULT 0,
  last_hash TEXT,
  last_value TEXT,
  last_triggered_at INTEGER NOT NULL DEFAULT 0,
  trigger_count INTEGER NOT NULL DEFAULT 0,
  webhook_secret TEXT,
  quiet_bypass INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_watchers_due ON watchers(enabled, next_check_at);
CREATE INDEX IF NOT EXISTS idx_watchers_user ON watchers(user_id, chat_id);

CREATE TABLE IF NOT EXISTS missions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  chat_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  schedule_json TEXT NOT NULL DEFAULT '{"interval_min":60}',
  state_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'paused' | 'completed' | 'failed'
  priority INTEGER NOT NULL DEFAULT 5,
  max_runs_per_day INTEGER NOT NULL DEFAULT 12,
  runs_today INTEGER NOT NULL DEFAULT 0,
  last_run_day TEXT NOT NULL DEFAULT '',
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_run_at INTEGER NOT NULL DEFAULT 0,
  last_run_at INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_missions_due ON missions(status, next_run_at);
CREATE INDEX IF NOT EXISTS idx_missions_user ON missions(user_id, chat_id);

CREATE TABLE IF NOT EXISTS autonomous_events (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL,            -- 'watcher' | 'webhook' | 'mission'
  source_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  chat_id INTEGER NOT NULL,
  dedup_hash TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'normal', -- 'low' | 'normal' | 'urgent'
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'processing' | 'delivered' | 'silent' | 'digest' | 'failed' | 'deduped'
  result_note TEXT,
  created_at INTEGER NOT NULL,
  processed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_autoevents_status ON autonomous_events(status, created_at);
CREATE INDEX IF NOT EXISTS idx_autoevents_dedup ON autonomous_events(source_id, dedup_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_autoevents_user ON autonomous_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS digest_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  chat_id INTEGER NOT NULL,
  source_label TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'normal',
  created_at INTEGER NOT NULL,
  flushed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_digest_pending ON digest_queue(user_id, flushed_at, created_at);

CREATE TABLE IF NOT EXISTS autonomy_prefs (
  user_id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL DEFAULT 0,
  quiet_start TEXT NOT NULL DEFAULT '',  -- e.g. '23:00'
  quiet_end TEXT NOT NULL DEFAULT '',    -- e.g. '07:30'
  timezone TEXT NOT NULL DEFAULT '',     -- empty => env.TIMEZONE
  digest_time TEXT NOT NULL DEFAULT '08:30',
  digest_enabled INTEGER NOT NULL DEFAULT 1,
  last_digest_day TEXT NOT NULL DEFAULT '',
  daily_bg_token_cap INTEGER NOT NULL DEFAULT 150000,
  updated_at INTEGER NOT NULL
);
