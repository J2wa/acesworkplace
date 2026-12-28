import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { z } from 'zod';
import { transaction, guard } from './wz-access';
import { audit, stmt, fail } from './auth';
import { securePlatformUrl } from './platform-url';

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
      .refine((v) => !v || !!securePlatformUrl(v), 'Use an HTTPS login URL without credentials.')
      .optional(),
    revision: z.number().int().nonnegative().optional(),
    rotated: z.boolean().optional(),
  })
  .strict();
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
  return transaction(b.action === 'save', async (tx) => {
    const admin = u.role === 'ADMIN';
    guard(admin || b.action !== 'save', 'Administrator access required.', 403);
    const row = (
      await tx.execute(
        stmt(
          `SELECT c.ciphertext,s.rotation_required,coalesce(s.revision,0) revision,
      l.work_enabled,l.work_url,a.project_id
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
        AND NOT EXISTS(SELECT 1 FROM account_assignments WHERE account_id=a.id AND user_id<>u.id)))`,
          u.id,
          u.role,
          b.account_id,
        ),
      )
    ).rows[0];
    guard(row, 'You do not have access to this work account.', 403);
    const old = row.ciphertext
      ? decrypt(String(row.ciphertext), b.account_id)
      : { username: '', password: '', login_url: '' };
    const link = securePlatformUrl(old.login_url);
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
      await tx.execute(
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
       reserved=max(reserved,rotation_required),rotation_required=0`,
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
      login_url: link || (!admin && row.work_enabled ? securePlatformUrl(String(row.work_url)) : ''),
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
