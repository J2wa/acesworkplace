import { platformUrl } from './platform-url';
import { pilot } from './p5-local';
import { z } from 'zod';
import { localFoundation, localFoundationStore } from './wz-handoff';
import { foundationAction, foundationPage } from './wz-foundation';
import { stmt, id, fail } from './auth';
import { midnight } from './core.mjs';
import { returnInTransaction } from './return-task';
import {
  transaction,
  context,
  guard,
  uid,
  date,
  short,
  link,
  webLink,
  superAdmin,
  type Actor,
  type Context,
} from './wz-access';
import { roles, statuses, kinds, isEvent, topics, modules, widgets } from './wz-common';
import { processRows, reverse, invite } from './wz-import';
import { readZone, publication, searchZone } from './wz-read';
import {
  ensureProjectGuidelineSchema,
  readGuidelineUpload,
  toPdfUint8Array,
  guidelinePdfResponse,
} from './wz-guidelines';

const number = z.number().int().min(0).max(1000000000),
  percent = number.max(100);
const copy = z.string().trim().max(12000);
const layout = (allowed: string[]) =>
  z
    .array(short)
    .max(20)
    .refine((v) => new Set(v).size === v.length && v.every((x) => allowed.includes(x)));
const template = z
  .object({
    category: short,
    fields: copy,
    quality: copy,
    workflow: copy,
    metrics: copy,
    guidelines: copy,
    daily: number,
    weekly: number,
    threshold: percent,
    sample: percent,
  })
  .partial();
const project = template
  .extend({
    cover: link,
    icon: short,
    client: copy,
    objectives: copy,
    requirements: copy,
    milestones: copy,
    calibration: copy,
    start: date,
    due: date,
    status: z.enum(statuses),
    order: layout(modules),
    hidden: layout(modules),
    target: number,
    tracking: z.boolean(),
    work: webLink.refine(v=>!v||!!platformUrl(v),'Use an HTTP or HTTPS platform URL without credentials.'),
    assistant: webLink,
    description: copy.max(3000),
    name: short.min(1),
  })
  .partial();
const company = z
  .object({
    mission: copy,
    values: copy,
    structure: copy,
    welcome: short,
    order: layout(widgets),
    hidden: layout(widgets),
  })
  .partial();
const priority = z.enum(['Normal', 'High', 'Urgent']);
const selection = z.array(uid).min(1).max(500);
const article = z.object({
  family: uid.optional(),
  kind: z.enum(kinds),
  title: short.min(1),
  body: copy,
  link,
  priority,
  pinned: z.boolean(),
  required: z.boolean(),
  publish: z.number().int().nonnegative(),
  expires: z.number().int().nullable(),
  event: z.number().int().nullable(),
  note: short,
  file: z.object({ name: short.min(1), data: z.string().max(2800000).base64() }).optional(),
});
async function mutate(c: Context, action: string, input: unknown) {
  const { p, tx, u, record, first, rows, admin, manage, lead, review, approve } = c;
  const now = Date.now();
  const run = (sql: string, ...args: unknown[]) => tx.execute(stmt(sql, ...args));
  if (action === 'validate' || action === 'import') return processRows(c, input, action === 'import');
  if (action === 'reverse') return reverse(c, z.object({ run: uid }).parse(input).run);
  if (action === 'settings') {
    guard(manage);
    const b = z.object({ version: number, data: z.unknown() }).parse(input);
    const current = await first('SELECT version FROM wz_spaces WHERE scope=?', p);
    guard((current?.version ?? 0) === b.version, 'Page changed. Refresh before editing.', 409);
    const data = p ? project.parse(b.data) : company.parse(b.data);
    if (p) {
      const x = project.parse(data);
      guard(!x.start || !x.due || x.start <= x.due, 'Check the project dates.', 400);
      if (x.status === 'Archived' || x.tracking === false)
        guard(
          !(await first('SELECT 1 FROM time_entries WHERE project_id=? AND end_ms IS NULL', p)),
          'Stop running timers first.',
          409,
        );
      if (x.status)
        await run(
          'UPDATE projects SET status=? WHERE id=?',
          x.status === 'Archived' ? 'archived' : 'active',
          p,
        );
      if (x.description !== undefined && x.name)
        await run('UPDATE projects SET name=?,description=? WHERE id=?', x.name, x.description, p);
      if (x.target !== undefined) {
        if (x.target) await run('INSERT OR REPLACE INTO project_task_targets VALUES(?,?)', p, x.target);
        else await run('DELETE FROM project_task_targets WHERE project_id=?', p);
      }
      if (x.tracking !== undefined)
        await run(
          'INSERT OR REPLACE INTO project_time_tracking(project_id,enabled) VALUES(?,?)',
          p,
          +x.tracking,
        );
      if (x.work !== undefined && x.assistant !== undefined)
        await run(
          'INSERT OR REPLACE INTO project_links(project_id,work_enabled,work_url,assistant_enabled,assistant_url) VALUES(?,?,?,?,?)',
          p,
          +!!x.work,
          x.work,
          +!!x.assistant,
          x.assistant,
        );
    }
    await run('INSERT OR REPLACE INTO wz_spaces VALUES(?,?,?)', p, JSON.stringify(data), b.version + 1);
    await record(action, p, { version: b.version + 1, fields: Object.keys(data) });
  } else if (action === 'publish') {
    guard(manage);
    const b = article.parse(input),
      key = id(),
      family = b.family || key;
    const prior = await first(
      'SELECT revision FROM wz_posts WHERE scope=? AND family=? ORDER BY revision DESC LIMIT 1',
      p,
      family,
    );
    guard(!b.family || prior);
    guard(
      (!b.expires || b.expires > b.publish) && (!isEvent(b.kind) || b.event),
      'Check publication, event and expiry dates.',
      400,
    );
    await run(
      'INSERT INTO wz_posts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      key,
      p,
      family,
      Number(prior?.revision || 0) + 1,
      b.kind,
      b.title,
      b.body,
      b.link,
      b.priority,
      +b.pinned,
      +b.required,
      b.publish,
      b.expires,
      b.event,
      u.id,
      b.note,
    );
    if (b.file) {
      const bytes = Buffer.from(b.file.data, 'base64');
      guard(
        bytes.length >= 5 &&
          bytes.length <= 2000000 &&
          ((/\.pdf$/i.test(b.file.name) && bytes.subarray(0, 5).toString() === '%PDF-') ||
            (/\.(docx|xlsx|pptx)$/i.test(b.file.name) && bytes.readUInt16LE(0) === 0x4b50)),
        'Use a PDF or Office file up to 2 MB.',
        400,
      );
      await run('INSERT INTO wz_files VALUES(?,?,?)', key, b.file.name, bytes);
    }
    await record(action, key, { p, family });
  } else if (action === 'read') {
    const b = z.object({ id: uid, ack: z.boolean() }).parse(input);
    await publication(c, b.id);
    await run(
      'INSERT INTO wz_receipts VALUES(?,?,?,?) ON CONFLICT(post_id,user_id) DO UPDATE SET ack=coalesce(wz_receipts.ack,excluded.ack)',
      b.id,
      u.id,
      now,
      b.ack ? now : null,
    );
    if (b.ack) await record('acknowledged', b.id, { p });
  } else if (action === 'preferences') {
    const b = z.object({ muted: layout(topics), read: z.boolean() }).parse(input);
    await run(
      'INSERT INTO wz_preferences VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET muted=excluded.muted,seen=max(excluded.seen,coalesce(wz_preferences.seen,0))',
      u.id,
      JSON.stringify(b.muted),
      b.read ? now : 0,
    );
  } else if (action === 'team') {
    guard(p && manage);
    const b = z
      .object({
        ids: selection,
        role: z.enum(roles),
        lead: short,
        training: short,
        target: number,
        remove: z.boolean(),
        approve: z.boolean(),
      })
      .parse(input);
    guard(admin || (!b.approve && b.role !== 'Manager' && !b.ids.includes(u.id)));
    const selected = await rows(
      `SELECT u.id,r.role,r.can_approve FROM users u LEFT JOIN wz_roles r ON r.user_id=u.id AND r.project_id=? WHERE u.active=1 AND u.role='EMPLOYEE' AND u.id IN (SELECT value FROM json_each(?))`,
      p,
      JSON.stringify(b.ids),
    );
    guard(
      selected.length === b.ids.length &&
        (admin || selected.every((x) => x.role !== 'Manager' && !x.can_approve)),
    );
    if (b.remove)
      guard(
        !(await first(
          'SELECT 1 FROM time_entries WHERE project_id=? AND end_ms IS NULL AND user_id IN (SELECT value FROM json_each(?))',
          p,
          JSON.stringify(b.ids),
        )),
        'Stop team timers before removing access.',
        409,
      );
    await tx.batch(
      b.ids.flatMap((key) =>
        b.remove
          ? [stmt('DELETE FROM project_assignments WHERE project_id=? AND user_id=?', p, key)]
          : [
              stmt('INSERT OR IGNORE INTO project_assignments(project_id,user_id) VALUES(?,?)', p, key),
              stmt(
                'INSERT OR REPLACE INTO wz_roles VALUES(?,?,?,?,?,?,?)',
                p,
                key,
                b.role,
                b.lead,
                b.training,
                b.target,
                +b.approve,
              ),
            ],
      ),
    );
    await record(action, p, b);
  } else if (action === 'profile') {
    guard(admin && !p);
    const b = z
      .object({
        ids: selection,
        position: short,
        skills: short,
        languages: short,
        availability: short,
        photo: link,
        department: short,
        code: short,
        start: date,
        employment: short,
      })
      .parse(input);
    const changes = Object.entries(b).filter(
      ([k, v]) => k !== 'ids' && v && !(b.ids.length > 1 && ['code', 'photo'].includes(k)),
    );
    guard(changes.length, 'Enter at least one field.', 400);
    await tx.batch(
      b.ids.flatMap((key) => [
        stmt('INSERT OR IGNORE INTO wz_staff(user_id) VALUES(?)', key),
        stmt(
          'UPDATE wz_staff SET ' + changes.map(([k]) => k + '=?').join(',') + ' WHERE user_id=?',
          ...changes.map(([, v]) => v),
          key,
        ),
      ]),
    );
    await record(action, u.id, { ids: b.ids, fields: changes.map(([k]) => k) });
  } else if (action === 'template') {
    guard(admin && p);
    const b = z.object({ name: short.min(1), config: template }).parse(input);
    await run('INSERT INTO wz_templates VALUES(?,?,?)', id(), b.name, JSON.stringify(b.config));
    await record(action, p, { name: b.name });
  } else if (action === 'jobs') {
    guard(p && lead);
    const b = z
      .object({
        labels: z.array(short.min(1)).min(1).max(100),
        batch: short,
        owner: short,
        due: date,
        priority,
      })
      .parse(input);
    if (b.owner)
      guard(
        await first('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', p, b.owner),
      );
    await tx.batch(
      b.labels.map((label) =>
        stmt(
          'INSERT INTO wz_jobs(id,project_id,label,batch,owner,due,priority,stage,created) VALUES(?,?,?,?,?,?,?,?,?)',
          id(),
          p,
          label,
          b.batch,
          b.owner || null,
          b.due,
          b.priority,
          b.owner ? 'Assigned' : 'Backlog',
          now,
        ),
      ),
    );
    await record(action, p, b);
  } else if (action === 'move') {
    guard(p);
    const b = z
      .object({
        items: z
          .array(z.object({ id: uid, version: number }))
          .min(1)
          .max(100),
        stage: z.enum(['Assigned', 'In Progress', 'QA Review', 'Completed']),
        owner: short,
      })
      .parse(input);
    const items = await rows(
      `SELECT j.*,t.status FROM wz_jobs j LEFT JOIN task_entries t ON t.id=(SELECT id FROM task_entries WHERE project_id=j.project_id AND video_id=j.label AND user_id=j.owner ORDER BY created_at DESC LIMIT 1) WHERE j.project_id=? AND j.id IN (SELECT json_extract(value,'$.id') FROM json_each(?))`,
      p,
      JSON.stringify(b.items),
    );
    guard(
      items.length === b.items.length &&
        items.every((x) => b.items.some((y) => x.id === y.id && y.version === x.version)),
      'Refresh changed assignments.',
      409,
    );
    if (b.stage === 'Assigned')
      guard(
        lead &&
          b.owner &&
          (await first(
            'SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?',
            p,
            b.owner,
          )),
      );
    for (const j of items) {
      if (b.stage === 'QA Review') guard(review && j.status === 'PENDING');
      else if (b.stage === 'Completed') guard(lead && j.status === 'APPROVED');
      else if (b.stage === 'Assigned') guard(!j.status);
      else guard(!j.status && (!j.owner || j.owner === u.id));
    }
    await tx.batch(
      items.map((j) =>
        stmt(
          'UPDATE wz_jobs SET stage=?,owner=?,version=version+1 WHERE id=?',
          b.stage,
          b.stage === 'Assigned' ? b.owner : j.owner || u.id,
          j.id,
        ),
      ),
    );
    await record(action, p, b);
  } else if (action === 'route') {
    guard(p && manage);
    const b = z.object({ task: uid, reviewer: short, version: number }).parse(input);
    const t = await first(
      "SELECT id,user_id FROM task_entries WHERE id=? AND project_id=? AND version=? AND status='PENDING'",
      b.task,
      p,
      b.version,
    );
    guard(t, 'Refresh the review queue.', 409);
    if (!b.reviewer) await run('DELETE FROM wz_routing WHERE task_id=?', b.task);
    else {
      guard(
        t.user_id !== b.reviewer &&
          (await first(
            "SELECT 1 FROM wz_roles r JOIN users u ON u.id=r.user_id JOIN project_assignments a ON a.user_id=r.user_id AND a.project_id=r.project_id WHERE r.project_id=? AND r.user_id=? AND r.role='QA' AND u.active=1",
            p,
            b.reviewer,
          )),
      );
      await run('INSERT OR REPLACE INTO wz_routing VALUES(?,?,?,?)', b.task, b.reviewer, u.id, now);
      await run(
        "INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(?,?,'QA','New review assignment','quality',?)",
        b.reviewer,
        p,
        now,
      );
    }
    await record('route_review', b.task, { p, reviewer: b.reviewer });
  } else if (action === 'review') {
    guard(p && (lead || review));
    const b = z
      .object({
        task: uid,
        version: number,
        score: percent,
        category: short,
        feedback: copy.min(1).max(2000),
        decision: z.enum(['Feedback', 'Revision', 'Approve', 'Escalate']),
      })
      .parse(input);
    const t = await first(
      'SELECT id,date,user_id,status,version FROM task_entries WHERE project_id=? AND id=?',
      p,
      b.task,
    );
    guard(
      t && t.user_id !== u.id && t.status === 'PENDING' && t.version === b.version,
      'Only current pending submissions by other team members may be reviewed.',
      409,
    );
    if (!manage && review)
      guard(!(await first('SELECT 1 FROM wz_routing WHERE task_id=? AND reviewer<>?', b.task, u.id)));
    if (b.decision === 'Revision' || b.decision === 'Approve') {
      guard(review);
      guard(
        !(await first(
          "SELECT 1 FROM task_hour_reviews WHERE task_id=? AND status='APPROVED' UNION ALL SELECT 1 FROM payment_invoice_items WHERE task_id=? OR time_entry_id IN (SELECT id FROM time_entries WHERE task_id=?)",
          t.id,
          t.id,
          t.id,
        )),
        'This work is locked.',
        409,
      );
      if (b.decision === 'Revision')
        await returnInTransaction(tx, now, u, { id: b.task, version: b.version, reason: b.feedback });
      else {
        guard(approve);
        const cfg = await first('SELECT data FROM wz_spaces WHERE scope=?', p);
        guard(
          b.score >= Number(JSON.parse(String(cfg?.data || '{}')).threshold || 0),
          'Below the approval threshold.',
          409,
        );
        // Linked projects record QA independently of payable task status.
        if (
          localFoundationStore() &&
          await first("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wz_links'") &&
          await first('SELECT 1 FROM wz_links WHERE project_id=?', p)
        ) {
          guard(localFoundation(), 'Linked project QA is disabled.', 409);
          guard(!await first(
            "SELECT 1 FROM wz_reviews WHERE task_id=? AND version=? AND decision='Approve'",
            t.id, t.version,
          ), 'QA already approved this version.', 409);
        } else {
          const start = midnight(String(t.date));
          guard(
            !(await first(
              "SELECT 1 FROM timesheets WHERE user_id=? AND status IN ('APPROVED','SUBMITTED') AND start_ms<=? AND end_ms>?",
              t.user_id,
              start,
              start,
            )),
            'Timesheet locked.',
            409,
          );
          await run(
            "UPDATE task_entries SET status='APPROVED',version=version+1,updated_at=? WHERE id=?",
            now,
            b.task,
          );
          await run(
            "INSERT INTO sync_jobs(task_id,status,updated_at) VALUES(?,'pending',?) ON CONFLICT(task_id) DO UPDATE SET status='pending',updated_at=excluded.updated_at",
            b.task,
            now,
          );
        }
      }
    }
    await run(
      'INSERT INTO wz_reviews VALUES(?,?,?,?,?,?,?,?,?,?)',
      id(),
      b.task,
      p,
      u.id,
      b.score,
      b.category,
      b.feedback,
      b.decision,
      now,
      b.version,
    );
    if (b.decision === 'Escalate')
      await run(
        "INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) SELECT user_id,project_id,'QA','Escalated submission','quality',? FROM wz_roles WHERE project_id=? AND role='Manager'",
        now,
        p,
      );
    await record(action, b.task, { p, decision: b.decision, score: b.score });
  } else if (action === 'qa_thresholds') {
    guard(p && lead);
    const b = z
      .object({
        version: number,
        threshold: percent,
        sample: percent,
        quality: copy.optional(),
      })
      .parse(input);
    const current = await first('SELECT data,version FROM wz_spaces WHERE scope=?', p);
    guard((current?.version ?? 0) === b.version, 'Page changed. Refresh before editing.', 409);
    const existing = JSON.parse(String(current?.data || '{}')) as Record<string, unknown>;
    const merged = {
      ...existing,
      threshold: b.threshold,
      sample: b.sample,
      ...(b.quality !== undefined ? { quality: b.quality } : {}),
    };
    await run('INSERT OR REPLACE INTO wz_spaces VALUES(?,?,?)', p, JSON.stringify(merged), b.version + 1);
    await record('qa_thresholds', p, {
      version: b.version + 1,
      threshold: b.threshold,
      sample: b.sample,
    });
  } else if (action === 'guideline_remove') {
    guard(p && manage);
    const existing = await first('SELECT filename FROM wz_project_guidelines WHERE project_id=?', p);
    await run('DELETE FROM wz_project_guidelines WHERE project_id=?', p);
    await record('guideline_remove', p, { filename: existing?.filename ?? null });
  } else fail('Unknown operation.', 404);
  return { saved: true };
}
export async function workzone(req: Request, u: Actor) {
  const url = new URL(req.url),
    p = z
      .string()
      .max(100)
      .parse(url.searchParams.get('project') || '');
  const write = req.method === 'POST',
    action = url.searchParams.get('action') || '';
  if (pilot() && write && ['import','reverse','invite','team'].includes(action))
    guard(false, 'Use the workforce approval flow.', 403);
  if (action.startsWith('qa.')) {
    const { qaRoute } = await import('./qa-results');
    return qaRoute(req, u, p, action);
  }
  if (action.startsWith('p2.') || action.startsWith('p5.')) return foundationAction(req, u, p, action);
  await ensureProjectGuidelineSchema();
  if (write && action === 'guideline') {
    guard(p, 'Choose a project first.', 400);
    await transaction(false, async (tx) => {
      const c = await context(tx, u, p);
      guard(c.manage);
    });
    const { filename, bytes } = await readGuidelineUpload(req);
    const now = Date.now();
    return transaction(true, async (tx) => {
      const c = await context(tx, u, p);
      guard(c.manage);
      await tx.execute(
        stmt(
          `INSERT INTO wz_project_guidelines(project_id, filename, size_bytes, content, uploaded_by, uploaded_at)
           VALUES(?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET
             filename = excluded.filename,
             size_bytes = excluded.size_bytes,
             content = excluded.content,
             uploaded_by = excluded.uploaded_by,
             uploaded_at = excluded.uploaded_at`,
          p,
          filename,
          bytes.length,
          bytes,
          u.id,
          now,
        ),
      );
      await c.record('guideline_upload', p, { filename, size_bytes: bytes.length });
      const uploader = await c.first('SELECT name FROM users WHERE id=?', u.id);
      return Response.json(
        {
          saved: true,
          guideline: {
            filename,
            size_bytes: bytes.length,
            uploaded_at: now,
            uploaded_by_name: uploader?.name ?? null,
          },
        },
        { headers: { 'Cache-Control': 'private, no-store' } },
      );
    });
  }
  const input = write ? await req.json() : null;
  if (write && action === 'invite') return Response.json(await invite(u, input.id));
  const owner = await superAdmin(u);
  return transaction(write && action !== 'validate', async (tx) => {
    const c = await context(tx, u, p);
    if (!write && action === 'search')
      return Response.json(await searchZone(c, url.searchParams.get('q') || ''), {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    if (!write && action === 'guideline') {
      guard(p, 'Choose a project first.', 400);
      const file = await c.first(
        'SELECT filename, content FROM wz_project_guidelines WHERE project_id=?',
        p,
      );
      guard(file, 'Project guideline PDF unavailable.', 404);
      return guidelinePdfResponse(
        toPdfUint8Array(file.content),
        String(file.filename),
        url.searchParams.get('download') === '1',
      );
    }
    if (!write && action === 'file') {
      const key = uid.parse(url.searchParams.get('id'));
      await publication(c, key);
      const file = await c.first('SELECT * FROM wz_files WHERE post_id=?', key);
      guard(file, 'Attachment unavailable.', 404);
      return new Response(new Uint8Array(file.content as ArrayBuffer), {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition':
            'attachment; filename="' + String(file.filename).replace(/[^a-zA-Z0-9._-]/g, '_') + '"',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    const result = write
      ? await mutate(c, action, input)
      : { ...(await readZone(c, url)), ...(await foundationPage(c, url.searchParams.get('view'))), owner };
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  });
}
