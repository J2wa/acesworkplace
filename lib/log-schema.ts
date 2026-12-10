import { DB, stmt } from './auth';
// Additive and safe to run on existing deployments without touching saved work.
export const LOG_SCHEMA = [
    `CREATE TABLE IF NOT EXISTS project_task_targets (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, target INTEGER NOT NULL CHECK(target>0))`,
    `CREATE INDEX IF NOT EXISTS failed_task_user_update ON task_entries(user_id,updated_at DESC,id DESC) WHERE status='FAILED'`,
    `CREATE TRIGGER IF NOT EXISTS failed_task_time_insert BEFORE INSERT ON time_entries
      WHEN EXISTS(SELECT 1 FROM task_entries WHERE id=NEW.task_id AND status='FAILED')
      BEGIN SELECT RAISE(ABORT,'failed_task'); END`,
    `CREATE TRIGGER IF NOT EXISTS failed_task_time_relink BEFORE UPDATE OF task_id ON time_entries
      WHEN NEW.task_id IS NOT OLD.task_id AND EXISTS(SELECT 1 FROM task_entries WHERE id=NEW.task_id AND status='FAILED')
      BEGIN SELECT RAISE(ABORT,'failed_task'); END`,
    `CREATE TRIGGER IF NOT EXISTS failed_task_hours_insert BEFORE INSERT ON task_hour_reviews
      WHEN EXISTS(SELECT 1 FROM task_entries WHERE id=NEW.task_id AND status='FAILED')
      BEGIN SELECT RAISE(ABORT,'failed_task'); END`,
    `CREATE TABLE IF NOT EXISTS deleted_task_sync (task_id TEXT PRIMARY KEY, spreadsheet_id TEXT NOT NULL, sheet_tab TEXT NOT NULL, updated_at INTEGER NOT NULL, last_error TEXT)`,
    `CREATE TRIGGER IF NOT EXISTS task_delete_guard BEFORE DELETE ON task_entries BEGIN
      SELECT CASE WHEN EXISTS(SELECT 1 FROM timesheets s WHERE s.user_id=OLD.user_id AND s.status IN ('SUBMITTED','APPROVED') AND OLD.date>=s.week_start AND OLD.date<date(s.week_start,'+7 days')) THEN RAISE(ABORT,'week_locked') END;
    END`,
    `CREATE TRIGGER IF NOT EXISTS time_delete_guard BEFORE DELETE ON time_entries BEGIN
      SELECT CASE WHEN OLD.end_ms IS NULL THEN RAISE(ABORT,'running_timer') END;
      SELECT CASE WHEN EXISTS(SELECT 1 FROM timesheets s WHERE s.user_id=OLD.user_id AND s.status IN ('SUBMITTED','APPROVED') AND s.start_ms<OLD.end_ms AND s.end_ms>OLD.start_ms) THEN RAISE(ABORT,'week_locked') END;
    END`,
];
let ready: Promise<unknown> | undefined;
export async function ensureLogSchema() {
    if (!ready) ready = DB().batch(LOG_SCHEMA.map(sql => stmt(sql))).catch(error => { ready = undefined; throw error; });
    await ready;
}
