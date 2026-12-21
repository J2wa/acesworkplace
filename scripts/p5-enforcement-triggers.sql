-- Opt-in P5 workforce enforcement triggers (idempotent).
-- Apply via `npm run db:enable-p5-triggers` immediately before enabling P5_WORKFORCE_ENABLED=1.
CREATE TRIGGER IF NOT EXISTS p5_membership BEFORE INSERT ON project_assignments
 WHEN (EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 OR EXISTS(SELECT 1 FROM p5_people WHERE employee=NEW.user_id))
 AND NOT EXISTS(SELECT 1 FROM p5_eligible WHERE project_id=NEW.project_id AND employee_id=NEW.user_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_project_role BEFORE INSERT ON wz_roles
 WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND (NEW.role!='Contributor' OR NEW.can_approve!=0 OR NOT EXISTS(
 SELECT 1 FROM p5_eligible WHERE project_id=NEW.project_id AND employee_id=NEW.user_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_no_edit BEFORE UPDATE ON wz_roles WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_account BEFORE INSERT ON account_assignments WHEN EXISTS(
 SELECT 1 FROM accounts a JOIN wz_links w ON a.project_id=w.project_id WHERE a.id=NEW.account_id AND NOT EXISTS(
 SELECT 1 FROM p5_members WHERE project_id=a.project_id AND employee_id=NEW.user_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_task BEFORE INSERT ON task_entries WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND NOT EXISTS(SELECT 1 FROM p5_members WHERE project_id=NEW.project_id AND employee_id=NEW.user_id
 AND NEW.date BETWEEN start AND end AND EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id AND user_id=NEW.user_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_no_move BEFORE UPDATE OF project_id,user_id,account_id ON task_entries
 WHEN (OLD.project_id!=NEW.project_id OR OLD.user_id!=NEW.user_id OR OLD.account_id!=NEW.account_id)
 AND EXISTS(SELECT 1 FROM wz_links WHERE project_id IN (OLD.project_id,NEW.project_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_new_job BEFORE INSERT ON wz_jobs WHEN NEW.owner IS NOT NULL
 AND EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND NOT EXISTS(SELECT 1 FROM p5_ready WHERE employee_id=NEW.owner AND project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_assign_job BEFORE UPDATE ON wz_jobs WHEN NEW.owner IS NOT NULL
 AND (NEW.owner IS NOT OLD.owner OR NEW.stage IN ('Assigned','In Progress'))
 AND EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND NOT EXISTS(SELECT 1 FROM p5_ready WHERE employee_id=NEW.owner AND project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
