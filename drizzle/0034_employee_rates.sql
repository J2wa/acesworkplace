CREATE TABLE IF NOT EXISTS work_employee_rates (
  kind TEXT NOT NULL CHECK(kind IN ('task','time')),
  work_id TEXT NOT NULL,
  rate_cents INTEGER NOT NULL CHECK(rate_cents BETWEEN 0 AND 10000000),
  PRIMARY KEY(kind,work_id)
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS inherit_employee_rate AFTER INSERT ON time_entries WHEN NEW.task_id IS NOT NULL BEGIN
  INSERT INTO work_employee_rates(kind,work_id,rate_cents)
    SELECT 'time',NEW.id,rate_cents FROM work_employee_rates WHERE kind='task' AND work_id=NEW.task_id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS relink_employee_rate AFTER UPDATE OF project_id,task_id ON time_entries
WHEN NEW.project_id IS NOT OLD.project_id OR NEW.task_id IS NOT OLD.task_id BEGIN
  DELETE FROM work_employee_rates WHERE kind='time' AND work_id=NEW.id;
  INSERT INTO work_employee_rates(kind,work_id,rate_cents)
    SELECT 'time',NEW.id,rate_cents FROM work_employee_rates WHERE kind='task' AND work_id=NEW.task_id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS clear_task_employee_rate AFTER DELETE ON task_entries BEGIN
  DELETE FROM work_employee_rates WHERE kind='task' AND work_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS clear_time_employee_rate AFTER DELETE ON time_entries BEGIN
  DELETE FROM work_employee_rates WHERE kind='time' AND work_id=OLD.id;
END;
