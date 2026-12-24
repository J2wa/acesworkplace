import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

if (!process.env.TURSO_DATABASE_URL) throw new Error('Set TURSO_DATABASE_URL.');

function stripLeadingComments(chunk) {
  const lines = chunk.split(/\r?\n/);
  while (lines.length && (!lines[0].trim() || lines[0].trim().startsWith('--'))) {
    lines.shift();
  }
  return lines.join('\n').trim();
}

async function applyScript(client, name) {
  const source = readFileSync(new URL('./' + name, import.meta.url), 'utf8');
  const checksum = createHash('sha256').update(source).digest('hex');
  const statements = source
    .split('--> statement-breakpoint')
    .map(stripLeadingComments)
    .filter(Boolean);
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
}

const client = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

try {
  await client.execute(
    'CREATE TABLE IF NOT EXISTS workhub_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)',
  );
  await applyScript(client, 'p5-enforcement-triggers.sql');
  await applyScript(client, 'p5-direct-assignment-trigger.sql');
} finally {
  client.close();
}
