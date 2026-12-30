-- A Super Admin may approve existing tracker assignments without rewriting them.
-- New recipients still go through the normal assignment guard and audit triggers.
DROP TRIGGER grant_shared_work_account;
--> statement-breakpoint
CREATE TRIGGER grant_shared_work_account AFTER INSERT ON shared_work_accounts
BEGIN
  SELECT RAISE(ABORT,'dedicated_unavailable') WHERE NOT EXISTS(
    SELECT 1 FROM wz_owner o JOIN users u ON u.id=o.user_id
    WHERE o.user_id=NEW.granted_by AND u.active=1 AND u.role='ADMIN'
  ) OR NOT EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id);
  SELECT RAISE(ABORT,'dedicated_unavailable') WHERE
    CASE WHEN EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id AND user_id=NEW.user_id)
    THEN EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=NEW.account_id)
      OR (SELECT count(*) FROM account_assignments WHERE account_id=NEW.account_id)<2
    ELSE EXISTS(SELECT 1 FROM dedicated_accounts WHERE id=NEW.account_id)
      AND NOT EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=NEW.account_id)
    END;
  INSERT INTO account_assignments(account_id,user_id)
    SELECT NEW.account_id,NEW.user_id
    WHERE NOT EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id AND user_id=NEW.user_id);
END;
--> statement-breakpoint
DROP TRIGGER dedicated_credential_guard;
--> statement-breakpoint
-- First-time sharing requires an explicit grant for every current recipient, including
-- the original owner. Retain the existing duplicate guard for individual logins.
CREATE TRIGGER dedicated_credential_guard BEFORE INSERT ON work_account_credentials
WHEN CASE WHEN (SELECT count(*) FROM account_assignments WHERE account_id=NEW.account_id)>1
  THEN EXISTS(
    SELECT 1 FROM account_assignments m LEFT JOIN shared_work_accounts g USING(account_id,user_id)
    WHERE m.account_id=NEW.account_id AND g.user_id IS NULL
  )
  ELSE NOT EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=NEW.account_id)
    AND EXISTS(SELECT 1 FROM account_assignments m JOIN account_assignments other USING(user_id)
      JOIN dedicated_accounts a ON a.id=other.account_id
      WHERE m.account_id=NEW.account_id AND other.account_id<>m.account_id
        AND a.project_id=(SELECT project_id FROM accounts WHERE id=NEW.account_id))
  END
BEGIN SELECT RAISE(ABORT,'dedicated_taken'); END;
