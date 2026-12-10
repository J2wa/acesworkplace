CREATE TABLE IF NOT EXISTS project_task_targets (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, target INTEGER NOT NULL CHECK(target>0));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS failed_task_user_update ON task_entries(user_id,updated_at DESC,id DESC) WHERE status='FAILED';
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS failed_task_time_insert BEFORE INSERT ON time_entries
  WHEN EXISTS(SELECT 1 FROM task_entries WHERE id=NEW.task_id AND status='FAILED')
  BEGIN SELECT RAISE(ABORT,'failed_task'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS failed_task_time_relink BEFORE UPDATE OF task_id ON time_entries
  WHEN NEW.task_id IS NOT OLD.task_id AND EXISTS(SELECT 1 FROM task_entries WHERE id=NEW.task_id AND status='FAILED')
  BEGIN SELECT RAISE(ABORT,'failed_task'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS failed_task_hours_insert BEFORE INSERT ON task_hour_reviews
  WHEN EXISTS(SELECT 1 FROM task_entries WHERE id=NEW.task_id AND status='FAILED')
  BEGIN SELECT RAISE(ABORT,'failed_task'); END;
