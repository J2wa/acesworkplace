-- migrate-disable-fk
-- Allow direct Workzone project offers in p5_assignments without a mandatory ACES Leads wz_links row.
-- Keep wz_links projects strictly bound to verified p5_people identities in p5_current.
DROP TRIGGER IF EXISTS p5_cleanup;--> statement-breakpoint
DROP VIEW IF EXISTS p5_ready;--> statement-breakpoint
DROP VIEW IF EXISTS p5_members;--> statement-breakpoint
DROP VIEW IF EXISTS p5_eligible;--> statement-breakpoint
DROP VIEW IF EXISTS p5_current;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_assignments (
  id TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  project TEXT REFERENCES projects(id),
  role TEXT NOT NULL,
  current_offer TEXT,
  manager TEXT,
  ended INTEGER,
  UNIQUE(person, project)
);--> statement-breakpoint
DROP TABLE IF EXISTS p5_assignments_v2;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_assignments_v2 (
  id TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  project TEXT REFERENCES projects(id),
  role TEXT NOT NULL,
  current_offer TEXT,
  manager TEXT,
  ended INTEGER,
  UNIQUE(person, project)
);--> statement-breakpoint
INSERT INTO p5_assignments_v2(id, person, project, role, current_offer, manager, ended)
  SELECT id, person, project, role, current_offer, manager, ended FROM p5_assignments;--> statement-breakpoint
DROP TABLE p5_assignments;--> statement-breakpoint
ALTER TABLE p5_assignments_v2 RENAME TO p5_assignments;--> statement-breakpoint
CREATE VIEW p5_current AS SELECT a.id assignment,a.person person_id,a.project project_id,a.role,a.manager,
 COALESCE(p.employee, CASE WHEN NOT EXISTS(SELECT 1 FROM wz_links l WHERE l.project_id=a.project) AND EXISTS(SELECT 1 FROM users u WHERE u.id=a.person AND u.role='EMPLOYEE') THEN a.person ELSE NULL END) employee_id,
 o.id offer,o.version,o.terms,o.start,o.end,o.hours,o.expires,o.qualification passed_test,
 d.decision,CASE WHEN d.decision IS NULL THEN 'pending' WHEN a.manager IS NULL THEN 'signed' ELSE 'active' END stage
 FROM p5_assignments a JOIN p5_offers o ON o.id=a.current_offer AND o.assignment=a.id
 LEFT JOIN p5_people p ON p.person=a.person AND p.approved_by IS NOT NULL
 LEFT JOIN p5_decisions d ON d.offer=o.id AND d.signer=a.person AND d.digest=o.digest
 WHERE a.ended IS NULL AND (d.decision='sign' OR (d.decision IS NULL AND o.expires>unixepoch('subsec')*1000))
 AND o.end>=date('now','+8 hours');--> statement-breakpoint
CREATE VIEW p5_eligible AS SELECT f.* FROM p5_current f JOIN users u ON u.id=f.employee_id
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
 AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id);--> statement-breakpoint
CREATE VIEW p5_members AS SELECT f.* FROM p5_eligible f JOIN project_assignments m
 ON m.user_id=f.employee_id AND m.project_id=f.project_id JOIN wz_roles r ON r.user_id=m.user_id
 AND r.project_id=m.project_id AND r.role='Contributor' AND r.can_approve=0;--> statement-breakpoint
CREATE VIEW p5_ready AS SELECT f.* FROM p5_members f WHERE NOT EXISTS (
 SELECT 1 FROM wz_posts n WHERE n.scope IN ('',f.project_id) AND n.kind='Guideline' AND n.required=1
 AND n.publish<=unixepoch('subsec')*1000 AND (n.expires IS NULL OR n.expires>unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_posts v WHERE v.family=n.family AND v.revision>n.revision AND v.publish<=unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_receipts r WHERE r.post_id=n.id AND r.user_id=f.employee_id AND r.ack IS NOT NULL));--> statement-breakpoint
CREATE TRIGGER p5_cleanup AFTER DELETE ON project_assignments
 WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=OLD.project_id) BEGIN
 DELETE FROM account_assignments WHERE user_id=OLD.user_id AND account_id IN (SELECT id FROM accounts WHERE project_id=OLD.project_id);
 UPDATE p5_assignments SET manager=NULL WHERE project=OLD.project_id AND person IN (SELECT person FROM p5_people WHERE employee=OLD.user_id);
 UPDATE p5_dispatch SET state='cancelled' WHERE scope=OLD.project_id AND employee=OLD.user_id AND state='waiting';
 DELETE FROM wz_alerts WHERE scope=OLD.project_id AND recipient=OLD.user_id;
END;
