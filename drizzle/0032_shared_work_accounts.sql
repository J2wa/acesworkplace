-- Only explicit grants change exclusivity. No existing assignments are converted.
CREATE TABLE shared_work_accounts (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  granted_by TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY(account_id,user_id)
);
--> statement-breakpoint
-- One original assignee is allowed. Every other assignee must have a recorded grant.
CREATE VIEW approved_shared_accounts AS
SELECT m.account_id FROM account_assignments m
LEFT JOIN shared_work_accounts g USING(account_id,user_id)
GROUP BY m.account_id HAVING count(*)>1 AND count(*)-count(g.user_id)<=1;
--> statement-breakpoint
DROP TRIGGER dedicated_assignment_guard;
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
  SELECT RAISE(ABORT,'dedicated_taken') WHERE NOT EXISTS(
    SELECT 1 FROM shared_work_accounts WHERE account_id=NEW.account_id AND user_id=NEW.user_id
  ) AND (
    EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id)
    OR (EXISTS(
      SELECT 1 FROM account_assignments m JOIN dedicated_accounts a ON a.id=m.account_id
      WHERE m.user_id=NEW.user_id AND a.project_id=(SELECT project_id FROM accounts WHERE id=NEW.account_id)
    ) AND NOT EXISTS(
      SELECT 1 FROM additional_work_accounts WHERE account_id=NEW.account_id AND user_id=NEW.user_id
    )));
END;
--> statement-breakpoint
CREATE TRIGGER grant_shared_work_account AFTER INSERT ON shared_work_accounts
BEGIN
  SELECT RAISE(ABORT,'dedicated_unavailable') WHERE NOT EXISTS(
    SELECT 1 FROM wz_owner o JOIN users u ON u.id=o.user_id
    WHERE o.user_id=NEW.granted_by AND u.active=1 AND u.role='ADMIN'
  ) OR NOT EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id)
    OR EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id AND user_id=NEW.user_id)
    OR (EXISTS(SELECT 1 FROM dedicated_accounts WHERE id=NEW.account_id)
      AND NOT EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=NEW.account_id));
  INSERT INTO account_assignments(account_id,user_id) VALUES(NEW.account_id,NEW.user_id);
END;
--> statement-breakpoint
CREATE TRIGGER clear_shared_work_account AFTER DELETE ON account_assignments
BEGIN
  DELETE FROM shared_work_accounts WHERE account_id=OLD.account_id AND user_id=OLD.user_id;
END;
