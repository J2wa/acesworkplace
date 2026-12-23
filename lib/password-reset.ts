import { createHmac } from 'node:crypto';
import { after } from 'next/server';
import { audit, checkPassword, config, fail, hashPassword, id, one, sha, stmt, token } from './auth';
import { clientIp } from './login-security';
import { passwordHashInfo } from './passwords.mjs';
import { transaction } from './wz-access';

const careers = 'https://careers.acesintelligence.xyz';
const workplace = 'https://workplace.acesintelligence.xyz';
const invalid = 'This link is invalid or has expired. Request a new link.';
const lifetime = 30 * 60_000;
const eligible = `u.active=1 AND u.password_hash IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
  AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)
  AND NOT EXISTS(SELECT 1 FROM users other WHERE other.id<>u.id AND lower(trim(other.email))=lower(trim(u.email)))`;

function configured() {
  return process.env.VERCEL_ENV === 'production' &&
    config('APP_URL').replace(/\/$/, '') === workplace && config('CAREERS_ORIGIN') === careers &&
    config('WORKZONE_ONBOARDING_RELAY_SECRET').length >= 43 &&
    config('CAREERS_WORKZONE_SERVICE_TOKEN').trim().length >= 24;
}

function sign(value: string) {
  return createHmac('sha256', config('WORKZONE_ONBOARDING_RELAY_SECRET')).update(value).digest('hex');
}

async function mail(kind: 'link' | 'changed', email: string, mailId = id(), nonce = token()) {
  const body = JSON.stringify({ kind, email, mailId, nonce, issuedAt: Date.now() });
  const response = await fetch(careers + '/api/v1/workzone/password-reset', {
    method: 'POST', body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(14000),
    headers: {
      'Content-Type': 'application/json', 'x-aces-service': 'workzone',
      'x-aces-mail-proof': sign('reset-request/v1:' + body),
      Authorization: 'Bearer ' + config('CAREERS_WORKZONE_SERVICE_TOKEN').trim()
    }
  });
  if (!response.ok || (await response.json()).accepted !== true) throw new Error('Recovery mail unavailable');
}

// Do all account-dependent work after the generic response. Never log recipient, token or provider body.
async function enqueue(job: () => Promise<void>) {
  const run = async () => {
    try { await job(); }
    catch { console.error('Workzone recovery job failed'); }
  };
  if (process.env.NODE_ENV === 'test') await run();
  else after(run);
}

async function allow(key: string, limit: number, now: number) {
  return !!await one(`INSERT INTO login_attempts(key,attempts,reset_at) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET
      attempts=CASE WHEN reset_at<=? THEN 1 ELSE attempts+1 END,
      reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END
    WHERE reset_at<=? OR attempts<? RETURNING attempts`, key, now+900000, now, now, now, limit);
}

function binding(userId: string, email: string, hash: string) {
  return sign('reset-binding/v1:' + JSON.stringify([userId, email, hash]));
}

export async function requestRecovery(req: Request, email: string) {
  if (!configured()) fail('Password recovery is unavailable. Contact your administrator.', 503);
  const now = Date.now();
  const ip = clientIp(req);
  if (ip && !await allow('recovery-ip:' + await sha(ip), 30, now)) return;
  if (!await allow('recovery-user:' + await sha(email), 3, now)) return;
  await enqueue(async () => {
    await stmt('DELETE FROM login_attempts WHERE reset_at<=?', now).run();
    await stmt('DELETE FROM wz_password_reset WHERE expires_at<=?', now).run();
    const user = await one(`SELECT u.id,u.email,u.password_hash FROM users u WHERE u.email=? AND ${eligible}`, email);
    if (!user || !passwordHashInfo(user.password_hash)) return;
    const mailId = id(), nonce = token();
    const digest = await sha(sign('reset-link/v1:' + mailId + ':' + nonce));
    await stmt('INSERT INTO wz_password_reset(token_hash,user_id,binding,expires_at) VALUES(?,?,?,?)',
      digest, user.id, binding(user.id, user.email, user.password_hash), now + lifetime).run();
    try { await mail('link', user.email, mailId, nonce); }
    catch (error) {
      await stmt('DELETE FROM wz_password_reset WHERE token_hash=?', digest).run();
      throw error;
    }
  });
}

export async function finishRecovery(raw: string, password: string) {
  if (!configured()) fail('Password recovery is unavailable. Contact your administrator.', 503);
  const digest = await sha(raw);
  const lookup = `SELECT u.id,u.email,u.password_hash,r.binding FROM wz_password_reset r JOIN users u ON u.id=r.user_id
    WHERE r.token_hash=? AND r.expires_at>? AND ${eligible}`;
  const user = await one(lookup, digest, Date.now());
  if (!user || user.binding !== binding(user.id, user.email, user.password_hash)) fail(invalid);
  if (await checkPassword(password, user.password_hash)) fail('Choose a different password from your current one.');
  const hash = await hashPassword(password);
  // Recheck eligibility and the credential snapshot inside the write lock after password hashing.
  await transaction(true, async tx => {
    const current = (await tx.execute(stmt(lookup, digest, Date.now()))).rows[0];
    if (!current || current.id !== user.id || current.email !== user.email ||
        current.password_hash !== user.password_hash || current.binding !== user.binding) fail(invalid);
    await tx.execute(stmt('UPDATE users SET password_hash=? WHERE id=?', hash, user.id));
    await tx.execute(stmt('UPDATE user_onboarding SET require_password_change=0 WHERE user_id=?', user.id));
    await tx.execute(stmt('DELETE FROM wz_password_reset WHERE user_id=?', user.id));
    await tx.execute(stmt('DELETE FROM sessions WHERE user_id=?', user.id));
    await tx.execute(stmt('DELETE FROM login_attempts WHERE key=?', await sha(user.email)));
    await tx.execute(audit(user, 'users', user.id, 'password_reset', null, null));
  });
  await enqueue(() => mail('changed', user.email));
}
