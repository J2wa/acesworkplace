import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { getClient } from '@/lib/database';
import { id, sha, stmt } from '@/lib/auth';
import { statuses } from '@/lib/wz-common';
import { handoff } from '@/lib/wz-foundation-contract';
import { localFoundation } from '@/lib/wz-handoff';
import { onboarded } from '@/lib/wz-staffing';
import { resolveLeadsWorkzoneActorId } from '@/lib/service-origins';

const uuid = z.string().uuid();
const headers = { 'Cache-Control': 'private, no-store' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });

function serviceKey(): string | null {
  const key = (process.env.WZ_LEADS_SERVICE_KEY || '').trim();
  return key.length >= 32 ? key : null;
}

function verifySig(rawBody: string, sig: string): boolean {
  const key = serviceKey();
  if (!key || !/^[a-f0-9]{64}$/.test(sig)) return false;
  const expected = createHmac('sha256', key).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

const seenNonces = new Map<string, number>();

async function consumeNonce(nonce: string, at: number): Promise<boolean> {
  const now = Date.now();
  const expiresAt = at + 15_000;
  try {
    const client = getClient();
    await client.execute(
      stmt('DELETE FROM wz_service_nonces WHERE scope=? AND expires_at<=?', 'handoff', now),
    );
    const res = await client.execute(
      stmt(
        'INSERT OR IGNORE INTO wz_service_nonces(scope, id, expires_at) VALUES(?,?,?)',
        'handoff',
        nonce,
        expiresAt,
      ),
    );
    return Number(res.rowsAffected) === 1;
  } catch (err) {
    if (err instanceof Error && /no such table:\s*wz_service_nonces/i.test(err.message)) {
      for (const [k, exp] of seenNonces) if (exp <= now) seenNonces.delete(k);
      if (seenNonces.has(nonce)) return false;
      seenNonces.set(nonce, expiresAt);
      return true;
    }
    return false;
  }
}

async function hasTable(name: string): Promise<boolean> {
  const res = await getClient().execute(
    stmt("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", name),
  );
  return res.rows.length > 0;
}

function dueDate(deadline: string, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(deadline));
}

const requestSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('project.access'),
    actorId: uuid,
    opportunityId: uuid.optional(),
    managerId: uuid.optional(),
  }),
  z.strictObject({
    op: z.literal('project.create'),
    actorId: uuid,
    handoff,
  }),
  z.strictObject({
    op: z.literal('project.status'),
    actorId: uuid,
    projectId: uuid,
    opportunityId: uuid.optional(),
  }),
  z.strictObject({
    op: z.literal('exit.status'),
    staffId: uuid,
    minSequence: z.number().int().positive().optional(),
  }),
]);

export async function POST(req: Request) {
  if (!localFoundation() || !serviceKey()) {
    return json({ error: 'Unavailable' }, 404);
  }
  const rawBody = await req.text();
  if (rawBody.length > 64_000) return json({ error: 'Payload too large' }, 400);
  const sig = req.headers.get('x-wz-leads-sig') || '';
  if (!verifySig(rawBody, sig)) return json({ error: 'Unauthorized' }, 403);

  let envelope: { at?: unknown; nonce?: unknown; payload?: unknown };
  try {
    envelope = JSON.parse(rawBody);
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  if (
    !Number.isSafeInteger(envelope.at) ||
    Math.abs(Date.now() - (envelope.at as number)) >= 15_000 ||
    typeof envelope.nonce !== 'string' ||
    envelope.nonce.length < 8 ||
    !(await consumeNonce(envelope.nonce, envelope.at as number))
  ) {
    return json({ error: 'Stale or replayed request' }, 403);
  }

  let parsed: z.infer<typeof requestSchema>;
  try {
    parsed = requestSchema.parse(envelope.payload);
  } catch {
    return json({ error: 'Invalid payload' }, 400);
  }

  const client = getClient();

  if (parsed.op === 'exit.status') {
    if (!(await hasTable('p5_exit'))) {
      return json({ exited: false }, 404);
    }
    const row = (
      await client.execute(
        stmt(
          `SELECT x.employee staffId, x.id exitId, x.created createdAt
           FROM p5_exit x JOIN users u ON u.id=x.employee
           WHERE x.employee=? AND u.active=0`,
          parsed.staffId,
        ),
      )
    ).rows[0];
    if (!row) return json({ exited: false }, 404);
    const seq = Math.max(parsed.minSequence ?? 1, 1);
    return json({
      staffId: String(row.staffId),
      exited: true,
      exitId: String(row.exitId),
      sequence: seq,
    });
  }

  if (parsed.op === 'project.access') {
    const wzActorId = resolveLeadsWorkzoneActorId(parsed.actorId);
    const actor = (
      await client.execute(
        stmt(
          `SELECT id FROM users WHERE id=? AND active=1
           AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=users.id)`,
          wzActorId,
        ),
      )
    ).rows[0];
    if (!actor) return json({ error: 'Forbidden' }, 403);
    if (await hasTable('p5_exit')) {
      const exited = (
        await client.execute(stmt('SELECT 1 FROM p5_exit WHERE employee=?', wzActorId))
      ).rows[0];
      if (exited) return json({ error: 'Forbidden' }, 403);
    }
    let managerEligible = true;
    if (parsed.managerId) {
      const mgr = (
        await client.execute(
          stmt(`SELECT 1 FROM users u WHERE u.id=? AND ${onboarded}`, parsed.managerId),
        )
      ).rows[0];
      managerEligible = Boolean(mgr);
    }
    const links = await client.execute(
      stmt(
        `SELECT l.project_id FROM wz_links l
         JOIN projects p ON p.id=l.project_id
         WHERE l.creator=? AND NOT EXISTS(
           SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.id
         )`,
        parsed.actorId,
      ),
    );
    return json({
      reader: parsed.actorId,
      managerEligible,
      allowedProjects: links.rows.map((r) => String(r.project_id)),
    });
  }

  if (parsed.op === 'project.status') {
    const link = (
      await client.execute(
        stmt(
          `SELECT p.status, json_extract(s.data,'$.status') phase,
                  json_extract(l.terms,'$.deadline') deadline
           FROM wz_links l
           JOIN projects p ON p.id=l.project_id
           JOIN wz_spaces s ON s.scope=p.id
           WHERE l.project_id=? AND l.creator=?
             AND (? IS NULL OR l.opportunity=?)
             AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.id)`,
          parsed.projectId,
          parsed.actorId,
          parsed.opportunityId ?? null,
          parsed.opportunityId ?? null,
        ),
      )
    ).rows[0];
    if (!link) return json({ error: 'Not found' }, 404);
    const status = link.status === 'archived' ? 'Archived' : z.enum(statuses).parse(link.phase);
    return json({
      status,
      nextMilestone: ['Archived', 'Completed'].includes(status) ? null : String(link.deadline),
      approvedBlockers: [],
      blockers: [],
      refreshedAt: new Date().toISOString(),
    });
  }

  // project.create — atomic idempotent creation enforcing wz_appointments grant
  if (parsed.op !== 'project.create') return json({ error: 'Unknown op' }, 400);
  const b = parsed.handoff;
  const digest = await sha(JSON.stringify(b));
  const tx = await client.transaction('write');
  try {
    const first = async (sql: string, ...args: unknown[]) =>
      (await tx.execute(stmt(sql, ...args))).rows[0];

    const prev = await first(
      'SELECT creator, digest, project_id FROM wz_links WHERE handoff=?',
      b.handoffId,
    );
    if (prev) {
      if (prev.creator !== parsed.actorId || prev.digest !== digest) {
        return json({ error: 'Handoff conflict' }, 409);
      }
      const alive = await first(
        `SELECT 1 FROM projects WHERE id=? AND NOT EXISTS(
          SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=projects.id
        )`,
        prev.project_id,
      );
      if (!alive) return json({ error: 'Project unavailable' }, 409);
      return json({ projectId: String(prev.project_id), replay: true });
    }

    const mgr = await first(
      `SELECT 1 FROM users u WHERE u.id=? AND ${onboarded}`,
      b.managerId,
    );
    if (!mgr) return json({ error: 'Manager is not eligible' }, 403);

    const grant = await first('SELECT * FROM wz_appointments WHERE handoff=?', b.handoffId);
    if (
      !grant ||
      grant.creator !== parsed.actorId ||
      grant.manager !== b.managerId ||
      grant.digest !== digest
    ) {
      return json({ error: 'Admin appointment approval required' }, 403);
    }

    const approver = await first(
      `SELECT 1 FROM users WHERE id=? AND role='ADMIN' AND active=1
       AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=users.id)`,
      grant.approved_by,
    );
    if (!approver) return json({ error: 'Approver inactive' }, 403);

    const projectId = id();
    await tx.batch([
      stmt('INSERT INTO projects(id,name) VALUES(?,?)', projectId, b.name),
      stmt(
        'INSERT INTO wz_spaces VALUES(?,?,1)',
        projectId,
        JSON.stringify({
          status: 'Draft',
          due: dueDate(b.deadline, b.timeZone),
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
        parsed.actorId,
        digest,
        JSON.stringify(b),
        Date.now(),
      ),
    ]);
    const wzActorId = resolveLeadsWorkzoneActorId(parsed.actorId);
    await tx.execute(
      stmt(
        `INSERT INTO audit_log(id,actor_id,entity,entity_id,action,before_json,after_json,created_at)
         VALUES(?,?,'workzone',?,'project-linked',NULL,?,?)`,
        id(),
        wzActorId,
        projectId,
        JSON.stringify({ handoffId: b.handoffId, approverId: String(grant.approved_by) }),
        Date.now(),
      ),
    );
    await tx.commit();
    return json({ projectId, replay: false });
  } catch (err) {
    console.error('workzone-handoff error:', err);
    return json({ error: 'Handoff unavailable' }, 503);
  } finally {
    tx.close();
  }
}
