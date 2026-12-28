-- A row persists when claiming is paused. Ownership never depends on a batch or a date.
CREATE TABLE project_account_claiming (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);
--> statement-breakpoint
CREATE TABLE work_account_controls (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved IN (0,1)),
  rotation_required INTEGER NOT NULL DEFAULT 0 CHECK(rotation_required IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX work_account_history ON audit_log(entity,entity_id,created_at);
--> statement-breakpoint
-- Preserve shared, credential-free batch trackers outside managed projects.
CREATE VIEW dedicated_accounts AS
SELECT a.id,a.project_id FROM accounts a
WHERE EXISTS(SELECT 1 FROM project_account_claiming p WHERE p.project_id=a.project_id)
   OR EXISTS(SELECT 1 FROM work_account_credentials c WHERE c.account_id=a.id)
   OR EXISTS(SELECT 1 FROM work_account_controls s WHERE s.account_id=a.id AND (s.reserved=1 OR s.rotation_required=1));
--> statement-breakpoint
CREATE TRIGGER dedicated_assignment_guard BEFORE INSERT ON account_assignments
WHEN EXISTS(SELECT 1 FROM dedicated_accounts WHERE id=NEW.account_id)
BEGIN
  SELECT RAISE(ABORT,'dedicated_unavailable') WHERE NOT EXISTS(
    SELECT 1 FROM accounts a JOIN projects p ON p.id=a.project_id
    JOIN project_assignments m ON m.project_id=p.id AND m.user_id=NEW.user_id
    JOIN users u ON u.id=m.user_id AND u.active=1 AND u.role='EMPLOYEE'
    WHERE a.id=NEW.account_id AND a.active=1 AND p.status='active'
      AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE (entity='projects' AND entity_id=p.id) OR (entity='users' AND entity_id=u.id))
      AND NOT EXISTS(SELECT 1 FROM work_account_controls WHERE account_id=a.id AND (reserved=1 OR rotation_required=1))
  );
  SELECT RAISE(ABORT,'dedicated_taken') WHERE EXISTS(
    SELECT 1 FROM account_assignments m JOIN dedicated_accounts a ON a.id=m.account_id
    WHERE m.account_id=NEW.account_id OR (m.user_id=NEW.user_id AND a.project_id=(SELECT project_id FROM accounts WHERE id=NEW.account_id))
  );
END;
--> statement-breakpoint
CREATE TRIGGER dedicated_no_swap BEFORE UPDATE ON account_assignments
WHEN EXISTS(SELECT 1 FROM dedicated_accounts WHERE id IN (OLD.account_id,NEW.account_id))
BEGIN SELECT RAISE(ABORT,'dedicated_taken'); END;
--> statement-breakpoint
-- Attaching credentials to a shared tracker must not turn it into a shared login.
CREATE TRIGGER dedicated_credential_guard BEFORE INSERT ON work_account_credentials
WHEN (SELECT count(*) FROM account_assignments WHERE account_id=NEW.account_id)>1
  OR EXISTS(SELECT 1 FROM account_assignments m JOIN account_assignments other USING(user_id)
    JOIN dedicated_accounts a ON a.id=other.account_id
    WHERE m.account_id=NEW.account_id AND other.account_id<>m.account_id
      AND a.project_id=(SELECT project_id FROM accounts WHERE id=NEW.account_id))
BEGIN SELECT RAISE(ABORT,'dedicated_taken'); END;
--> statement-breakpoint
CREATE TRIGGER dedicated_assigned AFTER INSERT ON account_assignments
BEGIN
  INSERT INTO work_account_controls(account_id,revision) VALUES(NEW.account_id,1)
    ON CONFLICT(account_id) DO UPDATE SET revision=revision+1;
  INSERT INTO audit_log(id,entity,entity_id,action,after_json,created_at)
    VALUES(lower(hex(randomblob(16))),'account_assignment',NEW.account_id,'assigned',
           json_object('user_id',NEW.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
-- Covers every removal path, including workforce expiry, imports and direct removals.
CREATE TRIGGER dedicated_released AFTER DELETE ON account_assignments
BEGIN
  INSERT INTO work_account_controls(account_id,revision,rotation_required)
    VALUES(OLD.account_id,1,EXISTS(SELECT 1 FROM dedicated_accounts WHERE id=OLD.account_id))
    ON CONFLICT(account_id) DO UPDATE SET revision=revision+1,rotation_required=excluded.rotation_required;
  INSERT INTO audit_log(id,entity,entity_id,action,before_json,created_at)
    VALUES(lower(hex(randomblob(16))),'account_assignment',OLD.account_id,'released',
           json_object('user_id',OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER dedicated_member_removed AFTER DELETE ON project_assignments
BEGIN
  DELETE FROM account_assignments WHERE user_id=OLD.user_id AND account_id IN
    (SELECT id FROM dedicated_accounts WHERE project_id=OLD.project_id);
END;
--> statement-breakpoint
CREATE TRIGGER dedicated_status_changed AFTER UPDATE OF active ON accounts WHEN OLD.active<>NEW.active
BEGIN
  INSERT INTO work_account_controls(account_id,revision) VALUES(NEW.id,1)
    ON CONFLICT(account_id) DO UPDATE SET revision=revision+1;
END;
