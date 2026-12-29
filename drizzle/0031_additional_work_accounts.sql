-- Only explicit Super Admin grants can create an additional login. Keep the
-- assignment itself in account_assignments for all existing access and audit checks.
CREATE TABLE additional_work_accounts (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  granted_by TEXT NOT NULL REFERENCES users(id)
);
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
  SELECT RAISE(ABORT,'dedicated_taken') WHERE
    EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id)
    OR (EXISTS(
      SELECT 1 FROM account_assignments m JOIN dedicated_accounts a ON a.id=m.account_id
      WHERE m.user_id=NEW.user_id AND a.project_id=(SELECT project_id FROM accounts WHERE id=NEW.account_id)
    ) AND NOT EXISTS(
      SELECT 1 FROM additional_work_accounts WHERE account_id=NEW.account_id AND user_id=NEW.user_id
    ));
END;
--> statement-breakpoint
CREATE TRIGGER grant_additional_work_account AFTER INSERT ON additional_work_accounts
BEGIN
  SELECT RAISE(ABORT,'dedicated_unavailable') WHERE NOT EXISTS(
    SELECT 1 FROM wz_owner o JOIN users u ON u.id=o.user_id
    WHERE o.user_id=NEW.granted_by AND u.active=1 AND u.role='ADMIN'
  ) OR NOT EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=NEW.account_id);
  INSERT INTO account_assignments(account_id,user_id) VALUES(NEW.account_id,NEW.user_id);
END;
--> statement-breakpoint
CREATE TRIGGER clear_additional_work_account AFTER DELETE ON account_assignments
BEGIN
  DELETE FROM additional_work_accounts WHERE account_id=OLD.account_id AND user_id=OLD.user_id;
END;
--> statement-breakpoint
DROP TRIGGER dedicated_credential_guard;
--> statement-breakpoint
-- Editing existing credentials must still work for members with multiple logins.
-- Keep the guard against converting shared or duplicate trackers into new logins.
CREATE TRIGGER dedicated_credential_guard BEFORE INSERT ON work_account_credentials
WHEN (SELECT count(*) FROM account_assignments WHERE account_id=NEW.account_id)>1
  OR (NOT EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=NEW.account_id)
    AND EXISTS(SELECT 1 FROM account_assignments m JOIN account_assignments other USING(user_id)
      JOIN dedicated_accounts a ON a.id=other.account_id
      WHERE m.account_id=NEW.account_id AND other.account_id<>m.account_id
        AND a.project_id=(SELECT project_id FROM accounts WHERE id=NEW.account_id)))
BEGIN SELECT RAISE(ABORT,'dedicated_taken'); END;
