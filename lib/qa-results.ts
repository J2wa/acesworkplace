import type { Row } from './workspace-row';
import { z } from 'zod';
import { PDFDocument } from 'pdf-lib';
import { config, id, stmt } from './auth';
import { getClient } from './database';
import {
  context,
  guard,
  superAdmin,
  transaction,
  uid,
  type Actor,
  type Context,
} from './wz-access';
import {
  guidelinePdfResponse,
  parsePdf,
  toPdfUint8Array,
  MAX_GUIDELINE_BYTES,
  sanitizePdfDownloadName,
} from './wz-guidelines';
import { actions, results, score, type Details } from './qa-common';

let ready: Promise<unknown> | undefined;
async function ensure() {
  await (ready ??= getClient()
    .batch(
      [
        'CREATE TABLE IF NOT EXISTS wz_qa_settings(project TEXT PRIMARY KEY,enabled INTEGER NOT NULL)',
        `CREATE TABLE IF NOT EXISTS wz_qa_reports(
 id TEXT PRIMARY KEY,project TEXT NOT NULL,recipient TEXT NOT NULL,sender TEXT NOT NULL,
 filename TEXT NOT NULL,pdf BLOB NOT NULL,details TEXT NOT NULL,revision INTEGER NOT NULL,
 previous TEXT,sent INTEGER,updated INTEGER NOT NULL,viewed INTEGER,acknowledged INTEGER,
 corrected INTEGER,mail TEXT NOT NULL,superseded INTEGER,reminder INTEGER,events TEXT NOT NULL DEFAULT '[]')`,
        'CREATE INDEX IF NOT EXISTS wz_qa_scope ON wz_qa_reports(project,recipient,updated DESC)',
      ],
      'write',
    )
    .catch((e) => {
      ready = undefined;
      throw e;
    }));
}
const count = z.number().int().min(0).max(10000000).nullable();
const detailsSchema = z.object({
  batches: z
    .array(
      z.object({
        id: uid,
        label: z.string().min(1),
        reviewed: count,
        mistakes: count,
        replay: count,
      }),
    )
    .min(1)
    .max(100),
  feedback: z.string().trim().max(5000),
  result: z.enum(results),
  actions: z.array(z.enum(actions)).max(4),
  deadline: z.string().date().or(z.literal('')),
  notify: z.boolean(),
  email: z.boolean(),
  attach: z.boolean(),
});
const submission = z.object({
  details: detailsSchema,
  recipient: uid,
  draft: uid.optional(),
  previous: uid.optional(),
  confirmed: z.boolean(),
  send: z.boolean(),
});
const fields = `r.id,r.recipient,r.sender,r.filename,r.details,r.revision,r.previous,r.sent,r.updated,r.viewed,
 r.acknowledged,r.corrected,r.mail,r.superseded,r.events,u.name,s.name reviewer`;
// A PDF can cover many tasks. A routed reviewer needs access to every one.
const allowed = `(r.recipient=? AND r.sent IS NOT NULL OR ? OR
 (? AND r.recipient<>? AND NOT EXISTS(
 SELECT 1 FROM json_each(r.details,'$.batches') b
 LEFT JOIN task_entries t ON t.id=json_extract(b.value,'$.id')
 LEFT JOIN wz_routing w ON w.task_id=t.id
 WHERE t.id IS NULL OR t.project_id<>r.project OR t.user_id<>r.recipient OR w.reviewer<>?
 )))`;
async function permissions(c: Context) {
  const info = await c.first(
    `SELECT p.name,coalesce(s.enabled,lower(trim(p.name))='tagalog speech qa') enabled
 FROM projects p LEFT JOIN wz_qa_settings s ON s.project=p.id WHERE p.id=?`,
    c.p,
  );
  const owner = await superAdmin(c.u, c.tx);
  const qa = c.review && !c.manage;
  return {
    owner,
    send: owner || qa,
    enabled: !!info.enabled,
    name: String(info.name),
    args: [c.u.id, +c.manage, +qa, c.u.id, c.u.id],
  };
}
type Rights = Awaited<ReturnType<typeof permissions>>;
const json = (x: unknown) =>
  Response.json(x, { headers: { 'Cache-Control': 'private, no-store' } });
async function list(c: Context, a: Rights) {
  if (!a.enabled) return json({ enabled: false, send: false, tasks: [], reports: [] });
  const reports = await c.rows(
    `SELECT ${fields} FROM wz_qa_reports r
 JOIN users u ON u.id=r.recipient JOIN users s ON s.id=r.sender
 WHERE r.project=? AND ${allowed} AND (r.sent IS NOT NULL OR r.sender=?) ORDER BY r.updated DESC`,
    c.p,
    ...a.args,
    c.u.id,
  );
  const tasks = a.send
    ? await c.rows(
        `SELECT t.id,t.video_id label,t.user_id recipient,u.name,a.name account,t.date FROM task_entries t
 JOIN users u ON u.id=t.user_id JOIN accounts a ON a.id=t.account_id
 JOIN project_assignments m ON m.project_id=t.project_id AND m.user_id=t.user_id
 LEFT JOIN wz_routing w ON w.task_id=t.id
 WHERE t.project_id=? AND u.active=1 AND t.user_id<>? AND (? OR w.reviewer IS NULL OR w.reviewer=?)
 ORDER BY t.date DESC,t.video_id`,
        c.p,
        c.u.id,
        +a.owner,
        c.u.id,
      )
    : [];
  return json({
    enabled: true,
    send: a.send,
    tasks,
    reports: reports.map((r) => ({
      ...r,
      details: JSON.parse(String(r.details)),
      events: JSON.parse(String(r.events)),
    })),
  });
}
async function read(
  c: Context,
  a: Rights,
  key: string,
  pdf = false,
): Promise<Row & { details: Details }> {
  const r = await c.first(
    `SELECT ${fields}${pdf ? ',r.pdf' : ''} FROM wz_qa_reports r
 JOIN users u ON u.id=r.recipient JOIN users s ON s.id=r.sender
 WHERE r.project=? AND r.id=? AND ${allowed} AND (r.sent IS NOT NULL OR r.sender=?)`,
    c.p,
    key,
    ...a.args,
    c.u.id,
  );
  guard(r, 'Report unavailable.', 404);
  return { ...r, details: JSON.parse(String(r.details)) as Details };
}
async function alert(c: Context, user: string, title: string, time: number) {
  const res = await c.tx.execute(
    stmt(
      "INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(?,?,'QA',?,'quality',?)",
      user,
      c.p,
      title,
      time,
    ),
  );
  return Number(res.lastInsertRowid);
}
async function cancel(c: Context, key: string) {
  await c.tx.execute(
    stmt(
      `DELETE FROM wz_alerts WHERE id=(SELECT reminder FROM wz_qa_reports WHERE id=?)
 AND scope=? AND kind='QA' AND title LIKE 'Reminder · QA result %' AND created>?
 AND recipient=(SELECT recipient FROM wz_qa_reports WHERE id=?) AND created=(SELECT sent+86400000 FROM wz_qa_reports WHERE id=?)`,
      key,
      c.p,
      Date.now(),
      key,
      key,
    ),
  );
}
type Upload = Awaited<ReturnType<typeof parsePdf>>;
async function save(c: Context, a: Rights, b: z.infer<typeof submission>, file?: Upload) {
  guard(a.send);
  const d = b.details,
    now = Date.now(),
    key = id();
  guard(!b.send || b.confirmed, 'Review the file and confirm the recipient.', 400);
  guard(!b.send || d.notify || d.email, 'Choose a delivery channel.', 400);
  guard(
    !b.send ||
      !d.deadline ||
      (d.actions.includes(actions[0]) && Date.parse(d.deadline + 'T23:59:59+08:00') > now),
    'Choose a valid acknowledgment deadline in Manila.',
    400,
  );
  guard(
    !b.send || !d.email || config('RESEND_API_KEY'),
    'Email unavailable. Choose Workzone delivery.',
    400,
  );
  const ids = d.batches.map((t) => t.id);
  guard(new Set(ids).size === ids.length, 'Remove duplicate batches.', 400);
  const tasks = await c.rows(
    `SELECT t.id,t.video_id,u.email,u.name FROM task_entries t
 JOIN users u ON u.id=t.user_id JOIN project_assignments pa ON pa.user_id=t.user_id AND pa.project_id=t.project_id
 LEFT JOIN wz_routing w ON t.id=w.task_id
 WHERE t.project_id=? AND t.user_id=? AND u.active=1 AND t.user_id<>?
 AND (? OR w.reviewer IS NULL OR w.reviewer=?) AND t.id IN (SELECT value FROM json_each(?))`,
    c.p,
    b.recipient,
    c.u.id,
    +a.owner,
    c.u.id,
    JSON.stringify(ids),
  );
  guard(
    tasks.length === ids.length,
    'Verify the project, reviewer and evaluator for every batch.',
    403,
  );
  for (const item of d.batches) {
    guard(
      tasks.some((t) => t.id === item.id && t.video_id === item.label),
      'Task changed. Refresh before sending.',
      409,
    );
    guard(
      item.reviewed !== 0 &&
        (item.reviewed !== null || (item.mistakes === null && item.replay === null)) &&
        (item.mistakes ?? 0) + (item.replay ?? 0) <= (item.reviewed ?? 0),
      'Enter a reviewed count that covers mistakes and pending replays.',
      400,
    );
  }
  if (b.draft) {
    const draft = await read(c, a, b.draft, !file);
    guard(
      !draft.sent &&
        draft.sender === c.u.id &&
        draft.recipient === b.recipient &&
        draft.previous === (b.previous ?? null),
      'Draft changed. Refresh the page.',
      409,
    );
    file ??= { filename: String(draft.filename), bytes: Buffer.from(toPdfUint8Array(draft.pdf)) };
    await c.tx.execute(stmt('DELETE FROM wz_qa_reports WHERE id=?', b.draft));
  }
  guard(file, 'Upload a PDF.', 400);
  let revision = 1;
  if (b.previous) {
    const old = await read(c, a, b.previous);
    guard(
      old.sent &&
        !old.superseded &&
        old.recipient === b.recipient &&
        ids.length === old.details.batches.length &&
        old.details.batches.every((t) => ids.includes(t.id)),
      'A revision must cover the same batches and evaluator.',
      409,
    );
    revision = Number(old.revision) + 1;
    if (b.send) {
      await cancel(c, b.previous);
      await c.tx.execute(stmt('UPDATE wz_qa_reports SET superseded=? WHERE id=?', now, b.previous));
    }
  }
  guard(
    !(await c.first(
      `SELECT 1 FROM wz_qa_reports r,json_each(r.details,'$.batches') b WHERE project=? AND r.sent IS NOT NULL
 AND r.superseded IS NULL AND r.id<>? AND json_extract(b.value,'$.id') IN (SELECT value FROM json_each(?)) LIMIT 1`,
      c.p,
      b.previous ?? '',
      JSON.stringify(ids),
    )),
    'Already sent. Open the report to create a revision.',
    409,
  );
  // Keep the setting if a project is renamed after its first report.
  await c.tx.execute(stmt('INSERT OR IGNORE INTO wz_qa_settings VALUES(?,1)', c.p));
  const labels = d.batches.map((t) => t.label).join(', '),
    title = 'QA result ' + labels.slice(0, 140);
  if (b.send && d.notify)
    await alert(c, b.recipient, (revision > 1 ? 'Revised · ' : '') + title, now);
  const reminder =
    b.send && d.actions.includes(actions[0])
      ? await alert(
          c,
          b.recipient,
          'Reminder · ' + title + ' awaits acknowledgment',
          now + 86400000,
        )
      : null;
  await c.tx.execute(
    stmt(
      `INSERT INTO wz_qa_reports(id,project,recipient,sender,filename,pdf,details,revision,previous,sent,updated,mail,reminder)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      key,
      c.p,
      b.recipient,
      c.u.id,
      file.filename,
      file.bytes,
      JSON.stringify(d),
      revision,
      b.previous ?? null,
      b.send ? now : null,
      now,
      b.send && d.email ? 'Pending' : 'Off',
      reminder,
    ),
  );
  await c.record(b.send ? 'qa_sent' : 'qa_draft', key, {
    tasks: ids,
    recipient: b.recipient,
    revision,
  });
  return key;
}
async function deliver(u: Actor, p: string, key: string) {
  let status = 'Failed';
  try {
    const message = await transaction(false, async (tx) => {
      const c = await context(tx, u, p),
        a = await permissions(c);
      guard(a.enabled && a.send);
      const r = await read(c, a, key, true),
        d = r.details;
      guard(r.sent && !r.superseded && r.mail === 'Pending' && r.sender === u.id);
      const person = await c.first(
        'SELECT u.email FROM users u JOIN project_assignments m ON m.user_id=u.id WHERE u.id=? AND m.project_id=? AND u.active=1',
        r.recipient,
        p,
      );
      guard(person);
      const labels = d.batches.map((x) => x.label).join(', ');
      const link = new URL(
        '/projects/' + encodeURIComponent(p) + '/quality#qa-' + key,
        config('APP_URL') || 'https://workplace.acesintelligence.xyz',
      ).href;
      return {
        from:
          config('INVITATION_FROM') ||
          config('PAYROLL_EMAIL_FROM') ||
          'ACES Intelligence <qa@acesintelligence.xyz>',
        to: [String(person.email)],
        subject: (
          'ACES Intelligence | ' +
          (r.previous ? 'Revised ' : '') +
          'QA Result – ' +
          a.name +
          ' – ' +
          labels
        )
          .replace(/[\r\n]/g, ' ')
          .slice(0, 200),
        text: [
          `Hi ${r.name},`,
          '',
          `Your QA result for ${a.name} is available.\n` +
            d.batches
              .map(
                (t) =>
                  `Batch ${t.label} · ${d.result}` +
                  (t.reviewed
                    ? ` · Reviewed ${t.reviewed} · Confirmed mistakes ${t.mistakes ?? '—'} · Awaiting replay ${t.replay ?? '—'} · Accuracy ${score([t])}`
                    : ''),
              )
              .join('\n'),
          d.feedback,
          d.actions.join(' · '),
          d.deadline ? 'Acknowledge by ' + d.deadline + ' (Manila)' : '',
          'View in Workzone\n' + link,
          'ACES Intelligence\nQuality Assurance Team',
        ]
          .filter(Boolean)
          .join('\n\n'),
        ...(d.attach
          ? {
              attachments: [
                {
                  filename: sanitizePdfDownloadName(String(r.filename)),
                  content: Buffer.from(toPdfUint8Array(r.pdf)).toString('base64'),
                },
              ],
            }
          : {}),
      };
    });
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + config('RESEND_API_KEY'),
        'Content-Type': 'application/json',
        'Idempotency-Key': 'qa-' + key,
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) status = 'Accepted';
  } catch {
    /* The report stays available in Workzone even if mail is unavailable. */
  }
  await stmt("UPDATE wz_qa_reports SET mail=? WHERE id=? AND mail='Pending'", status, key).run();
  return status;
}
const command = z.object({
  id: uid,
  type: z.enum([
    'view',
    'ack',
    'correct',
    'appeal',
    'question',
    'reply',
    'resolve',
    'retry',
    'discard',
  ]),
  text: z.string().trim().max(3000).default(''),
});
async function change(c: Context, a: Rights, b: z.infer<typeof command>) {
  const r = await read(c, a, b.id),
    now = Date.now(),
    mine = r.recipient === c.u.id;
  if (b.type === 'discard') {
    guard(a.send && !r.sent && r.sender === c.u.id);
    await c.tx.execute(stmt('DELETE FROM wz_qa_reports WHERE id=?', b.id));
  } else {
    guard(r.sent && !r.superseded, 'Open the latest report.', 409);
    if (b.type === 'retry') {
      guard(
        a.send &&
          r.sender === c.u.id &&
          (r.mail === 'Failed' || (r.mail === 'Pending' && now - Number(r.sent) > 60000)),
      );
      await c.tx.execute(stmt("UPDATE wz_qa_reports SET mail='Pending' WHERE id=?", b.id));
    } else if (['view', 'ack', 'correct'].includes(b.type)) {
      guard(mine);
      const field = b.type === 'view' ? 'viewed' : b.type === 'ack' ? 'acknowledged' : 'corrected';
      if (r[field]) return;
      if (b.type === 'correct') guard(r.details.actions.includes(actions[1]));
      if (b.type === 'ack') await cancel(c, b.id);
      await c.tx.execute(
        stmt(
          `UPDATE wz_qa_reports SET ${field}=?,viewed=coalesce(viewed,?) WHERE id=?`,
          now,
          now,
          b.id,
        ),
      );
    } else {
      const reviewer = b.type === 'reply' || b.type === 'resolve';
      guard(reviewer ? !mine && (a.send || c.manage) : mine);
      guard(b.text, 'Enter a message or finding.', 400);
      const who = await c.first('SELECT name FROM users WHERE id=?', c.u.id);
      await c.tx.execute(
        stmt(
          "UPDATE wz_qa_reports SET events=json_insert(events,'$[#]',json(?)) WHERE id=?",
          JSON.stringify({ type: b.type, by: who.name, at: now, text: b.text }),
          b.id,
        ),
      );
      await alert(
        c,
        String(mine ? r.sender : r.recipient),
        'QA ' + b.type + ' · ' + r.details.batches[0].label,
        now,
      );
    }
  }
  await c.record('qa_' + b.type, b.id, { project: c.p });
}
export async function qaRoute(req: Request, u: Actor, p: string, action: string) {
  guard(p, 'Choose a project.', 400);
  await ensure();
  const params = new URL(req.url).searchParams;
  if (req.method === 'GET')
    return transaction(false, async (tx) => {
      const c = await context(tx, u, p),
        a = await permissions(c);
      if (action === 'qa.list') return list(c, a);
      guard(action === 'qa.pdf' && a.enabled);
      const r = await read(c, a, uid.parse(params.get('id')), true);
      return guidelinePdfResponse(
        toPdfUint8Array(r.pdf),
        String(r.filename),
        params.has('download'),
      );
    });
  guard(req.method === 'POST');
  if (action === 'qa.save') {
    await transaction(false, async (tx) => {
      const a = await permissions(await context(tx, u, p));
      guard(a.send && a.enabled);
    });
    guard(
      Number(req.headers.get('content-length') || 0) <= MAX_GUIDELINE_BYTES + 65536,
      'Upload a PDF of 4 MB or less.',
      413,
    );
    const form = await req.formData(),
      b = submission.parse(JSON.parse(String(form.get('data'))));
    const file = form.has('file') ? await parsePdf(form) : undefined;
    if (file) {
      const pdf = await PDFDocument.load(file.bytes).catch(() => null);
      guard(pdf?.getPageCount(), 'Use an unencrypted, readable PDF.', 400);
    }
    const key = await transaction(true, async (tx) => {
      const c = await context(tx, u, p),
        a = await permissions(c);
      guard(a.enabled);
      return save(c, a, b, file);
    });
    return json({ id: key, mail: b.send && b.details.email ? await deliver(u, p, key) : 'Off' });
  }
  const body = await req.json();
  const retry = await transaction(true, async (tx) => {
    const c = await context(tx, u, p),
      a = await permissions(c);
    if (action === 'qa.enable') {
      guard(a.owner);
      const enabled = z.boolean().parse(body.enabled);
      await tx.execute(stmt('INSERT OR REPLACE INTO wz_qa_settings VALUES(?,?)', p, +enabled));
      if (!enabled)
        await tx.execute(
          stmt(
            `DELETE FROM wz_alerts WHERE scope=? AND kind='QA' AND created>? AND title LIKE 'Reminder · QA result %'`,
            p,
            Date.now(),
          ),
        );
      await c.record('qa_enabled', p, { enabled });
      return;
    }
    guard(action === 'qa.change' && a.enabled);
    const b = command.parse(body);
    await change(c, a, b);
    if (b.type === 'retry') return b.id;
  });
  return json({ ok: true, mail: retry ? await deliver(u, p, retry) : undefined });
}
