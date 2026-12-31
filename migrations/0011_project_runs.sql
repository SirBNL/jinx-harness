-- Every writer (including imports and restores) invalidates an in-flight proposal.
ALTER TABLE ws_projects ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER project_file_added AFTER INSERT ON ws_files BEGIN
  UPDATE ws_projects SET revision=revision+1 WHERE id=NEW.project_id;
END;
CREATE TRIGGER project_file_edited AFTER UPDATE ON ws_files BEGIN
  UPDATE ws_projects SET revision=revision+1 WHERE id=NEW.project_id;
END;
CREATE TRIGGER project_file_removed AFTER DELETE ON ws_files BEGIN
  UPDATE ws_projects SET revision=revision+1 WHERE id=OLD.project_id;
END;

CREATE TABLE project_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  thread_id INTEGER NOT NULL REFERENCES studio_threads(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES ws_projects(id) ON DELETE CASCADE,
  goal TEXT NOT NULL,
  lang TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','ready','paused','done','cancelled','exhausted')),
  budget INTEGER NOT NULL CHECK(budget BETWEEN 10000 AND 80000000),
  spent INTEGER NOT NULL DEFAULT 0,
  estimated INTEGER NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  project_rev INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  due INTEGER NOT NULL,
  claim TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX one_project_run ON project_runs(project_id)
  WHERE status IN ('draft','ready','paused');
CREATE INDEX project_runs_due ON project_runs(status,due,lease_until);
CREATE INDEX project_runs_history ON project_runs(project_id,id DESC);
CREATE TABLE project_reports (
  run_id INTEGER NOT NULL REFERENCES project_runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  title TEXT NOT NULL,
  report TEXT NOT NULL,
  PRIMARY KEY(run_id,seq)
);
