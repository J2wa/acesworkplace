import { reserved } from './wz-owner.mjs';
import type { Transaction } from '@libsql/client';
import { z } from 'zod';
import {
  all,
  audit,
  config,
  fail,
  hashPassword,
  id,
  loginResponse,
  session,
  sha,
  stmt,
  token,
} from './auth';
import { getClient } from './database';
import { ensureContracts } from './contracts';
import { ensureUnifiedSchema } from './unified-schema';
import {
  assignWithinTransaction,
  checkInviteProject,
  ensureDirectAssignmentSchema,
} from './direct-assignment';

const schema = [
  `CREATE TABLE IF NOT EXISTS wz_project_invites (
    id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    issuer TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, email TEXT,
    parent TEXT REFERENCES wz_project_invites(id) ON DELETE CASCADE,
    capacity INTEGER NOT NULL CHECK(capacity>0), created INTEGER NOT NULL, expires INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','sent','failed','shared','revoked'))
  )`,
  'CREATE INDEX IF NOT EXISTS wz_invite_project ON wz_project_invites(project,created)',
  'CREATE INDEX IF NOT EXISTS wz_invite_email ON wz_project_invites(email,created)',
  'CREATE INDEX IF NOT EXISTS wz_invite_parent ON wz_project_invites(parent,created)',
  `CREATE TABLE IF NOT EXISTS wz_invite_claims (
    invite TEXT NOT NULL REFERENCES wz_project_invites(id) ON DELETE CASCADE,
    employee TEXT NOT NULL, reserved INTEGER NOT NULL, joined INTEGER,
    PRIMARY KEY(invite,employee)
  )`,
];
let ready: Promise<unknown> | undefined;
async function prepare() {
  await (ready ??= getClient()
    .batch(schema, 'write')
    .catch((e) => {
      ready = undefined;
      throw e;
    }));
}
async function write<T>(fn: (tx: Transaction) => Promise<T>) {
  const tx = await getClient().transaction('write');
  try {
    const result = await fn(tx);
    await tx.commit();
    return result;
  } finally {
    if (!tx.closed) await tx.rollback();
    tx.close();
  }
}
const address = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);
const key = z.string().regex(/^[0-9a-f]{64}$/, 'Invalid invitation link.');
const projectId = z.string().min(1).max(100);
const ttl = z.number().int().min(1).max(30);
const adminInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), projectId }),
  z.object({ action: z.literal('revoke'), projectId, id: z.string().uuid() }),
  z.object({
    action: z.literal('share'),
    projectId,
    days: ttl,
    limit: z.number().int().min(1).max(200),
  }),
  z.object({
    action: z.literal('email'),
    projectId,
    days: ttl,
    emails: z.array(address).min(1).max(50),
  }),
]);
const day = 86400000;
type Actor = { id: string; role: string; email: string };
function urlFor(secret: string) {
  const origin = new URL(config('APP_URL') || 'https://workplace.acesintelligence.xyz').origin;
  if (process.env.VERCEL && !origin.startsWith('https://'))
    fail('Set the secure Workzone URL first.', 503);
  return origin + '/join#' + secret;
}
async function prepareInvite(
  project: string,
  issuer: string,
  email: string | null,
  expires: number,
  capacity: number,
  parent: string | null = null,
) {
  const secret = token(),
    inviteId = id();
  const insert = stmt(
    `INSERT INTO wz_project_invites(id,project,issuer,digest,email,parent,capacity,created,expires,state)
    VALUES(?,?,?,?,?,?,?,?,?,?)`,
    inviteId,
    project,
    issuer,
    await sha(secret),
    email,
    parent,
    capacity,
    Date.now(),
    expires,
    email ? 'pending' : 'shared',
  );
  return { insert, id: inviteId, email, url: urlFor(secret), expires };
}

async function deliver(
  items: Awaited<ReturnType<typeof prepareInvite>>[],
  name: string,
  verification = false,
) {
  const apiKey = config('RESEND_API_KEY');
  const batch = items.length > 1;
  let ok = false;
  try {
    if (!apiKey || process.env.VERCEL_ENV === 'preview')
      fail('Invitation email is unavailable. Check Workzone mail settings.', 503);
    const messages = items.map((item) => ({
      from: config('INVITATION_FROM') || 'ACES Intelligence <workzone@acesintelligence.xyz>',
      to: [item.email],
      subject: verification
        ? 'Verify your email for ACES Workzone'
        : 'Your ACES Workzone project invitation',
      text: [
        verification
          ? 'Use this personal link to verify your email and continue joining ' + name + '.'
          : 'You’re invited to join ' + name + ' as a contributor in ACES Workzone.',
        item.url,
        'Sign in with this email or create your account, then complete any required agreements and select Join project.',
        'This link is for you only. It expires ' + new Date(item.expires).toUTCString() + '.',
        'If you did not expect this email, you can ignore it.',
      ].join('\n\n'),
    }));
    const res = await fetch('https://api.resend.com/emails' + (batch ? '/batch' : ''), {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'project-invite-' + items[0].id,
      },
      body: JSON.stringify(batch ? messages : messages[0]),
      signal: AbortSignal.timeout(12000),
    });
    const result = await res.json();
    ok =
      res.ok &&
      (batch
        ? result?.data?.length === items.length && result.data.every((r: { id?: string }) => !!r.id)
        : !!result?.id);
  } catch {
    ok = false;
  }
  await getClient().batch(
    items.map((i) =>
      stmt(
        "UPDATE wz_project_invites SET state=? WHERE id=? AND state='pending'",
        ok ? 'sent' : 'failed',
        i.id,
      ),
    ),
    'write',
  );
  if (!ok)
    fail(
      'Email delivery could not be confirmed. These links were disabled. Check your mail settings and retry.',
      502,
    );
}
export async function manageInvites(actor: Actor, raw: unknown) {
  if (actor.role !== 'ADMIN') fail('Administrator access required.', 403);
  const b = adminInput.parse(raw);
  await prepare();
  if (b.action === 'list') {
    return {
      items: await all(
        `SELECT i.id,i.email,i.capacity,i.created,i.expires,i.state,
       (SELECT count(*) FROM wz_invite_claims c WHERE c.invite=i.id) AS used,
       (SELECT count(*) FROM wz_invite_claims c WHERE c.invite=i.id AND c.joined IS NOT NULL) AS joined
       FROM wz_project_invites i WHERE project=? AND parent IS NULL ORDER BY created DESC`,
        b.projectId,
      ),
    };
  }
  if (b.action === 'revoke') {
    return write(async (tx) => {
      const result = await tx.execute(
        stmt(
          "UPDATE wz_project_invites SET state='revoked' WHERE id=? AND project=? AND parent IS NULL AND state IN ('shared','sent','pending')",
          b.id,
          b.projectId,
        ),
      );
      if (!result.rowsAffected) fail('Invitation unavailable.', 404);
      await tx.execute(audit(actor, 'projects', b.projectId, 'invite_revoked', null, { id: b.id }));
      return { revoked: true };
    });
  }
  const { items, name } = await write(async (tx) => {
    const project = await checkInviteProject(tx, b.projectId);
    const expires = Date.now() + b.days * day;
    const items =
      b.action === 'email'
        ? await Promise.all(
            [...new Set(b.emails)].map((email) =>
              prepareInvite(b.projectId, actor.id, email, expires, 1),
            ),
          )
        : [await prepareInvite(b.projectId, actor.id, null, expires, b.limit)];
    await tx.batch(items.map((i) => i.insert));
    await tx.execute(
      audit(actor, 'projects', b.projectId, 'invites_created', null, {
        ids: items.map((i) => i.id),
        expires,
      }),
    );
    return { items, name: project.name };
  });
  if (b.action === 'share') return { url: items[0].url };
  await deliver(items, name);
  return { sent: items.length };
}

// A verification email derived from a shared link always uses the parent's quota and revocation state.
async function lookup(db: Transaction | ReturnType<typeof getClient>, secret: string) {
  const now = Date.now();
  const row = (
    await db.execute(
      stmt(
        `SELECT i.email,r.id,r.project,r.issuer,r.capacity,min(i.expires,r.expires) AS expires,
      (SELECT count(*) FROM wz_invite_claims c WHERE c.invite=r.id) AS used
      FROM wz_project_invites i JOIN wz_project_invites r ON r.id=coalesce(i.parent,i.id)
      JOIN users u ON u.id=r.issuer AND u.role='ADMIN' AND u.active=1
      WHERE i.digest=? AND i.state IN ('shared','sent') AND r.state IN ('shared','sent')
      AND i.expires>? AND r.expires>?`,
        await sha(secret),
        now,
        now,
      ),
    )
  ).rows[0];
  if (!row) fail('This invitation is invalid, expired or revoked. Request a new link.', 410);
  const project = await checkInviteProject(db, String(row.project));
  return {
    id: String(row.id),
    issuer: String(row.issuer),
    project: project.id,
    name: project.name,
    email: row.email ? String(row.email) : null,
    expires: Number(row.expires),
    capacity: Number(row.capacity),
    full: Number(row.used) >= Number(row.capacity),
  };
}
const exhausted = 'This invitation has reached its limit. Ask for another link.';
async function available(
  db: Transaction | ReturnType<typeof getClient>,
  invite: Awaited<ReturnType<typeof lookup>>,
  userId?: string,
) {
  const claim = userId
    ? (
        await db.execute(
          stmt('SELECT joined FROM wz_invite_claims WHERE invite=? AND employee=?', invite.id, userId),
        )
      ).rows[0]
    : undefined;
  if (claim?.joined) fail('You already used this invitation. Open Workzone to view your projects.', 409);
  if (!claim && invite.full) fail(exhausted, 409);
  return !!claim;
}
// Only a validated, email-bound link can identify a signed-out recipient.
// The caller never chooses a lookup email and receives no account fields.
async function recipientStep(db: Transaction | ReturnType<typeof getClient>, email: string) {
  const normalized = email.trim().toLowerCase();
  if (reserved(normalized) || normalized === config('ADMIN_EMAIL').trim().toLowerCase())
    return 'unavailable';
  const record = (
    await db.execute(
      stmt(
        `WITH matches AS (
      SELECT u.id,u.role,u.active,u.password_hash IS NOT NULL AS has_password
      FROM users u WHERE lower(trim(u.email))=?
    )
    SELECT (SELECT count(*) FROM matches) AS total,
      EXISTS(SELECT 1 FROM matches m WHERE m.role='EMPLOYEE' AND m.active=1
        AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=m.id)
        AND NOT EXISTS(SELECT 1 FROM p5_exit e WHERE e.employee=m.id)) AS enabled,
      EXISTS(SELECT 1 FROM matches WHERE has_password=1) AS can_login,
      EXISTS(SELECT 1 FROM wz_recruitment_onboardings WHERE lower(trim(applicant_email))=?
        AND status NOT IN ('active_assigned','expired','failed','withdrawn','cancelled')) AS onboarding`,
        normalized,
        normalized,
      ),
    )
  ).rows[0];
  if (Number(record.total) === 0) return record.onboarding ? 'onboarding' : 'register';
  if (Number(record.total) !== 1 || !record.enabled) return 'unavailable';
  if (record.can_login) return 'signin';
  return record.onboarding ? 'onboarding' : 'unavailable';
}

export async function guestInvite(req: Request, raw: unknown) {
  const b = z
    .discriminatedUnion('action', [
      z.object({ action: z.literal('inspect'), token: key }),
      z.object({ action: z.literal('verify'), token: key, email: address }),
      z.object({
        action: z.literal('register'),
        token: key,
        email: address,
        name: z.string().trim().min(2).max(150),
        password: z.string().min(12).max(128),
      }),
    ])
    .parse(raw);
  await prepare();
  const viewer = await session(req, false);
  const invite = await lookup(getClient(), b.token);
  if (b.action === 'inspect') {
    // A full invitation may have a place reserved for the recipient finishing onboarding.
    if (viewer) await available(getClient(), invite, viewer.id);
    if (!viewer && invite.email) await ensureUnifiedSchema();
    return {
      next: !viewer && invite.email ? await recipientStep(getClient(), invite.email) : null,
      name: invite.name,
      personal: !!invite.email,
      expires: invite.expires,
      signedIn: !!viewer,
      match:
        !viewer ||
        (viewer.role === 'EMPLOYEE' && (!invite.email || viewer.email.toLowerCase() === invite.email)),
      full: invite.full,
    };
  }
  if (viewer) fail('Sign out before creating a different account.', 409);
  if (invite.full) fail(exhausted, 409);
  if (b.action === 'verify') {
    const item = await write(async (tx) => {
      const current = await lookup(tx, b.token);
      if (current.email || current.full) fail('Use an available shared link.', 409);
      const now = Date.now();
      const counts = (
        await tx.execute(
          stmt(
            `SELECT
        (SELECT count(*) FROM wz_project_invites WHERE parent=? AND created>?) AS link_count,
        (SELECT count(*) FROM wz_project_invites WHERE email=? AND parent IS NOT NULL AND created>?) AS email_count`,
            current.id,
            now - 3600000,
            b.email,
            now - 3600000,
          ),
        )
      ).rows[0];
      if (
        Number(counts.link_count) >= Math.max(20, 3 * current.capacity) ||
        Number(counts.email_count) >= 3
      )
        fail('Too many requests. Try again in an hour.', 429);
      const child = await prepareInvite(
        current.project,
        current.issuer,
        b.email,
        Math.min(now + 1800000, current.expires),
        1,
        current.id,
      );
      await tx.execute(child.insert);
      return child;
    });
    await deliver([item], invite.name, true);
    return { sent: true };
  }
  if (!invite.email || b.email !== invite.email)
    fail('Use the email address that received the personal invitation.', 403);
  await Promise.all([ensureContracts(), ensureUnifiedSchema()]);
  const passwordHash = await hashPassword(b.password);
  const user = { id: id(), role: 'EMPLOYEE', email: b.email, name: b.name };
  await write(async (tx) => {
    const current = await lookup(tx, b.token);
    await available(tx, current);
    // Repeat the check under the write lock in case the account was created after inspection.
    if ((await recipientStep(tx, b.email)) !== 'register')
      fail('Use your existing sign-in or finish your current onboarding invitation.', 409);
    await tx.execute(
      stmt(
        "INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES(?,?,?,?,'EMPLOYEE',1,?)",
        user.id,
        user.name,
        user.email,
        passwordHash,
        Date.now(),
      ),
    );
    await tx.execute(
      stmt('INSERT INTO user_onboarding(user_id,require_password_change) VALUES(?,0)', user.id),
    );
    await tx.execute(
      stmt(
        'INSERT INTO wz_invite_claims(invite,employee,reserved) VALUES(?,?,?)',
        current.id,
        user.id,
        Date.now(),
      ),
    );
    await tx.execute(
      audit(user, 'users', user.id, 'project_invite_registration', null, { invite: current.id }),
    );
  });
  return loginResponse(req, user);
}
export async function acceptInvite(actor: Actor, raw: unknown) {
  if (actor.role !== 'EMPLOYEE') fail('Sign in with your employee account.', 403);
  const { token: secret } = z.object({ token: key }).parse(raw);
  await Promise.all([
    prepare(),
    ensureContracts(),
    ensureUnifiedSchema(),
    ensureDirectAssignmentSchema(),
  ]);
  return write(async (tx) => {
    const invite = await lookup(tx, secret);
    const user = (
      await tx.execute(
        stmt("SELECT email FROM users WHERE id=? AND active=1 AND role='EMPLOYEE'", actor.id),
      )
    ).rows[0];
    if (!user || (invite.email && invite.email !== String(user.email).trim().toLowerCase()))
      fail('Sign in with the invited email address.', 403);
    const reserved = await available(tx, invite, actor.id);
    const result = await assignWithinTransaction(
      tx,
      { id: invite.issuer, role: 'ADMIN' },
      {
        projectId: invite.project,
        employeeIds: [actor.id],
        projectRole: 'Contributor',
        requestMissingContracts: false,
      },
    );
    const outcome = result.results[0];
    if (!['assigned', 'skipped_duplicate'].includes(outcome.outcome)) fail(outcome.reason, 409);
    if (reserved)
      await tx.execute(
        stmt(
          'UPDATE wz_invite_claims SET joined=? WHERE invite=? AND employee=?',
          Date.now(),
          invite.id,
          actor.id,
        ),
      );
    else if (invite.email || outcome.outcome === 'assigned')
      await tx.execute(
        stmt(
          'INSERT INTO wz_invite_claims(invite,employee,reserved,joined) VALUES(?,?,?,?)',
          invite.id,
          actor.id,
          Date.now(),
          Date.now(),
        ),
      );
    await tx.execute(
      audit(actor, 'projects', invite.project, 'invite_accepted', null, {
        invite: invite.id,
        outcome: outcome.outcome,
      }),
    );
    return { projectId: invite.project };
  });
}
