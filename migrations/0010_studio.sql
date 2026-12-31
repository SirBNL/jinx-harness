-- Private Telegram workspaces. Conversations share project files within a
-- space, never dialogue. The first Work chat retains the pre-upgrade history.
CREATE TABLE IF NOT EXISTS studio_spaces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('work','coder')),
  title TEXT NOT NULL,
  project_id INTEGER UNIQUE REFERENCES ws_projects(id) ON DELETE CASCADE,
  CHECK ((kind='coder') = (project_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS studio_spaces_owner ON studio_spaces(owner_id,kind);
CREATE TABLE IF NOT EXISTS studio_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  space_id INTEGER NOT NULL REFERENCES studio_spaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  effort TEXT NOT NULL CHECK (effort IN ('low','medium','high','max')),
  plan_only INTEGER NOT NULL DEFAULT 0,
  legacy INTEGER NOT NULL DEFAULT 0,
  visited INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS studio_threads_space ON studio_threads(space_id, visited DESC);
CREATE TABLE IF NOT EXISTS studio_state (
  owner_id INTEGER PRIMARY KEY,
  thread_id INTEGER NOT NULL REFERENCES studio_threads(id) ON DELETE CASCADE,
  pending TEXT,
  pending_at INTEGER
);

-- Early versions counted UTF-16 code units. Use UTF-8 bytes for quotas.
UPDATE ws_files SET size=length(CAST(content AS BLOB)) WHERE size<>length(CAST(content AS BLOB));
