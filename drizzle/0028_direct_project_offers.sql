-- execute-multiple
-- Allow direct Workzone project offers in p5_assignments without a mandatory ACES Leads wz_links row.
-- Keep wz_links projects strictly bound to verified p5_people identities in p5_current.
PRAGMA foreign_keys = OFF;--> statement-breakpoint
PRAGMA legacy_alter_table = ON;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS p5_assignments (
  id TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  project TEXT NOT NULL REFERENCES projects(id),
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
  project TEXT NOT NULL REFERENCES projects(id),
  role TEXT NOT NULL,
  current_offer TEXT,
  manager TEXT,
  ended INTEGER,
  UNIQUE(person, project)
);--> statement-breakpoint
INSERT OR IGNORE INTO p5_assignments_v2(id, person, project, role, current_offer, manager, ended)
  SELECT id, person, project, role, current_offer, manager, ended FROM p5_assignments;--> statement-breakpoint
DROP TABLE p5_assignments;--> statement-breakpoint
ALTER TABLE p5_assignments_v2 RENAME TO p5_assignments;--> statement-breakpoint
DROP VIEW IF EXISTS p5_current;--> statement-breakpoint
CREATE VIEW p5_current AS SELECT a.id assignment,a.person person_id,a.project project_id,a.role,a.manager,
 COALESCE(p.employee, CASE WHEN NOT EXISTS(SELECT 1 FROM wz_links l WHERE l.project_id=a.project) AND EXISTS(SELECT 1 FROM users u WHERE u.id=a.person AND u.role='EMPLOYEE') THEN a.person ELSE NULL END) employee_id,
 o.id offer,o.version,o.terms,o.start,o.end,o.hours,o.expires,o.qualification passed_test,
 d.decision,CASE WHEN d.decision IS NULL THEN 'pending' WHEN a.manager IS NULL THEN 'signed' ELSE 'active' END stage
 FROM p5_assignments a JOIN p5_offers o ON o.id=a.current_offer AND o.assignment=a.id
 LEFT JOIN p5_people p ON p.person=a.person AND p.approved_by IS NOT NULL
 LEFT JOIN p5_decisions d ON d.offer=o.id AND d.signer=a.person AND d.digest=o.digest
 WHERE a.ended IS NULL AND (d.decision='sign' OR (d.decision IS NULL AND o.expires>unixepoch('subsec')*1000))
 AND o.end>=date('now','+8 hours');--> statement-breakpoint
PRAGMA legacy_alter_table = OFF;--> statement-breakpoint
PRAGMA foreign_keys = ON;
