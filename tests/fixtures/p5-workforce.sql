-- Only for a fresh local P2 test store. No shared migration.
CREATE TABLE IF NOT EXISTS p5_nonces(id TEXT PRIMARY KEY, at INTEGER);
CREATE TABLE IF NOT EXISTS p5_codes(digest TEXT PRIMARY KEY, employee TEXT UNIQUE REFERENCES users, expires INTEGER);
CREATE TABLE IF NOT EXISTS p5_people(person TEXT PRIMARY KEY, employee TEXT UNIQUE REFERENCES users, approved_by TEXT REFERENCES users, restricted INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS p5_assignments(
 id TEXT PRIMARY KEY, person TEXT NOT NULL, project TEXT REFERENCES wz_links(project_id),
 role TEXT NOT NULL, current_offer TEXT, manager TEXT, ended INTEGER,
 UNIQUE(person,project));
CREATE TABLE IF NOT EXISTS p5_offers(
 id TEXT PRIMARY KEY, assignment TEXT REFERENCES p5_assignments, version INTEGER NOT NULL,
 staffing_version INTEGER NOT NULL, terms TEXT NOT NULL, digest TEXT NOT NULL,
 approver TEXT REFERENCES users, issued INTEGER NOT NULL, expires INTEGER NOT NULL,
 start TEXT NOT NULL, end TEXT NOT NULL, hours REAL NOT NULL, qualification TEXT NOT NULL,
 UNIQUE(assignment,version));
CREATE TABLE IF NOT EXISTS p5_decisions(offer TEXT PRIMARY KEY REFERENCES p5_offers,receipt TEXT UNIQUE NOT NULL,
 signer TEXT NOT NULL, signed_at INTEGER NOT NULL, decision TEXT NOT NULL,
 evidence TEXT, digest TEXT NOT NULL, project TEXT NOT NULL, assignment TEXT NOT NULL, version INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS p5_keep_terms BEFORE UPDATE ON p5_offers BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS p5_keep_offer BEFORE DELETE ON p5_offers BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS p5_keep_signature BEFORE UPDATE ON p5_decisions BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS p5_keep_record BEFORE DELETE ON p5_decisions BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TABLE IF NOT EXISTS p5_exit(employee TEXT PRIMARY KEY, id TEXT UNIQUE, decided_by TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS p5_revocations(exit_id TEXT REFERENCES p5_exit(id), app TEXT, state TEXT, attempts INTEGER DEFAULT 0, PRIMARY KEY(exit_id,app));
CREATE TABLE IF NOT EXISTS p5_dispatch(key TEXT PRIMARY KEY,review TEXT REFERENCES wz_recovery(retry_key), review_id TEXT NOT NULL,
 scope TEXT, employee TEXT, state TEXT);
CREATE TABLE IF NOT EXISTS p5_mail_mock(key TEXT PRIMARY KEY, operation TEXT, payload TEXT, state TEXT, link TEXT, request_id TEXT UNIQUE);
CREATE VIEW IF NOT EXISTS p5_current AS SELECT a.id assignment,a.person person_id,a.project project_id,a.role,a.manager,
 p.employee employee_id,o.id offer,o.version,o.terms,o.start,o.end,o.hours,o.expires,o.qualification passed_test,
 d.decision,CASE WHEN d.decision IS NULL THEN 'pending' WHEN a.manager IS NULL THEN 'signed' ELSE 'active' END stage
 FROM p5_assignments a JOIN p5_offers o ON o.id=a.current_offer AND o.assignment=a.id
 LEFT JOIN p5_people p ON p.person=a.person AND p.approved_by IS NOT NULL
 LEFT JOIN p5_decisions d ON d.offer=o.id AND d.signer=a.person AND d.digest=o.digest
 WHERE a.ended IS NULL AND (d.decision='sign' OR (d.decision IS NULL AND o.expires>unixepoch('subsec')*1000))
 AND o.end>=date('now','+8 hours');
CREATE VIEW IF NOT EXISTS p5_eligible AS SELECT f.* FROM p5_current f JOIN users u ON u.id=f.employee_id
 JOIN projects j ON j.id=f.project_id JOIN wz_staffing w ON w.project_id=j.id
 WHERE f.stage='active' AND f.start<=date('now','+8 hours') AND j.status='active'
 AND NOT EXISTS(SELECT 1 FROM json_each(w.needs) n WHERE json_extract(n.value,'$.role')=f.role
 AND json_extract(n.value,'$.qualificationTest')<>f.passed_test)
 AND EXISTS(SELECT 1 FROM p5_tests t WHERE t.person=f.person_id AND t.project=f.project_id AND t.passed=1 AND t.test=f.passed_test)
 AND u.active=1 AND u.role='EMPLOYEE' AND (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE (entity='users' AND entity_id=u.id) OR (entity='projects' AND entity_id=j.id))
 AND NOT EXISTS(SELECT 1 FROM user_onboarding WHERE user_id=u.id AND require_password_change=1)
 AND NOT EXISTS(SELECT 1 FROM contract_templates t WHERE NOT EXISTS(
 SELECT 1 FROM contract_assignments a JOIN contract_signatures s ON s.assignment_id=a.id
 WHERE a.template_id=t.id AND a.user_id=u.id))
 AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id);
CREATE VIEW IF NOT EXISTS p5_members AS SELECT f.* FROM p5_eligible f JOIN project_assignments m
 ON m.user_id=f.employee_id AND m.project_id=f.project_id JOIN wz_roles r ON r.user_id=m.user_id
 AND r.project_id=m.project_id AND r.role='Contributor' AND r.can_approve=0;

-- A P2 manager is appointed before the project link exists. Thereafter all new grants
-- on the linked project must come from the manager's approved activation.
CREATE TRIGGER IF NOT EXISTS p5_membership BEFORE INSERT ON project_assignments
 WHEN (EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 OR EXISTS(SELECT 1 FROM p5_people WHERE employee=NEW.user_id))
 AND NOT EXISTS(SELECT 1 FROM p5_eligible WHERE project_id=NEW.project_id AND employee_id=NEW.user_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_project_role BEFORE INSERT ON wz_roles
 WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND (NEW.role!='Contributor' OR NEW.can_approve!=0 OR NOT EXISTS(
 SELECT 1 FROM p5_eligible WHERE project_id=NEW.project_id AND employee_id=NEW.user_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_no_edit BEFORE UPDATE ON wz_roles WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_account BEFORE INSERT ON account_assignments WHEN EXISTS(
 SELECT 1 FROM accounts a JOIN wz_links w ON a.project_id=w.project_id WHERE a.id=NEW.account_id AND NOT EXISTS(
 SELECT 1 FROM p5_members WHERE project_id=a.project_id AND employee_id=NEW.user_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_task BEFORE INSERT ON task_entries WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND NOT EXISTS(SELECT 1 FROM p5_members WHERE project_id=NEW.project_id AND employee_id=NEW.user_id
 AND NEW.date BETWEEN start AND end AND EXISTS(SELECT 1 FROM account_assignments WHERE account_id=NEW.account_id AND user_id=NEW.user_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_no_move BEFORE UPDATE OF project_id,user_id,account_id ON task_entries
 WHEN (OLD.project_id!=NEW.project_id OR OLD.user_id!=NEW.user_id OR OLD.account_id!=NEW.account_id)
 AND EXISTS(SELECT 1 FROM wz_links WHERE project_id IN (OLD.project_id,NEW.project_id))
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_cleanup AFTER DELETE ON project_assignments BEGIN
 DELETE FROM account_assignments WHERE user_id=OLD.user_id AND account_id IN (SELECT id FROM accounts WHERE project_id=OLD.project_id);
 UPDATE p5_assignments SET manager=NULL WHERE project=OLD.project_id AND person IN (SELECT person FROM p5_people WHERE employee=OLD.user_id);
 UPDATE p5_dispatch SET state='cancelled' WHERE scope=OLD.project_id AND employee=OLD.user_id AND state='waiting';
 DELETE FROM wz_alerts WHERE scope=OLD.project_id AND recipient=OLD.user_id;
END;
CREATE TRIGGER IF NOT EXISTS p5_no_reopen BEFORE UPDATE ON users WHEN EXISTS(SELECT 1 FROM p5_exit WHERE employee=OLD.id) AND NEW.active=1
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TABLE IF NOT EXISTS p5_tests(person TEXT,project TEXT,test TEXT,examiner TEXT,passed INTEGER,
 PRIMARY KEY(person,project,test));

CREATE TABLE IF NOT EXISTS p5_profile_status(ref TEXT PRIMARY KEY, matching INTEGER);
CREATE VIEW IF NOT EXISTS p5_ready AS SELECT f.* FROM p5_members f WHERE NOT EXISTS (
 SELECT 1 FROM wz_posts n WHERE n.scope IN ('',f.project_id) AND n.kind='Guideline' AND n.required=1
 AND n.publish<=unixepoch('subsec')*1000 AND (n.expires IS NULL OR n.expires>unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_posts v WHERE v.family=n.family AND v.revision>n.revision AND v.publish<=unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_receipts r WHERE r.post_id=n.id AND r.user_id=f.employee_id AND r.ack IS NOT NULL));
CREATE TRIGGER IF NOT EXISTS p5_new_job BEFORE INSERT ON wz_jobs WHEN NEW.owner IS NOT NULL
 AND EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND NOT EXISTS(SELECT 1 FROM p5_ready WHERE employee_id=NEW.owner AND project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_assign_job BEFORE UPDATE ON wz_jobs WHEN NEW.owner IS NOT NULL
 AND (NEW.owner IS NOT OLD.owner OR NEW.stage IN ('Assigned','In Progress'))
 AND EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
 AND NOT EXISTS(SELECT 1 FROM p5_ready WHERE employee_id=NEW.owner AND project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
CREATE TRIGGER IF NOT EXISTS p5_cancel_notifications AFTER DELETE ON project_assignments BEGIN
 UPDATE p5_mail_mock SET state='cancelled' WHERE operation='mail.notify' AND state='queued'
 AND json_extract(payload,'$.projectId')=OLD.project_id AND json_extract(payload,'$.employeeId')=OLD.user_id;
 UPDATE p5_dispatch SET state='cancelled' WHERE scope=OLD.project_id AND employee=OLD.user_id AND state='queued';
END;
