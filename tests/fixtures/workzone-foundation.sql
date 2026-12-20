-- Local opt-in only. Deliberately outside the production migration directory.
CREATE TABLE IF NOT EXISTS wz_appointments (
  handoff TEXT PRIMARY KEY, digest TEXT NOT NULL, creator TEXT NOT NULL,
  manager TEXT NOT NULL, approved_by TEXT NOT NULL, approved_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wz_links (
  handoff TEXT PRIMARY KEY, opportunity TEXT NOT NULL, project_id TEXT UNIQUE NOT NULL,
  creator TEXT NOT NULL, digest TEXT NOT NULL, terms TEXT NOT NULL, created INTEGER NOT NULL,
  accepted_audio_seconds INTEGER, billable_units REAL
);
CREATE TABLE IF NOT EXISTS wz_staffing (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL, needs TEXT NOT NULL
);
-- Synthetic projection only. person_id is the stable applicant/employee correlation ID.
CREATE TABLE IF NOT EXISTS fixture_assignments (
  project_id TEXT NOT NULL, role TEXT NOT NULL, person_id TEXT NOT NULL, employee_id TEXT,
  stage TEXT NOT NULL CHECK(stage IN ('pending','signed','active')), passed_test TEXT
);
CREATE INDEX IF NOT EXISTS fixture_project ON fixture_assignments(project_id);
CREATE TABLE IF NOT EXISTS wz_recovery (
  retry_key TEXT PRIMARY KEY, kind TEXT NOT NULL, scope TEXT NOT NULL, subject TEXT NOT NULL,
  owner TEXT NOT NULL, created INTEGER NOT NULL, result TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wz_inbox_ids (source TEXT, event_id TEXT, PRIMARY KEY(source,event_id));
CREATE TABLE IF NOT EXISTS wz_cursors (stream TEXT PRIMARY KEY, sequence INTEGER NOT NULL);
