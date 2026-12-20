import { z } from 'zod';
import { id, stmt } from './auth';
import { guard, type Context } from './wz-access';
import { publication } from './wz-read';
import { callOwner } from './p5-local';

// Local Mail double. Store only the P2 operation, stable IDs and a generic link.
async function simulate(
  c: Context,
  key: string,
  operation: 'mailbox.request' | 'mail.notify' | 'mail.revoke',
  payload: Record<string, string | null>,
) {
  const link =
    operation === 'mail.notify'
      ? payload.projectId
        ? '/projects/' + payload.projectId + '/announcements'
        : '/'
      : null;
  const state =
    operation === 'mail.notify'
      ? 'queued'
      : operation === 'mailbox.request'
        ? 'pending'
        : process.env.WZ_REVOKE_LOCAL === '1' && process.env.P5_MAIL_FAILURE !== '1'
          ? 'revoked'
          : 'unconfirmed';
  await c.tx.execute(
    stmt(
      `INSERT INTO p5_mail_mock VALUES(?,?,?,?,?,?)
 ON CONFLICT(key) DO UPDATE SET state=excluded.state WHERE state='unconfirmed'`,
      key,
      operation,
      JSON.stringify(payload),
      state,
      link,
      operation === 'mailbox.request' ? id() : null,
    ),
  );
  const record = await c.first(
    'SELECT request_id requestId,state FROM p5_mail_mock WHERE key=?',
    key,
  );
  guard(record);
  return record.requestId
    ? { requestId: String(record.requestId), state: String(record.state) }
    : { state: String(record.state) };
}
export async function queue(c: Context, key: string, kind: string, subject: string) {
  if (kind === 'revoke') return;
  const people = await c.rows(
    `SELECT DISTINCT employee_id FROM p5_members
 WHERE (?='' OR project_id=?) AND (?='publication' OR employee_id=?)`,
    c.p,
    c.p,
    kind,
    subject,
  );
  if (kind === 'mailbox') guard(people.length);
  for (const { employee_id: employee } of people) {
    await c.tx.execute(
      stmt(
        "INSERT OR IGNORE INTO p5_dispatch VALUES(?,?,?,?,?,'waiting')",
        key + ':' + employee,
        key,
        id(),
        c.p,
        employee,
      ),
    );
  }
}
export async function dispatch(c: Context, input: unknown) {
  guard(c.admin);
  const { retryKey } = z
    .object({ retryKey: z.string().min(1).max(250) })
    .strict()
    .parse(input);
  const r = await c.first(
    `SELECT r.* FROM wz_recovery r JOIN users u ON u.id=r.owner
 WHERE r.retry_key=? AND r.scope=? AND u.active=1 AND u.role='ADMIN' AND r.kind IN ('mailbox','publication')
 AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)`,
    retryKey,
    c.p,
  );
  guard(r);
  const mailbox = r.kind === 'mailbox';
  guard(process.env[mailbox ? 'WZ_MAILBOX_LOCAL' : 'WZ_NOTIFY_LOCAL'] === '1', 'Disabled.', 409);
  if (!mailbox) await publication(c, String(r.subject));
  let sent = 0;
  for (const d of await c.rows(
    "SELECT * FROM p5_dispatch WHERE review=? AND state='waiting'",
    retryKey,
  )) {
    const employeeId = String(d.employee);
    const ok = await c.first(
      "SELECT 1 FROM p5_members WHERE employee_id=? AND (?='' OR project_id=?)",
      employeeId,
      c.p,
      c.p,
    );
    let state = 'cancelled';
    if (ok) {
      const reviewId = String(d.review_id);
      const response = mailbox
        ? await simulate(c, `mailbox:${employeeId}:${reviewId}`, 'mailbox.request', {
            employeeId,
            reviewId,
          })
        : await simulate(
            c,
            `notify:${c.p || 'company'}:${r.subject}:${employeeId}`,
            'mail.notify',
            { projectId: c.p || null, postId: String(r.subject), employeeId },
          );
      state = response.state;
      sent++;
    }
    await c.tx.execute(stmt('UPDATE p5_dispatch SET state=? WHERE key=?', state, d.key));
  }
  await c.tx.execute(
    stmt("UPDATE wz_recovery SET result='simulated review complete' WHERE retry_key=?", retryKey),
  );
  return { simulated: sent };
}
export async function exitCompany(c: Context, input: unknown) {
  guard(c.admin && !c.p);
  const { employeeId: e } = z
    .object({ employeeId: z.string().uuid(), confirmed: z.literal(true) })
    .strict()
    .parse(input);
  const existing = await c.first('SELECT id FROM p5_exit WHERE employee=?', e);
  if (existing) return { exitId: existing.id };
  guard(await c.first("SELECT 1 FROM users WHERE id=? AND role='EMPLOYEE'", e));
  const exitId = id();
  await c.tx.batch([
    stmt('INSERT INTO p5_exit VALUES(?,?,?,?)', e, exitId, c.u.id, Date.now()),
    stmt('UPDATE users SET active=0 WHERE id=?', e),
    stmt('DELETE FROM sessions WHERE user_id=?', e),
    stmt('DELETE FROM wz_invites WHERE user_id=?', e),
    stmt('DELETE FROM p5_codes WHERE employee=?', e),
    stmt('DELETE FROM project_assignments WHERE user_id=?', e),
    stmt('DELETE FROM account_assignments WHERE user_id=?', e),
    stmt('DELETE FROM wz_alerts WHERE recipient=?', e),
    stmt(
      'UPDATE p5_assignments SET ended=coalesce(ended,?),manager=NULL WHERE person IN (SELECT person FROM p5_people WHERE employee=? AND approved_by IS NOT NULL)',
      Date.now(),
      e,
    ),
    stmt(
      "UPDATE p5_dispatch SET state='cancelled' WHERE employee=? AND state IN ('waiting','queued','pending')",
      e,
    ),
    stmt(
      "UPDATE p5_mail_mock SET state='cancelled' WHERE json_extract(payload,'$.employeeId')=? AND state IN ('pending','queued')",
      e,
    ),
    stmt(
      `INSERT INTO p5_revocations(exit_id,app,state) VALUES(?,'workzone','confirmed'),(?,'careers','urgent'),(?,'mail','urgent'),(?,'leads','urgent')`,
      exitId,
      exitId,
      exitId,
      exitId,
    ),
  ]);
  await c.record('company-exit', exitId, { employeeId: e });
  return { exitId };
}
// Always run AFTER local revocation commits. A crashed worker leaves durable urgent rows.
export async function verifyExit(c: Context, input: unknown) {
  guard(c.admin && !c.p);
  const { exitId } = z.object({ exitId: z.string().uuid() }).strict().parse(input);
  const e = await c.first(
    'SELECT employee FROM p5_exit JOIN users ON users.id=employee WHERE p5_exit.id=? AND active=0',
    exitId,
  );
  guard(e);
  const employeeId = String(e.employee);
  for (const r of await c.rows(
    "SELECT app FROM p5_revocations WHERE exit_id=? AND state='urgent' AND app IN ('careers','mail')",
    exitId,
  )) {
    let ok = false;
    try {
      if (r.app === 'mail')
        ok =
          (
            await simulate(c, `revoke:${employeeId}:${exitId}`, 'mail.revoke', {
              employeeId,
              exitId,
            })
          ).state === 'revoked';
      else ok = (await callOwner({ op: 'company.exit', employeeId, exitId })).state === 'revoked';
    } catch {
      /* No owner confirmation. Keep the item urgent and retry with the same key. */
    }
    await c.tx.execute(
      stmt(
        'UPDATE p5_revocations SET state=?,attempts=attempts+1 WHERE exit_id=? AND app=?',
        ok ? (r.app === 'mail' ? 'simulated' : 'confirmed') : 'urgent',
        exitId,
        r.app,
      ),
    );
  }
  return {
    exitId,
    checks: await c.rows(
      'SELECT app,state,attempts FROM p5_revocations WHERE exit_id=? ORDER BY app',
      exitId,
    ),
  };
}
