CREATE TABLE IF NOT EXISTS wz_spaces(scope TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_staff(user_id TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE, code TEXT UNIQUE COLLATE NOCASE, department TEXT, position TEXT, start TEXT, employment TEXT, skills TEXT, languages TEXT, availability TEXT, photo TEXT);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_roles(project_id TEXT REFERENCES projects ON DELETE CASCADE, user_id TEXT REFERENCES users ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('Manager','Lead','QA','Contributor')), lead TEXT, training TEXT, target INTEGER, can_approve INTEGER DEFAULT 0, PRIMARY KEY(project_id,user_id));
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_revoke AFTER DELETE ON project_assignments BEGIN
 DELETE FROM wz_roles WHERE project_id=OLD.project_id AND user_id=OLD.user_id;
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_posts(id TEXT PRIMARY KEY, scope TEXT NOT NULL, family TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT, link TEXT, priority TEXT, pinned INTEGER, required INTEGER, publish INTEGER, expires INTEGER, event INTEGER, author TEXT REFERENCES users, change_note TEXT, UNIQUE(family,revision));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_publication ON wz_posts(scope,publish,kind);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_files(post_id TEXT PRIMARY KEY REFERENCES wz_posts ON DELETE CASCADE, filename TEXT NOT NULL, content BLOB NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_receipts(post_id TEXT REFERENCES wz_posts ON DELETE CASCADE,user_id TEXT REFERENCES users ON DELETE CASCADE,seen INTEGER,ack INTEGER,PRIMARY KEY(post_id,user_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_jobs(id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects ON DELETE CASCADE, label TEXT NOT NULL,batch TEXT,owner TEXT REFERENCES users,due TEXT,priority TEXT,stage TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1, created INTEGER, UNIQUE(project_id,label));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_work ON wz_jobs(owner,stage,due);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_reviews(id TEXT PRIMARY KEY,task_id TEXT NOT NULL, project_id TEXT NOT NULL, reviewer TEXT REFERENCES users,score INTEGER,category TEXT,feedback TEXT,decision TEXT,created INTEGER,version INTEGER, UNIQUE(task_id,version,reviewer,decision));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_scores ON wz_reviews(project_id,created);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_imports(run TEXT, actor TEXT REFERENCES users, scope TEXT, row_key TEXT, entity TEXT, outcome TEXT, created INTEGER, reversed INTEGER, PRIMARY KEY(run,actor,scope,row_key));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_runs ON wz_imports(scope,created);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_invites(user_id TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE, email TEXT NOT NULL, hash TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_templates(id TEXT PRIMARY KEY, name TEXT UNIQUE, config TEXT);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_alerts(id INTEGER PRIMARY KEY, recipient TEXT, scope TEXT, kind TEXT, title TEXT, destination TEXT, created INTEGER);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_inbox ON wz_alerts(recipient,created DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_preferences(user_id TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE, muted TEXT, seen INTEGER);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_memberships ON project_assignments(user_id,project_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_submissions ON task_entries(project_id,user_id,video_id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_membership AFTER INSERT ON project_assignments BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(NEW.user_id,NEW.project_id,'Project','Project assigned','overview',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_task AFTER UPDATE OF status ON task_entries WHEN OLD.status<>NEW.status BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(NEW.user_id,NEW.project_id,'Tasks','Task '||NEW.video_id||' · '||NEW.status||'','tasks',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_hours AFTER INSERT ON task_hour_reviews BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES((SELECT user_id FROM task_entries WHERE id=NEW.task_id),(SELECT project_id FROM task_entries WHERE id=NEW.task_id),'Hours','Hours '||NEW.status||'','Timesheets',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_hours_update AFTER UPDATE OF status ON task_hour_reviews WHEN OLD.status<>NEW.status BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES((SELECT user_id FROM task_entries WHERE id=NEW.task_id),(SELECT project_id FROM task_entries WHERE id=NEW.task_id),'Hours','Hours '||NEW.status||'','Timesheets',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_contract AFTER INSERT ON contract_assignments BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(NEW.user_id,'','Contracts','Contract assigned','Profile',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_work AFTER INSERT ON wz_jobs WHEN NEW.owner IS NOT NULL BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(NEW.owner,NEW.project_id,'Tasks','New assignment · '||NEW.label||'','tasks',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_transfer AFTER UPDATE OF owner ON wz_jobs WHEN NEW.owner IS NOT NULL AND NEW.owner IS NOT OLD.owner BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(NEW.owner,NEW.project_id,'Tasks','New assignment · '||NEW.label||'','tasks',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_notify_qa AFTER INSERT ON wz_reviews BEGIN
 INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES((SELECT user_id FROM task_entries WHERE id=NEW.task_id),NEW.project_id,'QA','New review feedback','quality',CAST(unixepoch('subsec')*1000 AS INTEGER));
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_owner(singleton INTEGER PRIMARY KEY CHECK(singleton=1),user_id TEXT UNIQUE NOT NULL REFERENCES users(id));
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_owner_protect BEFORE UPDATE ON users WHEN OLD.id=(SELECT user_id FROM wz_owner)
AND (NEW.email<>OLD.email OR NEW.role<>'ADMIN' OR NEW.active<>1)
BEGIN SELECT RAISE(ABORT,'protected_owner'); END;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_reviews_work ON wz_reviews(task_id, created DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_project_hours ON time_entries(project_id,start_ms,end_ms);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_required_guidelines BEFORE INSERT ON task_entries
WHEN EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND role='EMPLOYEE')
AND EXISTS(
 SELECT 1 FROM wz_posts n
 WHERE n.kind='Guideline' AND n.required=1 AND n.scope IN ('',NEW.project_id)
 AND n.publish<=unixepoch('subsec')*1000 AND (n.expires IS NULL OR n.expires>unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_posts v WHERE v.family=n.family AND v.revision>n.revision AND v.publish<=unixepoch('subsec')*1000)
 AND NOT EXISTS(SELECT 1 FROM wz_receipts r WHERE r.post_id=n.id AND r.user_id=NEW.user_id AND r.ack IS NOT NULL)
)
BEGIN SELECT RAISE(ABORT,'guideline_required'); END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_routing(
 task_id TEXT PRIMARY KEY REFERENCES task_entries ON DELETE CASCADE,
 reviewer TEXT NOT NULL REFERENCES users, assigned_by TEXT NOT NULL REFERENCES users, assigned INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wz_reviewer_queue ON wz_routing(reviewer,assigned);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wz_unassign_review AFTER DELETE ON project_assignments
BEGIN
 DELETE FROM wz_routing WHERE reviewer=OLD.user_id AND task_id IN (SELECT id FROM task_entries WHERE project_id=OLD.project_id);
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wz_task_fields(task_id TEXT PRIMARY KEY REFERENCES task_entries ON DELETE CASCADE, details TEXT NOT NULL);
