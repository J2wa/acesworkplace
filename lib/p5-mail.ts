import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { id, stmt } from './auth';
import { context, guard, transaction, type Actor, type Context } from './wz-access';
import { publication } from './wz-read';
import { callOwner, pilot } from './p5-local';

import { isHosted, parsePeerOrigin } from './service-origins';

export function liveMailConfig(): { origin: string; token: string } | null {
  if (process.env.VERCEL_ENV === 'preview') return null;
  const origin = parsePeerOrigin(process.env.P5_MAIL);
  const token = (process.env.ACES_MAIL_WORKZONE_SERVICE_TOKEN || '').trim();
  if (!origin || token.length < 24) return null;
  return { origin, token };
}

function liveLeadsConfig(): { origin: string; key: string } | null {
  if (process.env.VERCEL_ENV === 'preview') return null;
  const origin = parsePeerOrigin(process.env.P5_LEADS);
  const key = (process.env.P4_EXIT_KEY || '').trim();
  if (!origin || key.length < 32) return null;
  return { origin, key };
}

async function postLiveMail(path: string, actorId: string, body: object) {
  const cfg = liveMailConfig();
  if (!cfg) return null;
  return fetch(`${cfg.origin}${path}`, {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.token}`,
      'x-aces-service': 'workzone',
      'x-aces-actor-id': actorId,
    },
    body: JSON.stringify(body),
  });
}

export async function notifyMailMembershipRemoved(
  actorId: string,
  employeeId: string,
  projectId: string,
  eventId: string,
) {
  const cfg = liveMailConfig();
  if (!cfg) return;
  try {
    await postLiveMail('/api/v1/workzone/memberships/removed', actorId, {
      employeeId,
      projectId,
      eventId,
      sequence: Date.now(),
    });
  } catch {
    /* Best-effort cancellation on assignment removal; delivery rechecks membership. */
  }
}

// Local Mail double. Store only the P2 operation, stable IDs and a generic link.
async function simulate(
  c: Context,
  key: string,
  operation: 'mailbox.request' | 'mail.notify' | 'mail.revoke',
  payload: Record<string, string | null>,
  forced?: { state: string; requestId?: string | null },
) {
  const link =
    operation === 'mail.notify'
      ? payload.projectId
        ? '/projects/' + payload.projectId + '/announcements'
        : '/'
      : null;
  const state =
    forced?.state ??
    (isHosted()
      ? 'unconfirmed'
      : operation === 'mail.notify'
        ? 'queued'
        : operation === 'mailbox.request'
          ? 'pending'
          : process.env.WZ_REVOKE_LOCAL === '1' && process.env.P5_MAIL_FAILURE !== '1'
            ? 'revoked'
            : 'unconfirmed');
  await c.tx.execute(
    stmt(
      `INSERT INTO p5_mail_mock VALUES(?,?,?,?,?,?)
 ON CONFLICT(key) DO UPDATE SET state=excluded.state WHERE state='unconfirmed' OR state='pending'`,
      key,
      operation,
      JSON.stringify(payload),
      state,
      link,
      forced?.requestId !== undefined
        ? forced.requestId
        : operation === 'mailbox.request'
          ? id()
          : null,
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
type PreparedDispatchItem = {
  key: string;
  employeeId: string;
  reviewId: string;
  ok: boolean;
  fullName: string;
  applicantId: string | null;
};

type PreparedDispatch = {
  retryKey: string;
  mailbox: boolean;
  subject: string;
  pubVersion: number;
  mailCfg: { origin: string; token: string } | null;
  actorId: string;
  projectId: string;
  prepared: PreparedDispatchItem[];
};

type DispatchOutcome = {
  item: PreparedDispatchItem;
  state: string;
  simulateArgs?: {
    simKey: string;
    op: 'mailbox.request' | 'mail.notify';
    payload: Record<string, string | null>;
    forced?: { state: string; requestId?: string | null };
  };
};

async function prepareDispatch(c: Context, input: unknown): Promise<PreparedDispatch> {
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
  const dispatchEnabled = mailbox
    ? process.env.WZ_MAILBOX_LOCAL === '1' || process.env.WZ_MAILBOX_ENABLED === '1'
    : process.env.WZ_NOTIFY_LOCAL === '1' || process.env.WZ_NOTIFY_ENABLED === '1';
  guard(dispatchEnabled, 'Disabled.', 409);
  if (!mailbox) await publication(c, String(r.subject));
  const mailCfg = liveMailConfig();
  let pubVersion = 1;
  if (!mailbox && mailCfg) {
    const postRow = await c.first(
      'SELECT revision FROM wz_posts WHERE id=?',
      String(r.subject),
    );
    if (postRow?.revision) pubVersion = Math.max(1, Number(postRow.revision));
  }
  const waitingRows = await c.rows(
    "SELECT * FROM p5_dispatch WHERE review=? AND state='waiting'",
    retryKey,
  );
  const prepared: PreparedDispatchItem[] = [];
  for (const d of waitingRows) {
    const employeeId = String(d.employee);
    const ok = Boolean(
      await c.first(
        "SELECT 1 FROM p5_members WHERE employee_id=? AND (?='' OR project_id=?)",
        employeeId,
        c.p,
        c.p,
      ),
    );
    let fullName = 'ACES Employee';
    let applicantId: string | null = null;
    if (ok && mailCfg && mailbox) {
      const userRow = await c.first('SELECT name FROM users WHERE id=?', employeeId);
      if (userRow?.name) fullName = String(userRow.name);
      const linkRow = await c.first(
        'SELECT person FROM p5_people WHERE employee=? AND approved_by IS NOT NULL',
        employeeId,
      );
      if (linkRow?.person) applicantId = String(linkRow.person);
    }
    prepared.push({
      key: String(d.key),
      employeeId,
      reviewId: String(d.review_id),
      ok,
      fullName,
      applicantId,
    });
  }
  return {
    retryKey,
    mailbox,
    subject: String(r.subject),
    pubVersion,
    mailCfg,
    actorId: c.u.id,
    projectId: c.p,
    prepared,
  };
}

async function executeDispatchHttp(plan: PreparedDispatch): Promise<DispatchOutcome[]> {
  const outcomes: DispatchOutcome[] = [];
  for (const item of plan.prepared) {
    if (!item.ok) {
      outcomes.push({ item, state: 'cancelled' });
      continue;
    }
    if (plan.mailCfg) {
      if (plan.mailbox) {
        const desiredAddress = `emp-${item.employeeId.slice(0, 8).toLowerCase()}@acesintelligence.xyz`;
        const res = await postLiveMail('/api/v1/workzone/mailboxes/provision', plan.actorId, {
          employeeId: item.employeeId,
          applicantId: item.applicantId,
          fullName: item.fullName,
          desiredAddress,
          projectId: plan.projectId || 'company',
          adminApprovalId: item.reviewId,
        });
        if (res && res.ok) {
          const data = (await res.json()) as {
            action?: string;
            record?: { id?: string; status?: string };
          };
          const mappedState =
            data.action === 'routed_manual_review'
              ? 'manual_review'
              : data.record?.status === 'active'
                ? 'active'
                : 'pending';
          outcomes.push({
            item,
            state: mappedState,
            simulateArgs: {
              simKey: `mailbox:${item.employeeId}:${item.reviewId}`,
              op: 'mailbox.request',
              payload: { employeeId: item.employeeId, reviewId: item.reviewId },
              forced: { state: mappedState, requestId: data.record?.id ?? id() },
            },
          });
        } else {
          outcomes.push({ item, state: 'unconfirmed' });
        }
      } else {
        const workzonePath = plan.projectId ? `/projects/${plan.projectId}/announcements` : '/';
        const res = await postLiveMail('/api/v1/workzone/notifications', plan.actorId, {
          publicationId: plan.subject,
          publicationVersion: plan.pubVersion,
          projectId: plan.projectId || 'company',
          employeeId: item.employeeId,
          workzoneUrl: `https://workzone.acesintelligence.xyz${workzonePath}`,
        });
        if (res && res.ok) {
          const data = (await res.json()) as {
            notification?: { id?: string; status?: string };
          };
          const mappedState =
            data.notification?.status === 'dispatched' ? 'dispatched' : 'queued';
          outcomes.push({
            item,
            state: mappedState,
            simulateArgs: {
              simKey: `notify:${plan.projectId || 'company'}:${plan.subject}:${item.employeeId}`,
              op: 'mail.notify',
              payload: {
                projectId: plan.projectId || null,
                postId: plan.subject,
                employeeId: item.employeeId,
              },
              forced: { state: mappedState, requestId: data.notification?.id ?? null },
            },
          });
        } else {
          outcomes.push({ item, state: res?.status === 403 ? 'cancelled' : 'unconfirmed' });
        }
      }
    } else {
      outcomes.push({
        item,
        state: 'simulate',
        simulateArgs: plan.mailbox
          ? {
              simKey: `mailbox:${item.employeeId}:${item.reviewId}`,
              op: 'mailbox.request',
              payload: { employeeId: item.employeeId, reviewId: item.reviewId },
            }
          : {
              simKey: `notify:${plan.projectId || 'company'}:${plan.subject}:${item.employeeId}`,
              op: 'mail.notify',
              payload: {
                projectId: plan.projectId || null,
                postId: plan.subject,
                employeeId: item.employeeId,
              },
            },
      });
    }
  }
  return outcomes;
}

async function commitDispatchOutcomes(
  c: Context,
  retryKey: string,
  outcomes: DispatchOutcome[],
) {
  let sent = 0;
  for (const out of outcomes) {
    let finalState = out.state;
    if (out.simulateArgs) {
      const simRes = await simulate(
        c,
        out.simulateArgs.simKey,
        out.simulateArgs.op,
        out.simulateArgs.payload,
        out.simulateArgs.forced,
      );
      if (finalState === 'simulate') finalState = simRes.state;
      sent++;
    } else if (out.item.ok) {
      sent++;
    }
    await c.tx.execute(stmt('UPDATE p5_dispatch SET state=? WHERE key=?', finalState, out.item.key));
  }
  await c.tx.execute(
    stmt("UPDATE wz_recovery SET result='simulated review complete' WHERE retry_key=?", retryKey),
  );
  return { simulated: sent };
}

export async function dispatch(c: Context, input: unknown) {
  const plan = await prepareDispatch(c, input);
  const outcomes = await executeDispatchHttp(plan);
  return commitDispatchOutcomes(c, plan.retryKey, outcomes);
}

/**
 * Runs p5.dispatch in three phases (read tx -> HTTP -> write tx) so Mail's
 * callback into /api/internal/v1/workzone-mail-auth can record durable nonces
 * in wz_service_nonces without hitting SQLITE_BUSY against an open write lock.
 */
export async function runDispatchOutsideLock(actor: Actor, project: string, input: unknown) {
  const plan = await transaction(false, async (tx) => {
    const c = await context(tx, actor, project);
    guard(
      !(await c.first(
        "SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=?",
        actor.id,
      )),
    );
    guard(pilot(), 'Feature disabled.', 404);
    guard(
      await c.first("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='p5_membership'"),
      'Workforce enforcement triggers are not installed.',
      503,
    );
    return prepareDispatch(c, input);
  });
  const outcomes = await executeDispatchHttp(plan);
  return transaction(true, async (tx) => {
    const c = await context(tx, actor, project);
    return commitDispatchOutcomes(c, plan.retryKey, outcomes);
  });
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
      'UPDATE p5_assignments SET ended=coalesce(ended,?),manager=NULL WHERE person=? OR person IN (SELECT person FROM p5_people WHERE employee=? AND approved_by IS NOT NULL)',
      Date.now(),
      e,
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
type PreparedExitCheck = {
  exitId: string;
  actorId: string;
  employeeId: string;
  mailCfg: { origin: string; token: string } | null;
  leadsCfg: { origin: string; key: string } | null;
  pendingApps: string[];
};

type ExitCheckResult = {
  app: string;
  ok: boolean;
  liveConfirmed: boolean;
  simulateMail?: { state: string; requestId: null } | 'default';
};

async function prepareVerifyExit(c: Context, input: unknown): Promise<PreparedExitCheck> {
  guard(c.admin && !c.p);
  const { exitId } = z.object({ exitId: z.string().uuid() }).strict().parse(input);
  const e = await c.first(
    'SELECT employee FROM p5_exit JOIN users ON users.id=employee WHERE p5_exit.id=? AND active=0',
    exitId,
  );
  guard(e);
  const employeeId = String(e.employee);
  const mailCfg = liveMailConfig();
  const leadsCfg = liveLeadsConfig();
  const apps = leadsCfg ? "('careers','mail','leads')" : "('careers','mail')";
  const pendingRows = await c.rows(
    `SELECT app FROM p5_revocations WHERE exit_id=? AND state='urgent' AND app IN ${apps}`,
    exitId,
  );
  return {
    exitId,
    actorId: c.u.id,
    employeeId,
    mailCfg,
    leadsCfg,
    pendingApps: pendingRows.map((r) => String(r.app)),
  };
}

async function executeVerifyExitHttp(plan: PreparedExitCheck): Promise<ExitCheckResult[]> {
  const results: ExitCheckResult[] = [];
  for (const app of plan.pendingApps) {
    let ok = false;
    let liveConfirmed = false;
    let simulateMail: { state: string; requestId: null } | 'default' | undefined;
    try {
      if (app === 'mail') {
        if (plan.mailCfg && process.env.P5_MAIL_FAILURE !== '1') {
          const res = await postLiveMail('/api/v1/workzone/mailboxes/revoke', plan.actorId, {
            employeeId: plan.employeeId,
            reason: 'company_exit',
            eventId: plan.exitId,
            sequence: 1,
          });
          if (res && res.ok) {
            const body = (await res.json()) as {
              revoked?: boolean;
              signInDisabled?: boolean;
              ignored?: string | null;
            };
            if (
              body.revoked === true &&
              (body.signInDisabled === true || body.ignored === 'duplicate')
            ) {
              ok = true;
              liveConfirmed = true;
              simulateMail = { state: 'revoked', requestId: null };
            }
          }
        } else {
          simulateMail = 'default';
        }
      } else if (app === 'leads') {
        if (plan.leadsCfg) {
          const raw = JSON.stringify({
            v: 1,
            id: plan.exitId,
            source: 'workzone',
            type: 'company.exit',
            sequence: 1,
            occurredAt: new Date().toISOString(),
            recordIds: { staffId: plan.employeeId },
          });
          const sig = createHmac('sha256', plan.leadsCfg.key).update(raw).digest('hex');
          const res = await fetch(`${plan.leadsCfg.origin}/api/internal/pilot/workforce`, {
            method: 'POST',
            redirect: 'error',
            cache: 'no-store',
            signal: AbortSignal.timeout(5000),
            headers: {
              'Content-Type': 'application/json',
              'x-pilot-signature': sig,
            },
            body: raw,
          });
          if (res.ok) {
            const body = (await res.json()) as { revoked?: boolean };
            ok = body.revoked === true;
            liveConfirmed = ok;
          }
        }
      } else {
        ok =
          (
            await callOwner({
              op: 'company.exit',
              employeeId: plan.employeeId,
              exitId: plan.exitId,
            })
          ).state === 'revoked';
        liveConfirmed = ok;
      }
    } catch {
      /* No owner confirmation. Keep the item urgent and retry with the same key. */
    }
    results.push({ app, ok, liveConfirmed, simulateMail });
  }
  return results;
}

async function commitVerifyExitOutcomes(
  c: Context,
  plan: PreparedExitCheck,
  results: ExitCheckResult[],
) {
  for (const res of results) {
    let ok = res.ok;
    if (res.app === 'mail' && res.simulateMail === 'default') {
      ok =
        (
          await simulate(c, `revoke:${plan.employeeId}:${plan.exitId}`, 'mail.revoke', {
            employeeId: plan.employeeId,
            exitId: plan.exitId,
          })
        ).state === 'revoked';
    } else if (res.app === 'mail' && res.simulateMail && res.simulateMail !== 'default') {
      await simulate(
        c,
        `revoke:${plan.employeeId}:${plan.exitId}`,
        'mail.revoke',
        { employeeId: plan.employeeId, exitId: plan.exitId },
        res.simulateMail,
      );
    }
    const nextState = ok
      ? res.app === 'mail' && !res.liveConfirmed
        ? 'simulated'
        : 'confirmed'
      : 'urgent';
    await c.tx.execute(
      stmt(
        'UPDATE p5_revocations SET state=?,attempts=attempts+1 WHERE exit_id=? AND app=?',
        nextState,
        plan.exitId,
        res.app,
      ),
    );
  }
  return {
    exitId: plan.exitId,
    checks: await c.rows(
      'SELECT app,state,attempts FROM p5_revocations WHERE exit_id=? ORDER BY app',
      plan.exitId,
    ),
  };
}

// Always run AFTER local revocation commits. A crashed worker leaves durable urgent rows.
export async function verifyExit(c: Context, input: unknown) {
  const plan = await prepareVerifyExit(c, input);
  const results = await executeVerifyExitHttp(plan);
  return commitVerifyExitOutcomes(c, plan, results);
}

/**
 * Runs exit verification in three phases (read tx -> HTTP -> write tx) so
 * Leads' callback into /api/internal/v1/workzone-handoff (exit.status) never
 * hits SQLITE_BUSY against an open write lock.
 */
export async function runVerifyExitOutsideLock(actor: Actor, input: unknown) {
  const plan = await transaction(false, async (tx) => {
    const c = await context(tx, actor, '');
    guard(
      !(await c.first(
        "SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=?",
        actor.id,
      )),
    );
    guard(pilot(), 'Feature disabled.', 404);
    return prepareVerifyExit(c, input);
  });
  const results = await executeVerifyExitHttp(plan);
  return transaction(true, async (tx) => {
    const c = await context(tx, actor, '');
    return commitVerifyExitOutcomes(c, plan, results);
  });
}
