-- Jinx AI — initial schema (D1 / SQLite)
PRAGMA foreign_keys = ON;

-- ─── تنظیمات و ادمین ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ─── پروفایل کاربرها ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  user_id       INTEGER PRIMARY KEY,
  first_name    TEXT,
  last_name     TEXT,
  username      TEXT,
  language_code TEXT,
  is_premium    INTEGER DEFAULT 0,
  is_bot        INTEGER DEFAULT 0,
  first_seen    INTEGER NOT NULL,
  last_seen     INTEGER NOT NULL,
  msg_count     INTEGER DEFAULT 0,
  status        TEXT DEFAULT 'active',   -- active | banned
  prefs         TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

-- ─── چت‌ها ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chats (
  chat_id    INTEGER PRIMARY KEY,
  type       TEXT NOT NULL,
  title      TEXT,
  username   TEXT,
  joined_at  INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  status     TEXT DEFAULT 'active',
  settings   TEXT DEFAULT '{}'
);

-- ─── تاریخچه گفتگو ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  user_id INTEGER,
  role    TEXT NOT NULL,          -- user | assistant | tool | system
  content TEXT,
  ts      INTEGER NOT NULL,
  meta    TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_messages_chat_ts ON messages(chat_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_messages_chat_role ON messages(chat_id, role);

-- ─── حافظه بلندمدت (facts / preferences / notes) ────────────────────────────
CREATE TABLE IF NOT EXISTS memories (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  user_id INTEGER,
  kind    TEXT DEFAULT 'fact',
  content TEXT NOT NULL,
  ts      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_chat ON memories(chat_id, ts DESC);

-- ─── تسک‌های ۲۴/۷ (یادآور | ایجنت) ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT NOT NULL,                 -- reminder | job
  chat_id     INTEGER NOT NULL,
  user_id     INTEGER,
  payload     TEXT NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'pending', -- pending|running|done|failed|cancelled
  run_at      INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  finished_at INTEGER,
  attempts    INTEGER DEFAULT 0,
  result      TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(status, run_at);
CREATE INDEX IF NOT EXISTS idx_tasks_chat ON tasks(chat_id, status);

-- ─── لاگ رخدادها (ادمین/خطا/ادعا) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS events (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     INTEGER NOT NULL,
  type   TEXT NOT NULL,
  actor  INTEGER,
  detail TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);

-- ─── کتابچه ایموجی پرمیوم (برداشت‌شده از پیام‌های ورودی) ───────────────────
CREATE TABLE IF NOT EXISTS emoji_lib (
  custom_emoji_id TEXT PRIMARY KEY,
  alt             TEXT NOT NULL,
  source          TEXT DEFAULT 'harvested',
  added_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_emoji_alt ON emoji_lib(alt);

-- ─── افکت‌های پیام (برداشت‌شده از پیام‌های ادمین) ──────────────────────────
CREATE TABLE IF NOT EXISTS effects_lib (
  effect_id TEXT PRIMARY KEY,
  label     TEXT,
  source    TEXT DEFAULT 'harvested',
  added_at  INTEGER NOT NULL
);

-- ─── داده‌های ساختگی ایجنتی (datasets) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS data_rows (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset TEXT NOT NULL,
  payload TEXT NOT NULL,
  ts      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_data_dataset ON data_rows(dataset, ts DESC);

-- ─── شمارنده‌های سهمیه ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS counters (
  key    TEXT PRIMARY KEY,
  value  INTEGER DEFAULT 0,
  window INTEGER NOT NULL
);
