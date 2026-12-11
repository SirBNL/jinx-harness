-- Jinx Harness v2.5.0 — Official GitHub Skill Installer, Companion Skill Resources & Coding Workspace Snapshots

-- Tracks upstream provenance, commit SHA, checksum, and security audit notes for installed skills (GitHub or manual)
CREATE TABLE IF NOT EXISTS skill_sources (
  skill_id       TEXT PRIMARY KEY,
  source_type    TEXT NOT NULL DEFAULT 'manual',   -- 'github' | 'manual'
  repo_owner     TEXT NOT NULL DEFAULT '',
  repo_name      TEXT NOT NULL DEFAULT '',
  branch         TEXT NOT NULL DEFAULT 'main',
  subpath        TEXT NOT NULL DEFAULT '',
  source_url     TEXT NOT NULL DEFAULT '',
  commit_sha     TEXT NOT NULL DEFAULT '',
  checksum       TEXT NOT NULL DEFAULT '',
  security_notes TEXT NOT NULL DEFAULT '',
  installed_at   INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

-- Stores companion reference/template/example files shipped alongside official GitHub SKILL.md packages
CREATE TABLE IF NOT EXISTS skill_resources (
  skill_id   TEXT NOT NULL,
  rel_path   TEXT NOT NULL,
  content    TEXT NOT NULL,
  size       INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (skill_id, rel_path)
);
CREATE INDEX IF NOT EXISTS idx_skill_resources_skill ON skill_resources(skill_id);

-- Git-like immutable snapshots for the persistent coding workspace (project_snapshot / project_diff / project_rollback)
CREATE TABLE IF NOT EXISTS ws_snapshots (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES ws_projects(id) ON DELETE CASCADE,
  label      TEXT NOT NULL DEFAULT '',
  files_json TEXT NOT NULL,
  file_count INTEGER NOT NULL DEFAULT 0,
  total_size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ws_snapshots_project ON ws_snapshots(project_id, id DESC);
