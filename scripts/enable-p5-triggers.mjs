import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

if (!process.env.TURSO_DATABASE_URL) throw new Error('Set TURSO_DATABASE_URL.');

const name = 'p5-enforcement-triggers.sql';
const source = readFileSync(new URL('./p5-enforcement-triggers.sql', import.meta.url), 'utf8');
const checksum = createHash('sha256').update(source).digest('hex');
const statements = source
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter(Boolean);

const client = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

try {
  await client.execute(
    'CREATE TABLE IF NOT EXISTS workhub_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)',
  );
  const previous = await client.execute({
    sql: 'SELECT checksum FROM workhub_migrations WHERE name=?',
    args: [name],
  });
  if (previous.rows.length) {
    if (previous.rows[0].checksum !== checksum) {
      throw new Error('Applied trigger script changed: ' + name);
    }
    console.log('Already applied ' + name);
  } else {
    await client.batch(
      [
        ...statements,
        {
          sql: 'INSERT INTO workhub_migrations VALUES(?,?,?)',
          args: [name, checksum, Date.now()],
        },
      ],
      'write',
    );
    console.log('Applied ' + name);
  }
} finally {
  client.close();
}
