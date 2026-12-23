CREATE TABLE IF NOT EXISTS wz_password_reset (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  binding TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_wz_password_reset_expiry ON wz_password_reset(expires_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_wz_password_reset_user ON wz_password_reset(user_id);
