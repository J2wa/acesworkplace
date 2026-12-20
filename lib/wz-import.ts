import { getClient } from './database';
import { z } from 'zod';
import { id, stmt, audit, token, sha, hashPassword, config } from './auth';
import { guard, transaction, uid, short, type Actor, type Context } from './wz-access';
import { reserved } from './wz-owner.mjs';
import { roles } from './wz-common';

const input = z.object({
  run: z.string().uuid(),
  offset: z.number().int().min(0).max(5000),
  rows: z.array(z.array(short).max(10)).min(1).max(25),
  mode: z.enum(['skip', 'assign', 'update']),
  fields: z.array(z.enum(['name', 'department', 'employment', 'start', 'status', 'sheet'])).max(6),
});
const split = (s: string) =>
  s
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean);
const lower = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toLowerCase();
export async function processRows(c: Context, body: unknown, write: boolean) {
  const { tx, u, p, manage, rows } = c;
  guard(manage);
  const b = input.parse(body);
  const people = await rows(
    p
      ? `SELECT u.id,s.code FROM users u JOIN project_assignments a ON a.user_id=u.id LEFT JOIN wz_staff s ON s.user_id=u.id WHERE a.project_id=? AND u.active=1`
      : `SELECT u.id,u.email,u.role,s.code,EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id) deleted FROM users u LEFT JOIN wz_staff s ON s.user_id=u.id`,
    ...(p ? [p] : []),
  );
  const projects = p
    ? []
    : await rows(
        "SELECT id,name FROM projects WHERE status='active' AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=projects.id)",
      );
  const accounts = p
    ? await rows(
        'SELECT id,name,EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=accounts.id) protected,EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=accounts.id) deleted FROM accounts WHERE project_id=?',
        p,
      )
    : [];
  const previous = await rows(
    'SELECT row_key,entity,outcome FROM wz_imports WHERE run=? AND actor=? AND scope=?',
    b.run,
    u.id,
    p,
  );
  const used = new Set<string>(),
    codes = new Set<string>();
  const statements: ReturnType<typeof stmt>[] = [];
  const results = b.rows.map((row, index) => {
    const [
      name = '',
      email = '',
      code = '',
      department = '',
      project = '',
      role = '',
      lead = '',
      employment = '',
      start = '',
      status = '',
    ] = row;
    const key = lower(p ? name : email),
      state = lower(p ? department : status) || 'active';
    const prior = previous.find((x) => x.row_key === key);
    if (prior) return { outcome: prior.outcome, entity: prior.entity, replay: true };
    const existing = p
      ? accounts.find((x) => lower(x.name) === key)
      : people.find((x) => lower(x.email) === key);
    const errors: string[] = [];
    if (!name || (!p && !email)) errors.push('Missing name or email');
    if (!p && (!z.string().email().safeParse(key).success || reserved(key)))
      errors.push('Invalid or reserved email');
    if (
      existing?.deleted ||
      existing?.role === 'ADMIN' ||
      (existing?.protected && !c.admin && b.mode !== 'skip')
    )
      errors.push('Protected record');
    if (used.has(key)) errors.push(p ? 'Duplicate account' : 'Duplicate email');
    used.add(key);
    if (!['active', 'inactive'].includes(state)) errors.push('Use Active or Inactive');
    const assignments = split(project).map((v, i) => {
      const matches = projects.filter((x) => x.id === v || lower(x.name) === lower(v));
      const r = split(role)[i] || split(role)[0] || 'Contributor';
      const match = roles.find((x) => lower(x) === lower(r));
      if (matches.length !== 1 || !match) errors.push('Invalid project or role: ' + v);
      return { project: matches[0]?.id, role: match };
    });
    if (!p && start && !z.string().date().safeParse(start).success)
      errors.push('Start date must be YYYY-MM-DD');
    if (!p && role && !project) errors.push('Missing project');
    if (
      !p &&
      code &&
      (codes.has(lower(code)) ||
        people.some((x) => lower(x.code) === lower(code) && x.id !== existing?.id))
    )
      errors.push('Duplicate employee ID');
    if (!p && code) codes.add(lower(code));
    const members = p
      ? split(email).map((v) => people.find((x) => x.id === v || lower(x.code) === lower(v)))
      : [];
    if (p && (row.length > 4 || members.some((x) => !x) || code.length > 100))
      errors.push('Check project employee IDs, tab or columns');
    if (errors.length) return { error: errors.join(' · '), existing: !!existing };
    const entity = String(existing?.id ?? id()),
      outcome = !existing
        ? 'created'
        : b.mode === 'skip'
          ? 'skipped'
          : b.mode === 'assign'
            ? 'assigned'
            : 'updated';
    const active = Number(state === 'active');
    if (write) {
      const add = (sql: string, ...args: unknown[]) => statements.push(stmt(sql, ...args));
      if (outcome !== 'skipped') {
        if (p) {
          if (!existing)
            add(
              'INSERT INTO accounts(id,project_id,name,sheet_tab,active) VALUES(?,?,?,?,?)',
              entity,
              p,
              name,
              code,
              active,
            );
          if (existing && b.mode === 'update') {
            if (b.fields.includes('status'))
              add('UPDATE accounts SET active=? WHERE id=?', active, entity);
            if (b.fields.includes('sheet'))
              add('UPDATE accounts SET sheet_tab=? WHERE id=?', code, entity);
          }
          for (const person of members)
            add(
              'INSERT OR IGNORE INTO account_assignments(account_id,user_id) VALUES(?,?)',
              entity,
              person!.id,
            );
        } else {
          if (!existing) {
            add(
              "INSERT INTO users(id,name,email,role,active,created_at) VALUES(?,?,?,'EMPLOYEE',?,?)",
              entity,
              name,
              key,
              active,
              Date.now(),
            );
            add('INSERT INTO user_onboarding VALUES(?,1)', entity);
            add(
              'INSERT INTO wz_staff(user_id,code,department,employment,start) VALUES(?,?,?,?,?)',
              entity,
              code || null,
              department,
              employment,
              start,
            );
            add(
              'INSERT OR IGNORE INTO contract_assignments SELECT lower(hex(randomblob(16))),id,?,? FROM contract_templates',
              entity,
              Date.now(),
            );
          } else if (b.mode === 'update') {
            add('INSERT OR IGNORE INTO wz_staff(user_id) VALUES(?)', entity);
            for (const field of b.fields) {
              if (field === 'name') add('UPDATE users SET name=? WHERE id=?', name, entity);
              if (field === 'status') {
                add('UPDATE users SET active=? WHERE id=?', active, entity);
                if (!active) add('DELETE FROM sessions WHERE user_id=?', entity);
              }
              if (field === 'department' || field === 'employment' || field === 'start')
                add(
                  'UPDATE wz_staff SET ' + field + '=? WHERE user_id=?',
                  { department, employment, start }[field],
                  entity,
                );
            }
          }
          for (const a of assignments) {
            add(
              'INSERT OR IGNORE INTO project_assignments(project_id,user_id) VALUES(?,?)',
              a.project,
              entity,
            );
            add(
              'INSERT OR IGNORE INTO wz_roles(project_id,user_id,role,lead) VALUES(?,?,?,?)',
              a.project,
              entity,
              a.role,
              lead,
            );
          }
        }
        statements.push(
          audit(u, 'wz_import', entity, outcome, null, {
            run: b.run,
            row: b.offset + index,
            scope: p,
            fields: b.fields,
            assignments,
            members: members.map((x) => x?.id),
          }),
        );
      }
      add(
        'INSERT INTO wz_imports VALUES(?,?,?,?,?,?,?,NULL)',
        b.run,
        u.id,
        p,
        key,
        entity,
        outcome,
        Date.now(),
      );
    }
    return { outcome, entity, existing: !!existing };
  });
  if (statements.length) await tx.batch(statements);
  return { results };
}
export async function reverse(c: Context, run: string) {
  const { tx, p, u, manage, rows } = c;
  guard(manage);
  const eligible = p
    ? `EXISTS(SELECT 1 FROM accounts WHERE id=i.entity AND project_id=i.scope)
       AND NOT EXISTS(SELECT 1 FROM task_entries WHERE account_id=i.entity)
       AND NOT EXISTS(SELECT 1 FROM task_pool WHERE account_id=i.entity)
       AND NOT EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=i.entity)`
    : `EXISTS(SELECT 1 FROM users WHERE id=i.entity AND role='EMPLOYEE' AND password_hash IS NULL AND google_sub IS NULL)
       AND NOT EXISTS(SELECT 1 FROM task_entries WHERE user_id=i.entity)
       AND NOT EXISTS(SELECT 1 FROM time_entries WHERE user_id=i.entity)
       AND NOT EXISTS(SELECT 1 FROM contract_assignments a JOIN contract_signatures s ON s.assignment_id=a.id WHERE a.user_id=i.entity)`;
  const records = await rows(
    `SELECT entity FROM wz_imports i WHERE run=? AND actor=? AND scope=? AND outcome='created' AND reversed IS NULL AND ${eligible} LIMIT 25`,
    uid.parse(run),
    u.id,
    p,
  );
  if (!records.length) return { count: 0 };
  const entities = JSON.stringify(records.map((x) => x.entity));
  await tx.batch([
    p
      ? stmt(
          'UPDATE accounts SET active=0 WHERE id IN (SELECT value FROM json_each(?)) AND project_id=?',
          entities,
          p,
        )
      : stmt('UPDATE users SET active=0 WHERE id IN (SELECT value FROM json_each(?))', entities),
    ...(!p
      ? [stmt('DELETE FROM wz_invites WHERE user_id IN (SELECT value FROM json_each(?))', entities)]
      : []),
    stmt(
      'UPDATE wz_imports SET reversed=? WHERE run=? AND actor=? AND scope=? AND entity IN (SELECT value FROM json_each(?))',
      Date.now(),
      run,
      u.id,
      p,
      entities,
    ),
    ...records.map((r) =>
      audit(u, 'wz_import', String(r.entity), 'import_deactivated', null, { run, p }),
    ),
  ]);
  return { count: records.length };
}
export async function invite(u: Actor, target: string) {
  guard(u.role === 'ADMIN');
  const key = config('RESEND_API_KEY'),
    from = config('INVITATION_FROM'),
    origin = config('APP_URL');
  guard(
    key && from && origin.startsWith('https://') && process.env.VERCEL_ENV !== 'preview',
    'Configure preview-independent invitation mail settings first.',
    503,
  );
  const raw = token(),
    hash = await sha(raw);
  const email = await transaction(true, async (tx) => {
    const user = (
      await tx.execute(
        stmt(
          "SELECT email FROM users WHERE id=? AND role='EMPLOYEE' AND active=1 AND password_hash IS NULL",
          uid.parse(target),
        ),
      )
    ).rows[0];
    guard(user && !reserved(user.email), 'Only active, unactivated employees can be invited.', 409);
    await tx.batch([
      stmt(
        'INSERT OR REPLACE INTO wz_invites VALUES(?,?,?,?)',
        target,
        user.email,
        hash,
        Date.now() + 86400000,
      ),
      audit(u, 'users', target, 'activation_requested', null, null),
    ]);
    return String(user.email);
  });
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [email],
      subject: 'Activate your ACES Workzone account',
      text:
        'Set your password within 24 hours. This link works once. ' +
        new URL(origin).origin +
        '/activate#' +
        raw,
    }),
    signal: AbortSignal.timeout(10000),
  });
  guard(response.ok, 'Invitation delivery failed. Retry to issue a fresh link.', 502);
  return { sent: true };
}
export async function activate(body: unknown) {
  const b = z
    .object({ key: z.string().regex(/^[a-f0-9]{64}$/), password: z.string().min(12).max(128) })
    .strict()
    .parse(body);
  const hash = await sha(b.key),
    client = getClient();
  guard(
    (await client.execute(stmt('SELECT 1 FROM wz_invites WHERE hash=? AND expires>?', hash, Date.now())))
      .rows.length,
    'Invalid or expired invitation.',
    400,
  );
  const password = await hashPassword(b.password);
  return transaction(true, async (tx) => {
    const row = (
      await tx.execute(
        stmt(
          `DELETE FROM wz_invites WHERE hash=? AND expires>? AND EXISTS(SELECT 1 FROM users WHERE users.id=wz_invites.user_id AND users.email=wz_invites.email AND active=1 AND role='EMPLOYEE' AND password_hash IS NULL) RETURNING user_id`,
          hash,
          Date.now(),
        ),
      )
    ).rows[0];
    guard(row, 'Invalid or expired invitation.', 400);
    await tx.batch([
      stmt('UPDATE users SET password_hash=? WHERE id=?', password, row.user_id),
      stmt('UPDATE user_onboarding SET require_password_change=0 WHERE user_id=?', row.user_id),
      stmt('DELETE FROM sessions WHERE user_id=?', row.user_id),
      stmt(
        "INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created) VALUES(?,'','Account','Account activated','Profile',?)",
        row.user_id,
        Date.now(),
      ),
      audit({ id: row.user_id }, 'users', String(row.user_id), 'activated', null, null),
    ]);
    return { saved: true };
  });
}
