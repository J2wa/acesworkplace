CREATE TABLE IF NOT EXISTS wz_project_guidelines(
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  content BLOB NOT NULL,
  uploaded_by TEXT REFERENCES users(id),
  uploaded_at INTEGER NOT NULL
);
