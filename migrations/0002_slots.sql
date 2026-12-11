-- Jinx AI — v2: semantic emoji bindings, pack registry, setup (concierge) sessions

-- بایندهای معنایی ایموجی: هر «اسلات» (دکمه/بخش/وضعیت) به یک ایموجی پرمیوم وصل می‌شود.
-- این جدول توسط چت تنظیم ایموجی (concierge) پر می‌شود و کل UI بات از آن می‌خواند.
CREATE TABLE IF NOT EXISTS emoji_bindings (
  slot             TEXT PRIMARY KEY,   -- e.g. 'panel.stats' | 'status.thinking' | 'x.anything'
  custom_emoji_id  TEXT NOT NULL,
  alt              TEXT NOT NULL,      -- fallback emoji character
  note             TEXT,               -- when/where to use it (shown to the model)
  pack             TEXT,               -- source pack name (e.g. 'ClaudeThinkingSpark')
  updated_at       INTEGER NOT NULL
);

-- پک‌های معرفی‌شده در چت تنظیم (لینک + توضیح کاربرد)
CREATE TABLE IF NOT EXISTS emoji_packs (
  name         TEXT PRIMARY KEY,
  link         TEXT,
  description  TEXT,
  added_at     INTEGER NOT NULL
);

-- نشست‌های «چت تنظیم» — یک گفتگوی جداگانه و تمیز با ایجنتِ تنظیم
CREATE TABLE IF NOT EXISTS setup_sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,           -- 'emoji'
  chat_id     INTEGER NOT NULL,
  user_id     INTEGER,
  status      TEXT NOT NULL DEFAULT 'open',  -- open | closed
  history     TEXT NOT NULL DEFAULT '[]',    -- capped JSON ChatMsg[]
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_setup_chat ON setup_sessions(chat_id, status);
