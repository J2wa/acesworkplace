CREATE TABLE IF NOT EXISTS wz_direct_assignment_history (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  admin_id TEXT NOT NULL REFERENCES users(id),
  project_role TEXT NOT NULL DEFAULT 'Contributor' CHECK(project_role IN ('Contributor','Lead','QA','Manager')),
  outcome TEXT NOT NULL CHECK(outcome IN (
    'assigned',
    'skipped_duplicate',
    'blocked_contracts',
    'blocked_onboarding',
    'blocked_inactive',
    'blocked_ineligible',
    'removed'
  )),
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_wz_direct_assign_project ON wz_direct_assignment_history(project_id, created_at DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_wz_direct_assign_user ON wz_direct_assignment_history(user_id, created_at DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_wz_direct_assign_batch ON wz_direct_assignment_history(batch_id);
