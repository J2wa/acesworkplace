import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { z } from 'zod';
import { transaction, guard } from './wz-access';
import { audit, stmt, fail } from './auth';
import { platformUrl } from './platform-url';

const passwordUpdate = z.object({
  action: z.literal('update_password'),
  account_id: z.string().min(1).max(100),
  password: z.string().min(1).max(2000),
  revision: z.number().int().nonnegative(),
}).strict();
const input = z
  .object({
    account_id: z.string().min(1).max(100),
    action: z.enum(['read', 'reveal', 'save']),
    username: z.string().trim().min(1).max(500).optional(),
    password: z.string().min(1).max(2000).optional(),
    login_url: z
      .string()
      .trim()
      .max(2048)
      .refine((v) => !v || !!platformUrl(v), 'Use an HTTP or HTTPS login URL without credentials.')
      .optional(),
    revision: z.number().int().nonnegative().optional(),
    rotated: z.boolean().optional(),
  })
  .strict()
  .or(passwordUpdate);
function key() {
  const value = process.env.WORK_ACCOUNT_CREDENTIALS_KEY;
  if (!value || !/^[a-f0-9]{64}$/i.test(value))
    fail('Account credential storage is not configured. Contact your administrator.', 503);
  return Buffer.from(value!, 'hex');
}
function encrypt(value: unknown, account: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(account));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(
    '.',
  );
}
function decrypt(value: string, account: string) {
  const [iv, tag, data] = value.split('.');
  const cipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  cipher.setAAD(Buffer.from(account));
  cipher.setAuthTag(Buffer.from(tag, 'base64'));
  return JSON.parse(
    Buffer.concat([cipher.update(Buffer.from(data, 'base64')), cipher.final()]).toString('utf8'),
  );
}
// New work accounts can be created with their credentials in the same database batch.
// Only the encrypted statement crosses the database boundary; never include the input in audit data.
export const newAccountCredentialsSchema = z
  .object({ username: z.string().min(1).max(500), password: z.string().min(1).max(2000) })
  .strict();
export function newAccountCredentialStatement(
  accountId: string,
  value: z.infer<typeof newAccountCredentialsSchema>,
) {
  return stmt(
    'INSERT INTO work_account_credentials(account_id,ciphertext) VALUES(?,?)',
    accountId,
    encrypt({ username: value.username, password: value.password, login_url: '' }, accountId),
  );
}
export async function accountCredentials(u: { id: string; role: string }, value: unknown) {
  const b = input.parse(value);
  return transaction(b.action === 'save' || b.action === 'update_password', async (tx) => {
    const admin = u.role === 'ADMIN';
    guard(admin || b.action !== 'save', 'Administrator access required.', 403);
    // Each assignment trigger records a new boundary before the matching claim audit.
    // A later manual assignment (even to the same person) invalidates an earlier claim.
    const row = (
      await tx.execute(
        stmt(
          `SELECT c.ciphertext,s.rotation_required,coalesce(s.revision,0) revision,
      l.work_enabled,l.work_url,a.project_id,
      EXISTS(SELECT 1 FROM approved_shared_accounts WHERE account_id=a.id) shared,
      (SELECT h.entity='work_account' AND h.action IN ('claim','reclaimed')
          AND h.actor_id=u.id AND json_extract(h.after_json,'$.user_id')=u.id
          AND json_extract(h.after_json,'$.project_id')=p.id
        FROM audit_log h WHERE h.entity_id=a.id AND
          (h.entity='account_assignment' OR
            (h.entity='work_account' AND h.action IN ('claim','reclaimed','assign','reassigned')))
        ORDER BY h.rowid DESC LIMIT 1) self_claimed
    FROM accounts a JOIN projects p ON p.id=a.project_id
    JOIN users u ON u.id=? AND u.active=1 AND u.role=?
    LEFT JOIN work_account_controls s ON s.account_id=a.id
    LEFT JOIN work_account_credentials c ON c.account_id=a.id
    LEFT JOIN project_links l ON l.project_id=p.id
    WHERE a.id=? AND a.active=1 AND p.status='active'
      AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE (entity='projects' AND entity_id=p.id) OR (entity='users' AND entity_id=u.id))
      AND (u.role='ADMIN' OR (coalesce(s.rotation_required,0)=0 AND coalesce(s.reserved,0)=0
        AND EXISTS(SELECT 1 FROM project_assignments WHERE project_id=p.id AND user_id=u.id)
        AND EXISTS(SELECT 1 FROM account_assignments WHERE account_id=a.id AND user_id=u.id)
        AND NOT EXISTS(SELECT 1 FROM p5_exit e WHERE e.employee=u.id)
        AND (NOT EXISTS(SELECT 1 FROM account_assignments WHERE account_id=a.id AND user_id<>u.id)
          OR EXISTS(SELECT 1 FROM approved_shared_accounts WHERE account_id=a.id))))`,
          u.id,
          u.role,
          b.account_id,
        ),
      )
    ).rows[0];
    guard(row, 'You do not have access to this work account.', 403);
    const canUpdatePassword = u.role === 'EMPLOYEE' && !!row.ciphertext && !row.shared && !!row.self_claimed;
    if (b.action === 'update_password') {
      guard(canUpdatePassword, 'Only the current claimant can update this password.', 403);
      guard(b.revision === row.revision, 'Account changed. Reopen the credential editor.', 409);
      const current = decrypt(String(row.ciphertext), b.account_id);
      guard(current.password !== b.password, 'The saved password is already the same.', 409);
      const next = await tx.execute(stmt(
        'UPDATE work_account_controls SET revision=revision+1 WHERE account_id=? AND revision=? RETURNING revision',
        b.account_id, b.revision,
      ));
      guard(next.rows.length === 1, 'Account changed. Reopen the credential editor.', 409);
      await tx.execute(stmt(
        'UPDATE work_account_credentials SET ciphertext=? WHERE account_id=?',
        encrypt({ ...current, password: b.password }, b.account_id), b.account_id,
      ));
      await tx.execute(audit(u, 'work_account', b.account_id, 'password updated', null, {
        project_id: row.project_id, user_id: u.id,
      }));
      return { saved: true, revision: next.rows[0].revision };
    }
    const old = row.ciphertext
      ? decrypt(String(row.ciphertext), b.account_id)
      : { username: '', password: '', login_url: '' };
    const link = platformUrl(old.login_url);
    if (b.action === 'save') {
      guard(b.username && b.password, 'Provide all credential fields.', 400);
      guard(
        b.revision === row.revision ||
          (!row.ciphertext && !row.rotation_required && b.revision === undefined),
        'Account changed. Reopen the credential editor.',
        409,
      );
      if (row.rotation_required) {
        guard(
          b.rotated && b.password !== old.password,
          'Change the password on the external platform first and confirm rotation.',
          409,
        );
      }
      const credential = { username: b.username, password: b.password, login_url: b.login_url ?? link };
      // The insert guard still prevents converting shared trackers into shared logins.
      if (row.shared && row.ciphertext) {
        await tx.execute(stmt('UPDATE work_account_credentials SET ciphertext=? WHERE account_id=?',
          encrypt(credential,b.account_id),b.account_id));
      } else await tx.execute(
        stmt(
          `INSERT INTO work_account_credentials(account_id,ciphertext) VALUES(?,?)
     ON CONFLICT(account_id) DO UPDATE SET ciphertext=excluded.ciphertext`,
          b.account_id,
          encrypt(credential, b.account_id),
        ),
      );
      // Keep rotated logins reserved until an admin assigns or explicitly opens them.
      await tx.execute(
        stmt(
          `INSERT INTO work_account_controls(account_id,revision) VALUES(?,1)
     ON CONFLICT(account_id) DO UPDATE SET revision=revision+1,
       reserved=CASE WHEN EXISTS(SELECT 1 FROM account_assignments WHERE account_id=work_account_controls.account_id)
         THEN 0 ELSE max(reserved,rotation_required) END,rotation_required=0`,
          b.account_id,
        ),
      );
      await tx.execute(
        audit(
          u,
          'work_account',
          b.account_id,
          row.rotation_required ? 'rotated' : 'credentials updated',
          null,
          { project_id: row.project_id },
        ),
      );
      return { saved: true };
    }
    if (b.action === 'reveal') return { password: old.password };
    return {
      username: old.username,
      configured: !!row.ciphertext,
      login_url: link || (!admin && row.work_enabled ? platformUrl(String(row.work_url)) : ''),
      ...(canUpdatePassword ? { can_update_password: true, revision: row.revision } : {}),
      ...(admin
        ? {
            revision: row.revision,
            rotation_required: !!row.rotation_required,
            unsafe: !!old.login_url && !link,
          }
        : {}),
    };
  });
}
