import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
const url = process.env.TURSO_DATABASE_URL;
import { reserved } from '../lib/wz-owner.mjs';
const owner = (process.env.WORKZONE_OWNER_EMAIL || '').trim().toLowerCase();
if (!url || (process.env.VERCEL_ENV === 'preview' && !url.startsWith('file:')))
  throw Error('Use an isolated test database or a reviewed release environment.');
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
try {
  const sql = readFileSync(new URL('../drizzle/0020_workzone.sql', import.meta.url), 'utf8')
    .split('--> statement-breakpoint')
    .map((x) => x.trim())
    .filter(Boolean);
  if (sql.some((x) => !/^CREATE (TABLE|INDEX|TRIGGER) IF NOT EXISTS /.test(x)))
    throw Error('Non-additive migration');
  await db.batch(sql, 'write');
  if (process.argv.includes('--bind-owner')) {
    if (!owner || !reserved(owner)) throw Error('Set WORKZONE_OWNER_EMAIL to the designated identity.');
    const tx = await db.transaction('write');
    try {
      const rows = (
        await tx.execute({
          sql: "SELECT id,role FROM users WHERE lower(email)=? AND active=1 AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=users.id)",
          args: [owner],
        })
      ).rows;
      if (rows.length !== 1 || rows[0].id !== process.env.VERIFIED_OWNER_ID)
        throw Error('Verify the active owner identity and set VERIFIED_OWNER_ID before promotion.');
      const { id, role } = rows[0];
      const old = (await tx.execute('SELECT user_id FROM wz_owner')).rows[0];
      if (old && old.user_id !== id) throw Error('Owner already bound.');
      if (!old)
        await tx.batch([
          { sql: "UPDATE users SET role='ADMIN' WHERE id=?", args: [id] },
          { sql: 'INSERT INTO wz_owner VALUES(1,?)', args: [id] },
          { sql: 'DELETE FROM sessions WHERE user_id=?', args: [id] },
          { sql: 'DELETE FROM wz_invites WHERE user_id=?', args: [id] },
          {
            sql: "INSERT INTO audit_log VALUES(?,?,'wz_owner',?,'owner_bound',?,?,?)",
            args: [
              crypto.randomUUID(),
              id,
              id,
              JSON.stringify({ role }),
              JSON.stringify({ email: owner }),
              Date.now(),
            ],
          },
        ]);
      await tx.commit();
    } finally {
      tx.close();
    }
  }
  console.log(
    'Workzone schema verified. Owner bound:',
    !!(await db.execute('SELECT 1 FROM wz_owner')).rows.length,
  );
} finally {
  db.close();
}
