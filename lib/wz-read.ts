import { platformUrl } from './platform-url';
import { z } from 'zod';
import { day, addDays, midnight } from './core.mjs';
import { guard, uid, date, type Context } from './wz-access';
import { isEvent } from './wz-common';
import { stmt } from './auth';

const visible = `NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=scope) AND (scope='' OR ? OR scope IN (SELECT project_id FROM project_assignments WHERE user_id=?))`;
const active = `publish<=? AND (expires IS NULL OR expires>?) AND NOT EXISTS(SELECT 1 FROM wz_posts newer WHERE newer.family=n.family AND newer.revision>n.revision AND newer.publish<=?)`;
export async function readZone(c: Context, url: URL) {
  const { tx, p, u, admin, manage, lead, review, approve } = c;
  const { view, page, from, to } = z
    .object({
      view: z.string().max(50).default('Home'),
      page: z.coerce.number().int().min(0).max(10000).default(0),
      from: date.default(addDays(day(), -29)),
      to: date.default(day()),
    })
    .parse(Object.fromEntries(url.searchParams));
  if (view === 'Directory' || view === 'Executive') {
    guard(view === 'Directory' || admin);
  }
  if (view === 'reports' || view === 'Executive') {
    guard((p && lead) || (!p && admin));
    guard(
      from && to && from <= to && midnight(to) - midnight(from) <= 366 * 86400000,
      'Choose up to one year.',
      400,
    );
  }
  const now = Date.now(),
    scope = [+admin, u.id],
    branch = p ? [p] : scope;
  const needsUserProfiles = Boolean(p) || view === 'Directory' || view === 'Executive';
  const hasUserProfiles = needsUserProfiles
    ? Boolean(
        (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_profiles'")).rows.length,
      )
    : false;

  const queries: { key: string; s: ReturnType<typeof stmt> }[] = [
    {
      key: 'projects',
      s: stmt(
        `SELECT p.id,p.name,p.description,p.status,p.color,p.pay_basis,p.hourly_target,t.target,
 COALESCE((SELECT r.role FROM wz_roles r WHERE r.project_id=p.id AND r.user_id=?), ?) my_role,
 json_extract(s.data,'$.category') category,json_extract(s.data,'$.status') phase,json_extract(s.data,'$.cover') cover,json_extract(s.data,'$.icon') icon,json_extract(s.data,'$.start') start,json_extract(s.data,'$.due') due,
 (SELECT count(*) FROM project_assignments a JOIN users u ON u.id=a.user_id WHERE a.project_id=p.id AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)) size,
 (SELECT group_concat(u.name,', ') FROM wz_roles r JOIN users u ON u.id=r.user_id WHERE r.project_id=p.id AND r.role='Manager' AND u.active=1) managers,
 (SELECT count(*) FROM task_entries x WHERE x.project_id=p.id AND x.status='APPROVED') approved,
 (SELECT count(*) FROM task_entries x WHERE x.project_id=p.id AND x.status='PENDING') pending,
 (SELECT count(*) FROM task_entries x WHERE x.project_id=p.id AND x.status='RETURNED') returned,
 (SELECT count(*) FROM task_entries x WHERE x.project_id=p.id AND x.status!='FAILED') submitted_total,
 (SELECT coalesce(sum(end_ms-start_ms),0)/3600000.0 FROM time_entries x WHERE x.project_id=p.id AND x.end_ms IS NOT NULL) hours,
 (SELECT title FROM wz_posts n WHERE n.scope=p.id AND kind='Announcement' AND ${active} ORDER BY publish DESC LIMIT 1) latest
 FROM projects p LEFT JOIN wz_spaces s ON s.scope=p.id LEFT JOIN project_task_targets t ON t.project_id=p.id
 WHERE NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.id)
 AND (? OR p.id IN (SELECT project_id FROM project_assignments WHERE user_id=?)) ORDER BY p.name`,
        u.id,
        admin ? 'Admin' : 'Contributor',
        now,
        now,
        now,
        ...scope,
      ),
    },
    { key: 'space', s: stmt('SELECT data,version FROM wz_spaces WHERE scope=?', p) },
    {
      key: 'posts',
      s: stmt(
        `SELECT n.*,r.seen,r.ack,f.filename,(SELECT count(*) FROM wz_receipts WHERE post_id=n.id AND ack IS NOT NULL) acknowledged,
 (SELECT count(*) FROM wz_receipts WHERE post_id=n.id) readers FROM wz_posts n LEFT JOIN wz_receipts r ON r.post_id=n.id AND r.user_id=? LEFT JOIN wz_files f ON f.post_id=n.id
 WHERE ${p ? 'n.scope=?' : visible} AND ${active} ORDER BY (required=1 AND r.ack IS NULL) DESC,pinned DESC,publish DESC LIMIT 300`,
        u.id,
        ...branch,
        now,
        now,
        now,
      ),
    },
    { key: 'settings', s: stmt('SELECT * FROM wz_preferences WHERE user_id=?', u.id) },
    {
      key: 'inbox',
      s: stmt(
        `SELECT * FROM wz_alerts WHERE recipient=? AND created<=? AND ${visible} UNION ALL SELECT 'inv:' || id,user_id,'','Payroll','New invoice available','Payroll',paid_at FROM payment_invoices WHERE user_id=? AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='invoices' AND d.entity_id=id) ORDER BY created DESC LIMIT 150`,
        u.id,
        now,
        ...scope,
        u.id,
      ),
    },
    {
      key: 'returned_tasks',
      s: stmt(
        `SELECT t.id,t.project_id,t.video_id,t.date,t.updated_at,t.notes,p.name AS project_name,
          (SELECT feedback FROM wz_reviews WHERE task_id=t.id ORDER BY created DESC LIMIT 1) AS feedback
         FROM task_entries t JOIN projects p ON p.id=t.project_id
         WHERE t.user_id=? AND t.status='RETURNED'
           AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=t.project_id)
         ORDER BY t.updated_at DESC LIMIT 30`,
        u.id,
      ),
    },
    {
      key: 'jobs',
      s: stmt(
        `SELECT j.*,u.name owner_name,t.id task,t.status,t.version task_version,CASE WHEN t.status='APPROVED' THEN CASE WHEN j.stage='Completed' THEN 'Completed' ELSE 'Approved' END WHEN t.status='RETURNED' THEN 'Revision Required' WHEN t.status='FAILED' THEN 'Failed' WHEN t.status='PENDING' THEN CASE WHEN j.stage='QA Review' THEN 'QA Review' ELSE 'Submitted' END ELSE j.stage END current
 FROM wz_jobs j LEFT JOIN users u ON u.id=j.owner LEFT JOIN task_entries t ON t.id=(SELECT x.id FROM task_entries x WHERE x.project_id=j.project_id AND x.user_id=j.owner AND x.video_id=j.label ORDER BY created_at DESC LIMIT 1)
 WHERE ${p ? 'j.project_id=?' : 'j.project_id IN (SELECT project_id FROM project_assignments WHERE user_id=?)'} AND (? OR j.owner=? OR (j.owner IS NULL AND ?)) ORDER BY j.due='',j.due,j.created DESC LIMIT 101 OFFSET ?`,
        p || u.id,
        +(!!p && lead),
        u.id,
        +!!p,
        page * 100,
      ),
    },
    {
      key: 'recent',
      s: stmt(
        `SELECT t.id,t.video_id,t.status,t.date,t.project_id,t.updated_at FROM task_entries t WHERE t.user_id=? AND (?='' OR t.project_id=?) ORDER BY updated_at DESC LIMIT 10`,
        u.id,
        p,
        p,
      ),
    },
  ];

  if (view === 'Home') {
    queries.push({
      key: 'personal',
      s: stmt(
        "SELECT count(*) submitted,coalesce(sum(status='PENDING'),0) pending,coalesce(sum(status='RETURNED'),0) revised,coalesce(sum(status='APPROVED'),0) approved FROM task_entries WHERE user_id=?",
        u.id,
      ),
    });
  }
  if (manage && ['resources', 'guidelines', 'announcements', 'Resources', 'Calendar', 'Home'].includes(view)) {
    queries.push(
      {
        key: 'history',
        s: stmt(
          'SELECT id,family,title,kind,revision,publish,expires,change_note,body,link FROM wz_posts WHERE scope=? ORDER BY publish DESC LIMIT 200',
          p,
        ),
      },
      {
        key: 'receipts',
        s: stmt(
          'SELECT n.title,n.revision,u.name,r.seen,r.ack FROM wz_receipts r JOIN wz_posts n ON n.id=r.post_id JOIN users u ON u.id=r.user_id WHERE n.scope=? ORDER BY r.seen DESC LIMIT 500',
          p,
        ),
      },
    );
  }
  if (p) {
    queries.push(
      {
        key: 'guideline',
        s: stmt(
          `SELECT g.filename, g.size_bytes, g.uploaded_at, u.name AS uploaded_by_name
           FROM wz_project_guidelines g
           LEFT JOIN users u ON u.id = g.uploaded_by
           WHERE g.project_id = ?`,
          p,
        ),
      },
      {
        key: 'team',
        s: stmt(
          `SELECT u.id,u.name,coalesce(r.role,'Contributor') role,r.lead,CASE WHEN r.role IN ('Manager','Lead') OR u.role='ADMIN' THEN u.email ELSE NULL END AS contact_email,${lead || review ? "r.training,r.target,r.can_approve,s.availability,(SELECT count(*) FROM wz_jobs WHERE owner=u.id AND project_id=a.project_id AND stage<>'Completed') workload," : ''}${hasUserProfiles ? "CASE WHEN up.photo_updated_at IS NOT NULL THEN '/api/profile/photo/' || u.id || '?v=' || up.photo_updated_at ELSE s.photo END" : 's.photo'} AS photo FROM project_assignments a JOIN users u ON a.user_id=u.id LEFT JOIN wz_roles r ON r.user_id=u.id AND r.project_id=a.project_id LEFT JOIN wz_staff s ON s.user_id=u.id${hasUserProfiles ? ' LEFT JOIN user_profiles up ON up.user_id=u.id' : ''} WHERE a.project_id=? AND u.active=1 ORDER BY u.name`,
          p,
        ),
      },
    );
    if (manage && view === 'team') {
      queries.push({
        key: 'candidates',
        s: stmt("SELECT id,name FROM users WHERE role='EMPLOYEE' AND active=1 ORDER BY name"),
      });
    }
    if (manage && view === 'settings') {
      queries.push({
        key: 'accounts',
        s: stmt(
          `SELECT a.id,a.name,a.active,a.sheet_tab,group_concat(m.user_id,'|') members FROM accounts a LEFT JOIN account_assignments m ON a.id=m.account_id WHERE a.project_id=? AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=a.id) GROUP BY a.id`,
          p,
        ),
      });
    }
    if (view === 'quality' || view === 'tasks') {
      queries.push(
        {
          key: 'queue',
          s: stmt(
            `SELECT t.id,t.project_id,t.account_id,t.duration_seconds,t.pay_basis,t.video_id,t.date,t.status,t.version,t.notes,t.user_id,t.updated_at,u.name,a.name account,route.reviewer assigned_qa,fields.details,
 r.score,r.category,r.feedback,r.decision FROM task_entries t JOIN users u ON u.id=t.user_id JOIN accounts a ON a.id=t.account_id LEFT JOIN wz_routing route ON route.task_id=t.id LEFT JOIN wz_task_fields fields ON fields.task_id=t.id LEFT JOIN wz_reviews r ON r.id=(SELECT id FROM wz_reviews WHERE task_id=t.id ORDER BY created DESC LIMIT 1)
 WHERE t.project_id=? AND (? OR t.user_id=?) AND (? OR route.reviewer IS NULL OR route.reviewer=? OR t.user_id=?) ORDER BY t.status='PENDING' DESC,t.updated_at DESC LIMIT 101 OFFSET ?`,
            p,
            +(review || lead),
            u.id,
            +lead,
            u.id,
            u.id,
            page * 100,
          ),
        },
        {
          key: 'reviews',
          s: stmt(
            `SELECT r.id,r.task_id,r.reviewer,t.video_id,t.user_id AS contributor_id,t.date AS task_date,r.version AS task_version,u.name,r.score,r.category,r.feedback,r.decision,r.created FROM wz_reviews r JOIN task_entries t ON t.id=r.task_id JOIN users u ON u.id=r.reviewer LEFT JOIN wz_routing route ON route.task_id=r.task_id WHERE r.project_id=? AND (? OR t.user_id=?) AND (? OR route.reviewer IS NULL OR route.reviewer=? OR t.user_id=?) ORDER BY r.created DESC LIMIT 300`,
            p,
            +(review || lead),
            u.id,
            +lead,
            u.id,
            u.id,
          ),
        },
      );
    }
  }
  if (view === 'Directory' || view === 'Executive') {
    queries.push({
      key: 'people',
      s: stmt(
        `SELECT u.id,u.name,s.department,s.position,${hasUserProfiles ? "CASE WHEN up.photo_updated_at IS NOT NULL THEN '/api/profile/photo/' || u.id || '?v=' || up.photo_updated_at ELSE s.photo END" : 's.photo'} AS photo${
          admin
            ? `,s.code,s.start,s.skills,s.languages,s.employment,s.availability,u.active,u.email,u.role,u.password_hash IS NULL pending,
 (SELECT group_concat(p.name||' · '||coalesce(r.role,'Contributor')) FROM project_assignments a JOIN projects p ON p.id=a.project_id LEFT JOIN wz_roles r USING(project_id,user_id) WHERE a.user_id=u.id) projects,
 (SELECT group_concat(distinct training) FROM wz_roles WHERE user_id=u.id) training,(SELECT group_concat(distinct lead) FROM wz_roles WHERE user_id=u.id) lead,
 (SELECT count(*) FROM task_entries WHERE user_id=u.id AND status='APPROVED') approved,
 (SELECT count(*) FROM contract_templates t WHERE NOT EXISTS(SELECT 1 FROM contract_assignments a JOIN contract_signatures cs ON cs.assignment_id=a.id WHERE a.template_id=t.id AND a.user_id=u.id)) unsigned`
            : ''
        }
 FROM users u LEFT JOIN wz_staff s ON s.user_id=u.id${hasUserProfiles ? ' LEFT JOIN user_profiles up ON up.user_id=u.id' : ''} WHERE NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id) AND (? OR u.active=1) ORDER BY u.name`,
        +admin,
      ),
    });
  }
  if (view === 'reports' || view === 'Executive') {
    const where = p ? ' AND t.project_id=?' : '',
      args = p ? [p] : [];
    queries.push({
      key: 'production',
      s: stmt(
        `WITH facts AS (
 SELECT t.project_id,t.user_id,t.date,1 submitted,t.status='APPROVED' approved,t.status='PENDING' pending,t.status='FAILED' failed,t.status='RETURNED' revised,
 EXISTS(SELECT 1 FROM payment_tasks WHERE task_id=t.id AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='invoices' AND d.entity_id=invoice_id) UNION ALL SELECT 1 FROM payment_times WHERE time_entry_id IN (SELECT id FROM time_entries WHERE task_id=t.id) AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='invoices' AND d.entity_id=invoice_id)) paid,0 hours,0 assigned,0 overdue,
 (SELECT score FROM wz_reviews WHERE task_id=t.id ORDER BY created DESC LIMIT 1) score
 FROM task_entries t WHERE t.date BETWEEN ? AND ? ${where}
 UNION ALL SELECT t.project_id,t.user_id,date(t.start_ms/1000,'unixepoch','+8 hours'),0,0,0,0,0,0,(t.end_ms-t.start_ms)/3600000.0,0,0,NULL FROM time_entries t WHERE t.end_ms IS NOT NULL AND t.start_ms>=? AND t.start_ms<? ${where}
 UNION ALL SELECT t.project_id,t.owner,date(t.created/1000,'unixepoch','+8 hours'),0,0,0,0,0,0,0,1,t.due<>'' AND t.due<? AND t.stage<>'Completed' AND NOT EXISTS(SELECT 1 FROM task_entries x WHERE x.project_id=t.project_id AND x.user_id=t.owner AND x.video_id=t.label AND x.status='APPROVED'),NULL FROM wz_jobs t WHERE t.created>=? AND t.created<? ${where})
 SELECT project_id,user_id,date,u.name,sum(submitted) submitted,sum(approved) approved,sum(pending) pending,sum(failed) failed,sum(revised) revised,sum(paid) paid,sum(hours) hours,sum(assigned) assigned,sum(overdue) overdue,sum(score) points,count(score) scored FROM facts LEFT JOIN users u ON u.id=user_id GROUP BY project_id,user_id,date`,
        from,
        to,
        ...args,
        midnight(from),
        midnight(to) + 86400000,
        ...args,
        day(),
        midnight(from),
        midnight(to) + 86400000,
        ...args,
      ),
    });
  }
  if (manage && ['Bulk', 'settings'].includes(view)) {
    queries.push({
      key: 'runs',
      s: stmt(
        `SELECT run,max(created) created,count(*) processed,sum(outcome='created') added,count(reversed) reversed FROM wz_imports WHERE scope=? AND actor=? GROUP BY run ORDER BY created DESC LIMIT 50`,
        p,
        u.id,
      ),
    });
  }
  if (admin && view === 'settings') {
    queries.push({ key: 'templates', s: stmt('SELECT * FROM wz_templates') });
  }

  const batchRows = await tx.batch(queries.map((q) => q.s));
  const map = Object.fromEntries(queries.map((q, i) => [q.key, batchRows[i].rows])) as Record<
    string,
    typeof batchRows[number]['rows']
  >;
  const { projects, space, posts, settings, inbox, returned_tasks = [], jobs, recent } = map;
  const config = JSON.parse(String(space[0]?.data || '{}'));
  if (!admin && !platformUrl(config.work)) delete config.work;
  if (!manage) {
    delete config.client;
    delete config.calibration;
  }
  const projectNameById = new Map(projects.map((x) => [String(x.id), String(x.name)]));
  const muted: string[] = JSON.parse(String(settings[0]?.muted || '[]'));
  const todayStr = day();
  const soonStr = addDays(todayStr, 3);
  const notices: Array<Record<string, unknown>> = [
    ...inbox.map((row): Record<string, unknown> => {
      const rawId = row.id != null ? String(row.id) : '';
      const nid = rawId
        ? rawId.startsWith('inv:')
          ? rawId
          : `alert:${rawId}`
        : `inbox:${String(row.kind ?? '')}:${String(row.title ?? '')}:${String(row.created ?? '')}`;
      const title = String(row.title ?? '');
      const kind = String(row.kind ?? '');
      const isUrgent = /escalat|overdue|urgent/i.test(title);
      const isActionable = /review assignment|return|action|required/i.test(title) || kind === 'QA';
      const scope = String(row.scope ?? '');
      return {
        ...row,
        nid,
        urgency: isUrgent ? 'urgent' : isActionable ? 'actionable' : 'informational',
        project_name: scope ? (projectNameById.get(scope) ?? '') : '',
      };
    }),
    ...projects
      .filter(
        (x) =>
          x.due && String(x.due) <= soonStr && x.status === 'active',
      )
      .map((x) => {
        const due = String(x.due);
        const overdue = due < todayStr;
        return {
          nid: `proj-due:${String(x.id)}:${due}`,
          title: x.name + (overdue ? ' overdue since ' : ' due ') + due,
          scope: x.id,
          project_name: String(x.name ?? ''),
          kind: 'Deadlines',
          destination: 'overview',
          due,
          urgency: overdue ? 'urgent' : 'actionable',
          created: midnight(due) - 3 * 86400000,
        };
      }),
    ...posts.map((n) => {
      const needsAck = Boolean(n.required) && !n.ack;
      const priority = String(n.priority ?? 'Normal');
      const scope = String(n.scope ?? '');
      return {
        nid: `post:${String(n.id)}`,
        post_id: String(n.id),
        title: n.title,
        created: n.publish,
        scope,
        project_name: scope ? (projectNameById.get(scope) ?? '') : '',
        kind: n.kind === 'Announcement' ? 'Announcements' : 'Resources',
        pinned: Boolean(n.pinned),
        required: Boolean(n.required),
        ack: Boolean(n.ack),
        revision: Number(n.revision ?? 1),
        change_note: String(n.change_note ?? ''),
        urgency:
          priority === 'Urgent'
            ? 'urgent'
            : needsAck || priority === 'High'
              ? 'actionable'
              : 'informational',
        destination: isEvent(String(n.kind))
          ? 'Calendar'
          : n.kind === 'Announcement'
            ? 'announcements'
            : 'resources',
      };
    }),
    ...jobs
      .filter(
        (j) =>
          j.owner === u.id &&
          j.due &&
          String(j.due) <= soonStr &&
          !['Approved', 'Completed', 'Failed'].includes(String(j.current)),
      )
      .map((j) => {
        const due = String(j.due);
        const overdue = due < todayStr;
        const scope = String(j.project_id ?? '');
        return {
          nid: `job-due:${String(j.id)}`,
          title: j.label + (overdue ? ' overdue since ' : ' due ') + due,
          scope,
          project_name: scope ? (projectNameById.get(scope) ?? '') : '',
          kind: 'Deadlines',
          destination: 'tasks',
          video_id: String(j.label ?? ''),
          due,
          urgency: overdue ? 'urgent' : 'actionable',
          created: Math.max(Number(j.created), midnight(due) - 3 * 86400000),
        };
      }),
    ...returned_tasks.map((t) => ({
      nid: `returned:${String(t.id)}`,
      task_id: String(t.id),
      video_id: String(t.video_id ?? ''),
      title: `Task ${String(t.video_id)} returned for edits`,
      scope: String(t.project_id ?? ''),
      project_name: String(t.project_name ?? projectNameById.get(String(t.project_id)) ?? ''),
      kind: 'Tasks',
      destination: 'quality',
      change_note: String(t.feedback || t.notes || ''),
      urgency: 'actionable',
      created: Number(t.updated_at ?? now),
    })),
  ]
    .filter((n) => !muted.includes(String(n.kind)))
    .sort((a, b) => Number(b.created) - Number(a.created));
  const result: Record<string, unknown> = {
    me: u.id,
    projects,
    config,
    version: space[0]?.version || 0,
    posts,
    muted,
    notices,
    returned_tasks,
    seen: settings[0]?.seen || 0,
    jobs,
    recent,
    manage,
    lead,
    review,
    approve,
    admin,
  };
  if (map.personal) result.personal = map.personal[0];
  if (p) result.guideline = map.guideline?.[0] ?? null;
  if (map.history) result.history = map.history;
  if (map.receipts) result.receipts = map.receipts;
  if (map.team) result.team = map.team;
  if (map.candidates) result.candidates = map.candidates;
  if (map.accounts) result.accounts = map.accounts;
  if (map.queue) result.queue = map.queue;
  if (map.reviews) result.reviews = map.reviews;
  if (map.people) result.people = map.people;
  if (map.production) result.production = map.production;
  if (map.runs) result.runs = map.runs;
  if (map.templates)
    result.templates = map.templates.map((t) => ({
      ...t,
      config: JSON.parse(String(t.config)),
    }));
  return result;
}
export async function publication(c: Context, key: string) {
  const now = Date.now();
  const row = await c.first(
    `SELECT n.id FROM wz_posts n WHERE n.scope=? AND n.id=? AND ${active}`,
    c.p,
    uid.parse(key),
    now,
    now,
    now,
  );
  guard(row);
  return row;
}
export async function searchZone(c: Context, term: string) {
  const q = z.string().trim().min(2).max(100).parse(term).toLowerCase();
  const { admin, u, tx } = c,
    now = Date.now();
  const results = await tx.batch([
    stmt(
      `SELECT title AS name,scope AS id,CASE WHEN scope<>'' THEN 'Projects' WHEN kind='Announcement' THEN 'Home' WHEN event IS NOT NULL THEN 'Calendar' ELSE 'Resources' END page,
  CASE WHEN kind='Announcement' THEN 'announcements' ELSE 'resources' END tab FROM wz_posts n WHERE ${visible} AND ${active} AND instr(lower(n.title||' '||coalesce(n.body,'')),?)>0 ORDER BY publish DESC LIMIT 10`,
      +admin,
      u.id,
      now,
      now,
      now,
      q,
    ),
    stmt(
      `SELECT 'Task · '||t.video_id name,t.project_id id,'Projects' page,'tasks' tab FROM task_entries t WHERE instr(lower(t.video_id),?)>0 AND (? OR (t.user_id=? AND EXISTS(SELECT 1 FROM project_assignments a WHERE a.project_id=t.project_id AND a.user_id=?))) AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=t.project_id) ORDER BY t.updated_at DESC LIMIT 10`,
      q,
      +admin,
      u.id,
      u.id,
    ),
    stmt(
      `SELECT 'Directory · '||u.name name,'' id,'Directory' page FROM users u LEFT JOIN wz_staff s ON u.id=s.user_id WHERE u.active=1 AND instr(lower(u.name||' '||coalesce(s.department,'')),?)>0 AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id) LIMIT 10`,
      q,
    ),
  ]);
  return results.flatMap((x) => x.rows);
}
