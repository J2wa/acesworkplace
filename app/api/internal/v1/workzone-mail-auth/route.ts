import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { getClient } from '@/lib/database';
import { stmt } from '@/lib/auth';
import { localFoundation } from '@/lib/wz-handoff';
import { callOwner } from '@/lib/p5-local';

const uuid = z.string().uuid();
const headers = { 'Cache-Control': 'private, no-store' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });

function serviceKey(): string | null {
  const key = (process.env.WZ_MAIL_SERVICE_KEY || '').trim();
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
      stmt('DELETE FROM wz_service_nonces WHERE scope=? AND expires_at<=?', 'mail-auth', now),
    );
    const res = await client.execute(
      stmt(
        'INSERT OR IGNORE INTO wz_service_nonces(scope, id, expires_at) VALUES(?,?,?)',
        'mail-auth',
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

const requestSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('activation.check'),
    employeeId: uuid,
    applicantId: z.string().max(100).nullable().optional(),
    adminApprovalId: z.string().min(1).max(200),
    approvedByActorId: z.string().min(1).max(100),
  }),
  z.strictObject({
    op: z.literal('membership.check'),
    employeeId: uuid,
    projectId: z.string().max(100),
  }),
]);

export async function POST(req: Request) {
  if (!localFoundation() || !serviceKey()) {
    return json({ error: 'Unavailable' }, 404);
  }
  const rawBody = await req.text();
  if (rawBody.length > 16_000) return json({ error: 'Payload too large' }, 400);
  const sig = req.headers.get('x-wz-mail-sig') || '';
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

  if (parsed.op === 'membership.check') {
    const userRow = (
      await client.execute(
        stmt(
          `SELECT 1 FROM users u WHERE u.id=? AND u.active=1
           AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
           AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)`,
          parsed.employeeId,
        ),
      )
    ).rows[0];
    if (!userRow) {
      return json({
        activeMember: false,
        companyAccessActive: false,
        reason: 'employee_inactive_or_exited',
      });
    }
    const isCompanyScope = !parsed.projectId || parsed.projectId === 'company';
    const memberRow = isCompanyScope
      ? (
          await client.execute(
            stmt('SELECT 1 FROM p5_members WHERE employee_id=? LIMIT 1', parsed.employeeId),
          )
        ).rows[0]
      : (
          await client.execute(
            stmt(
              'SELECT 1 FROM p5_members WHERE employee_id=? AND project_id=?',
              parsed.employeeId,
              parsed.projectId,
            ),
          )
        ).rows[0];
    return json({
      activeMember: Boolean(memberRow),
      companyAccessActive: true,
      reason: memberRow ? 'active_project_member' : 'not_an_active_member',
    });
  }

  // activation.check
  const userRow = (
    await client.execute(
      stmt(
        `SELECT u.id FROM users u WHERE u.id=? AND u.active=1 AND u.role='EMPLOYEE'
         AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
         AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)`,
        parsed.employeeId,
      ),
    )
  ).rows[0];
  if (!userRow) {
    return json({
      verified: false,
      adminApproved: false,
      personalEmailVerified: false,
      reason: 'employee_inactive_or_exited',
    });
  }

  const approvalRow = (
    await client.execute(
      stmt(
        `SELECT r.retry_key, r.owner FROM p5_dispatch d
         JOIN wz_recovery r ON r.retry_key=d.review
         JOIN users a ON a.id=r.owner
         WHERE d.review_id=? AND d.employee=? AND r.kind='mailbox'
           AND a.active=1 AND a.role='ADMIN'
           AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=a.id)`,
        parsed.adminApprovalId,
        parsed.employeeId,
      ),
    )
  ).rows[0];
  if (!approvalRow) {
    return json({
      verified: false,
      adminApproved: false,
      personalEmailVerified: false,
      reason: 'admin_mailbox_approval_missing',
    });
  }

  const linkRow = (
    await client.execute(
      stmt(
        `SELECT p.person FROM p5_people p
         WHERE p.employee=? AND p.approved_by IS NOT NULL
           AND EXISTS(SELECT 1 FROM p5_members m WHERE m.employee_id=p.employee)`,
        parsed.employeeId,
      ),
    )
  ).rows[0];
  if (!linkRow) {
    return json({
      verified: false,
      adminApproved: true,
      personalEmailVerified: false,
      reason: 'activation_or_identity_link_unverified',
    });
  }

  const applicantId = parsed.applicantId || String(linkRow.person);
  if (applicantId !== String(linkRow.person)) {
    return json({
      verified: false,
      adminApproved: true,
      personalEmailVerified: false,
      reason: 'applicant_employee_mismatch',
    });
  }

  try {
    const emailRes = (await callOwner({
      op: 'personalEmail',
      applicant: applicantId,
      employeeId: parsed.employeeId,
    })) as { verified?: boolean; personalEmail?: string };
    if (!emailRes.verified || !emailRes.personalEmail) {
      return json({
        verified: false,
        adminApproved: true,
        personalEmailVerified: false,
        reason: 'personal_email_unverified',
      });
    }
    return json({
      verified: true,
      adminApproved: true,
      personalEmailVerified: true,
      personalEmail: emailRes.personalEmail,
      reason: 'verified_by_workzone_and_careers',
    });
  } catch {
    return json({
      verified: false,
      adminApproved: true,
      personalEmailVerified: false,
      reason: 'careers_email_check_unavailable',
    });
  }
}
