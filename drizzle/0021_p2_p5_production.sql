-- Production-ready P2 + P5 schema migration (idempotent, Turso/libSQL compatible).
-- Omits test-only fixture_assignments. Run via `npm run db:migrate`.
CREATE TABLE IF NOT EXISTS wz_appointments (
  handoff TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  creator TEXT NOT NULL,
  manager TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_links (
  handoff TEXT PRIMARY KEY,
  opportunity TEXT NOT NULL,
  project_id TEXT UNIQUE NOT NULL,
  creator TEXT NOT NULL,
  digest TEXT NOT NULL,
  terms TEXT NOT NULL,
  created INTEGER NOT NULL,
  accepted_audio_seconds INTEGER,
  billable_units REAL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_staffing (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  needs TEXT NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_recovery (
  retry_key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL,
  subject TEXT NOT NULL,
  owner TEXT NOT NULL,
  created INTEGER NOT NULL,
  result TEXT NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_inbox_ids (
  source TEXT,
  event_id TEXT,
  PRIMARY KEY(source, event_id)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_cursors (
  stream TEXT PRIMARY KEY,
  sequence INTEGER NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_service_nonces (
  scope TEXT NOT NULL,
  id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(scope, id)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_wz_service_nonces_exp ON wz_service_nonces(scope, expires_at);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_nonces (
  id TEXT PRIMARY KEY,
  at INTEGER
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_codes (
  digest TEXT PRIMARY KEY,
  employee TEXT UNIQUE REFERENCES users,
  expires INTEGER
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_people (
  person TEXT PRIMARY KEY,
  employee TEXT UNIQUE REFERENCES users,
  approved_by TEXT REFERENCES users,
  restricted INTEGER NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_assignments (
  id TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  project TEXT REFERENCES wz_links(project_id),
  role TEXT NOT NULL,
  current_offer TEXT,
  manager TEXT,
  ended INTEGER,
  UNIQUE(person, project)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_offers (
  id TEXT PRIMARY KEY,
  assignment TEXT REFERENCES p5_assignments,
  version INTEGER NOT NULL,
  staffing_version INTEGER NOT NULL,
  terms TEXT NOT NULL,
  digest TEXT NOT NULL,
  approver TEXT REFERENCES users,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  start TEXT NOT NULL,
  end TEXT NOT NULL,
  hours REAL NOT NULL,
  qualification TEXT NOT NULL,
  UNIQUE(assignment, version)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_decisions (
  offer TEXT PRIMARY KEY REFERENCES p5_offers,
  receipt TEXT UNIQUE NOT NULL,
  signer TEXT NOT NULL,
  signed_at INTEGER NOT NULL,
  decision TEXT NOT NULL,
  evidence TEXT,
  digest TEXT NOT NULL,
  project TEXT NOT NULL,
  assignment TEXT NOT NULL,
  version INTEGER NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_exit (
  employee TEXT PRIMARY KEY,
  id TEXT UNIQUE,
  decided_by TEXT,
  created INTEGER
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_revocations (
  exit_id TEXT REFERENCES p5_exit(id),
  app TEXT,
  state TEXT,
  attempts INTEGER DEFAULT 0,
  PRIMARY KEY(exit_id, app)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_dispatch (
  key TEXT PRIMARY KEY,
  review TEXT REFERENCES wz_recovery(retry_key),
  review_id TEXT NOT NULL,
  scope TEXT,
  employee TEXT,
  state TEXT
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_mail_mock (
  key TEXT PRIMARY KEY,
  operation TEXT,
  payload TEXT,
  state TEXT,
  link TEXT,
  request_id TEXT UNIQUE
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_tests (
  person TEXT,
  project TEXT,
  test TEXT,
  examiner TEXT,
  passed INTEGER,
  PRIMARY KEY(person, project, test)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_profile_status (
  ref TEXT PRIMARY KEY,
  matching INTEGER
);--> statement-breakpoint
CREATE VIEW IF NOT EXISTS p5_current AS SELECT a.id assignment,a.person person_id,a.project project_id,a.role,a.manager,
 p.employee employee_id,o.id offer,o.version,o.terms,o.start,o.end,o.hours,o.expires,o.qualification passed_test,
 d.decision,CASE WHEN d.decision IS NULL THEN 'pending' WHEN a.manager IS NULL THEN 'signed' ELSE 'active' END stage
 FROM p5_assignments a JOIN p5_offers o ON o.id=a.current_offer AND o.assignment=a.id
 LEFT JOIN p5_people p ON p.person=a.person AND p.approved_by IS NOT NULL
 LEFT JOIN p5_decisions d ON d.offer=o.id AND d.signer=a.person AND d.digest=o.digest
 WHERE a.ended IS NULL AND (d.decision='sign' OR (d.decision IS NULL AND o.expires>unixepoch('subsec')*1000))
 AND o.end>=date('now','+8 hours');--> statement-breakpoint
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
 AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id);--> statement-breakpoint
CREATE VIEW IF NOT EXISTS p5_members AS SELECT f.* FROM p5_eligible f JOIN project_assignments m
 ON m.user_id=f.employee_id AND m.project_id=f.project_id JOIN wz_roles r ON r.user_id=m.user_id
 AND r.project_id=m.project_id AND r.role='Contributor' AND r.can_approve=0;--> statement-breakpoint
CREATE VIEW IF NOT EXISTS p5_ready AS SELECT f.* FROM p5_members f WHERE NOT EXISTS (
 SELECT 1 FROM wz_posts n WHERE n.scope IN ('',f.project_id) AND n.kind='Guideline' AND n.required=1
 AND n.publish<=unixepoch('subsec')*1000 AND (n.expires IS NULL OR n.expires>unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_posts v WHERE v.family=n.family AND v.revision>n.revision AND v.publish<=unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_receipts r WHERE r.post_id=n.id AND r.user_id=f.employee_id AND r.ack IS NOT NULL));--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_keep_terms BEFORE UPDATE ON p5_offers BEGIN SELECT RAISE(ABORT,'immutable'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_keep_offer BEFORE DELETE ON p5_offers BEGIN SELECT RAISE(ABORT,'immutable'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_keep_signature BEFORE UPDATE ON p5_decisions BEGIN SELECT RAISE(ABORT,'immutable'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_keep_record BEFORE DELETE ON p5_decisions BEGIN SELECT RAISE(ABORT,'immutable'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_cleanup AFTER DELETE ON project_assignments
 WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=OLD.project_id) BEGIN
 DELETE FROM account_assignments WHERE user_id=OLD.user_id AND account_id IN (SELECT id FROM accounts WHERE project_id=OLD.project_id);
 UPDATE p5_assignments SET manager=NULL WHERE project=OLD.project_id AND person IN (SELECT person FROM p5_people WHERE employee=OLD.user_id);
 UPDATE p5_dispatch SET state='cancelled' WHERE scope=OLD.project_id AND employee=OLD.user_id AND state='waiting';
 DELETE FROM wz_alerts WHERE scope=OLD.project_id AND recipient=OLD.user_id;
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_no_reopen BEFORE UPDATE ON users WHEN EXISTS(SELECT 1 FROM p5_exit WHERE employee=OLD.id) AND NEW.active=1
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS p5_cancel_notifications AFTER DELETE ON project_assignments
 WHEN EXISTS(SELECT 1 FROM wz_links WHERE project_id=OLD.project_id) BEGIN
 UPDATE p5_mail_mock SET state='cancelled' WHERE operation='mail.notify' AND state='queued'
 AND json_extract(payload,'$.projectId')=OLD.project_id AND json_extract(payload,'$.employeeId')=OLD.user_id;
 UPDATE p5_dispatch SET state='cancelled' WHERE scope=OLD.project_id AND employee=OLD.user_id AND state='queued';
END;
