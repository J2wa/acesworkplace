// Production-only release gate. Run after the Next build, before traffic moves.
import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { reserved } from '../lib/wz-owner.mjs';

const snapshot = `SELECT
  (SELECT count(*) FROM users) people,
  (SELECT count(*) FROM task_entries) tasks,
  (SELECT count(*) FROM time_entries) hours,
  (SELECT count(*) FROM contract_signatures) signatures,
  (SELECT count(*) FROM payment_invoices) invoices,
  (SELECT count(*) FROM payment_invoice_items) items,
  (SELECT coalesce(sum(total_cents),0) FROM payment_invoices) paid`;

async function release(db) {
  const statements = readFileSync(new URL('../drizzle/0020_workzone.sql', import.meta.url), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
  const objects = statements.map((s) => {
    const match = /^CREATE (TABLE|INDEX|TRIGGER) IF NOT EXISTS (wz_\w+)\b/.exec(s);
    if (!match) throw Error('Unexpected migration statement');
    return [match[1].toLowerCase(), match[2]];
  });
  const tx = await db.transaction('write');
  try {
    const [before, admins] = await tx.batch([
      snapshot,
      `SELECT id,email FROM users u WHERE role='ADMIN' AND active=1
        AND (length(password_hash)>0 OR length(google_sub)>0)
        AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)
        AND (SELECT count(*) FROM users v WHERE lower(trim(v.email))=lower(trim(u.email)))=1`,
    ]);
    const matches = admins.rows.filter((u) => reserved(u.email));
    if (matches.length !== 1) throw Error('Designated active administrator could not be verified');
    const { id } = matches[0];
    if (process.env.VERIFIED_OWNER_ID && process.env.VERIFIED_OWNER_ID !== id)
      throw Error('Owner ID mismatch');
    const results = await tx.batch([
      ...statements,
      "SELECT type,name FROM sqlite_master WHERE name GLOB 'wz_*'",
      'SELECT user_id FROM wz_owner',
    ]);
    const schema = results.at(-2).rows;
    if (objects.some(([type, name]) => !schema.some((r) => r.type === type && r.name === name)))
      throw Error('Workzone schema verification failed');
    const binding = results.at(-1).rows[0];
    if (binding && binding.user_id !== id) throw Error('Existing owner does not match');
    if (!binding) {
      await tx.batch([
        { sql: 'INSERT INTO wz_owner(singleton,user_id) VALUES(1,?)', args: [id] },
        { sql: 'DELETE FROM sessions WHERE user_id=?', args: [id] },
        { sql: 'DELETE FROM wz_invites WHERE user_id=?', args: [id] },
        {
          sql: `INSERT INTO audit_log(id,actor_id,entity,entity_id,action,before_json,after_json,created_at)
          VALUES(?,NULL,'wz_owner',?,'owner_bound',?,?,?)`,
          args: [
            crypto.randomUUID(),
            id,
            JSON.stringify({ role: 'ADMIN', owner: false }),
            JSON.stringify({
              role: 'ADMIN',
              owner: true,
              release: process.env.VERCEL_GIT_COMMIT_SHA,
            }),
            Date.now(),
          ],
        },
      ]);
    }
    const [after, verified] = await tx.batch([
      snapshot,
      {
        sql: `SELECT 1 FROM wz_owner w JOIN users u ON w.user_id=u.id
        WHERE w.singleton=1 AND u.id=? AND u.role='ADMIN' AND u.active=1`,
        args: [id],
      },
    ]);
    if (verified.rows.length !== 1 || snapshotChanged(before.rows[0], after.rows[0]))
      throw Error('Owner or historical totals failed verification');
    await tx.commit();
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}
function snapshotChanged(before, after) {
  return Object.keys(before).some((k) => before[k] !== after[k]);
}
if (process.env.VERCEL_ENV === 'production') {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url || (process.env.VERCEL && !/^(libsql|https):\/\//.test(url)))
    throw Error('A persistent production database is required');
  const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  try {
    await release(db);
    console.log(
      'Workzone objects, designated administrator binding and historical totals verified.',
    );
  } finally {
    db.close();
  }
} else console.log('Skipping production Workzone release outside production.');
