import { createHmac, randomUUID } from 'node:crypto';
import { createClient } from '@libsql/client';
import { z } from 'zod';
import { id, sha, stmt } from './auth';
import { guard, type Context } from './wz-access';
import { statuses } from './wz-common';
import { handoff, linkIds, type Handoff } from './wz-foundation-contract';
import { onboarded } from './wz-staffing';

import { isHosted, parsePeerOrigin } from './service-origins';

// The local mock owner is a separate file, never a join to a live Leads database.
export function localFoundationStore() {
  const url = (process.env.TURSO_DATABASE_URL || '').trim();
  if (!isHosted()) {
    return /^file:\/[^?#]+\.p2\.db$/.test(url);
  }
  return (
    process.env.VERCEL_ENV !== 'preview' &&
    process.env.WZ_FOUNDATION_ENABLED === '1' &&
    Boolean(url)
  );
}

export function localFoundation() {
  const url = (process.env.TURSO_DATABASE_URL || '').trim();
  if (!isHosted()) {
    return process.env.WZ_FOUNDATION_LOCAL === '1' && /^file:\/[^?#]+\.p2\.db$/.test(url);
  }
  return (
    process.env.VERCEL_ENV !== 'preview' &&
    process.env.WZ_FOUNDATION_ENABLED === '1' &&
    Boolean(url)
  );
}

async function leadsSnapshot(ids: z.infer<typeof linkIds>, actorId: string, appointment: boolean) {
  guard(localFoundation());
  const leadsOrigin = parsePeerOrigin(process.env.LEADS_ORIGIN);
  const key = (process.env.WZ_LEADS_SERVICE_KEY || '').trim();
  if (leadsOrigin && key.length >= 32) {
    const body = JSON.stringify({
      at: Date.now(),
      nonce: randomUUID(),
      payload: {
        handoffId: ids.handoffId,
        opportunityId: ids.opportunityId,
        actorId,
        appointment,
      },
    });
    const sig = createHmac('sha256', key).update(body).digest('hex');
    const res = await fetch(`${leadsOrigin}/api/internal/v1/workzone/scope-verify`, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', 'x-wz-leads-sig': sig },
      body,
    });
    guard(res.ok, 'Owner scope unavailable.', res.status === 403 ? 403 : 503);
    const snapshot = z
      .object({
        creator: z.string().uuid(),
        approved_digest: z.string().length(64),
        approved_blockers: z.string(),
        partnerships: z.number().int(),
      })
      .safeParse(await res.json());
    guard(snapshot.success, 'Owner scope invalid.', 503);
    return snapshot.data;
  }
  guard(!isHosted(), 'Owner scope service not configured.', 503);
  const leads = createClient({ url: process.env.TURSO_DATABASE_URL + '.leads.db' });
  try {
    const snapshot = (
      await leads.execute({
        sql: `SELECT h.creator,h.approved_digest,h.approved_blockers,a.partnerships
            FROM approved_scopes h JOIN deal_access a ON a.opportunity=h.opportunity
            WHERE h.handoff=? AND h.opportunity=? AND a.actor=CASE WHEN ? THEN h.creator ELSE ? END
            AND a.can_read=1`,
        args: [ids.handoffId, ids.opportunityId, +appointment, actorId],
      })
    ).rows[0];
    guard(snapshot);
    return snapshot;
  } finally {
    leads.close();
  }
}

async function checkManager(c: Context, manager: string) {
  guard(
    await c.first(`SELECT 1 FROM users u WHERE u.id=? AND ${onboarded}`, manager),
    'Manager is not eligible.',
    403,
  );
}

function dueDate(b: Handoff) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: b.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(b.deadline));
}

export async function createLinked(c: Context, input: unknown, appointment: boolean) {
  guard(!c.p && (!appointment || c.admin));
  const b = handoff.parse(input);
  const digest = await sha(JSON.stringify(b));
  const scope = await leadsSnapshot(b, c.u.id, appointment);
  guard(scope.partnerships === 1 && (appointment || scope.creator === c.u.id));
  const previous = await c.first(
    'SELECT creator,digest,project_id FROM wz_links WHERE handoff=?',
    b.handoffId,
  );
  if (previous) {
    guard(previous.creator === scope.creator);
    guard(previous.digest === digest, 'Handoff key already used with different terms.', 409);
    guard(!appointment, 'Already linked.', 409);
    guard(
      await c.first(
        `SELECT 1 FROM projects WHERE id=? AND NOT EXISTS(
      SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=projects.id)`,
        previous.project_id,
      ),
    );
    return { projectId: previous.project_id, replay: true };
  }
  guard(scope.approved_digest === digest, 'Approved scope required.');
  await checkManager(c, b.managerId);
  const grant = await c.first('SELECT * FROM wz_appointments WHERE handoff=?', b.handoffId);
  if (appointment) {
    if (grant) {
      guard(grant.digest === digest && grant.creator === scope.creator, 'Appointment conflict.', 409);
      return { approved: true, replay: true };
    }
    await c.tx.execute(
      stmt(
        'INSERT INTO wz_appointments VALUES(?,?,?,?,?,?)',
        b.handoffId,
        digest,
        scope.creator,
        b.managerId,
        c.u.id,
        Date.now(),
      ),
    );
    await c.record('manager-appointment', b.handoffId, { managerId: b.managerId });
    return { approved: true, replay: false };
  }
  guard(grant && grant.creator === c.u.id && grant.manager === b.managerId && grant.digest === digest);
  guard(
    await c.first(
      `SELECT 1 FROM users WHERE id=? AND role='ADMIN' AND active=1
    AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=users.id)`,
      grant.approved_by,
    ),
  );
  const projectId = id();
  await c.tx.batch([
    stmt('INSERT INTO projects(id,name) VALUES(?,?)', projectId, b.name),
    stmt(
      'INSERT INTO wz_spaces VALUES(?,?,1)',
      projectId,
      JSON.stringify({
        status: 'Draft',
        due: dueDate(b),
        tracking: false,
      }),
    ),
    stmt('INSERT INTO project_time_tracking VALUES(?,0)', projectId),
    stmt('INSERT INTO project_assignments(project_id,user_id) VALUES(?,?)', projectId, b.managerId),
    stmt(
      "INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES(?,?,'Manager',0)",
      projectId,
      b.managerId,
    ),
    stmt('INSERT INTO wz_staffing VALUES(?,1,?)', projectId, JSON.stringify(b.staffing)),
    stmt(
      `INSERT INTO wz_links(handoff,opportunity,project_id,creator,digest,terms,created)
          VALUES(?,?,?,?,?,?,?)`,
      b.handoffId,
      b.opportunityId,
      projectId,
      c.u.id,
      digest,
      JSON.stringify(b),
      Date.now(),
    ),
  ]);
  await c.record('project-linked', projectId, { handoffId: b.handoffId, approverId: grant.approved_by });
  return { projectId, replay: false };
}

export async function linkedStatus(c: Context, input: unknown) {
  guard(!c.p);
  const ids = linkIds.extend({ projectId: z.string().uuid() }).strict().parse(input);
  const scope = await leadsSnapshot(ids, c.u.id, false);
  const link = await c.first(
    `SELECT p.status,json_extract(s.data,'$.status') phase,
    json_extract(l.terms,'$.deadline') deadline FROM wz_links l JOIN projects p ON p.id=l.project_id
    JOIN wz_spaces s ON s.scope=p.id WHERE l.handoff=? AND l.opportunity=? AND l.project_id=?
    AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.id)`,
    ids.handoffId,
    ids.opportunityId,
    ids.projectId,
  );
  guard(link);
  const status = link.status === 'archived' ? 'Archived' : z.enum(statuses).parse(link.phase);
  return {
    status,
    nextMilestone: ['Archived', 'Completed'].includes(status) ? null : link.deadline,
    blockers: z
      .array(z.enum(['inputs_due', 'client_review', 'access_pending']))
      .parse(JSON.parse(String(scope.approved_blockers))),
    refreshedAt: new Date().toISOString(),
  };
}
