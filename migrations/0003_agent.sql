-- Jinx AI — v7: the real-agent layer.

-- اسکیل‌های نصب‌شده در زمان اجرا (install_skill) — فرمت استاندارد SKILL.md.
-- اسکیل‌های bundled داخل کد هستند؛ این جدول فقط اسکیل‌های سفارشی/نصب‌شده را نگه می‌دارد
-- و در تداخل id، نسخهٔ سفارشی بر bundled اولویت دارد.
CREATE TABLE IF NOT EXISTS custom_skills (
  id          TEXT PRIMARY KEY,      -- kebab-case, e.g. 'ui-ux-promax'
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  when_to_use TEXT NOT NULL,
  keywords    TEXT NOT NULL DEFAULT '', -- comma-separated (en + fa)
  body        TEXT NOT NULL,           -- the full playbook (markdown, ≤ 24k chars)
  version     INTEGER NOT NULL DEFAULT 1,
  author_chat INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- ورک‌اسپیس پروژه‌های کد — چرخهٔ واقعی توسعه: بنویس → اجرا → ببین → اصلاح → تست.
-- فایل‌ها بین ران‌ها، چک‌پوینت‌ها و ری‌استارت‌ها زنده می‌مانند.
CREATE TABLE IF NOT EXISTS ws_projects (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     INTEGER NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ws_projects_chat ON ws_projects(chat_id, updated_at);

CREATE TABLE IF NOT EXISTS ws_files (
  project_id INTEGER NOT NULL REFERENCES ws_projects(id) ON DELETE CASCADE,
  path       TEXT NOT NULL,           -- normalized relative path
  content    TEXT NOT NULL,
  size       INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, path)
);
CREATE INDEX IF NOT EXISTS idx_ws_files_project ON ws_files(project_id);
