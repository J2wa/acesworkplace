import { createClient } from '@libsql/client';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
if (!process.env.TURSO_DATABASE_URL) throw new Error('Set TURSO_DATABASE_URL.');
const client = createClient({url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN});
function stripLeadingComments(chunk) {
  const lines = chunk.split(/\r?\n/);
  while (lines.length && (!lines[0].trim() || lines[0].trim().startsWith('--'))) {
    lines.shift();
  }
  return lines.join('\n').trim();
}

try {
  await client.execute('CREATE TABLE IF NOT EXISTS workhub_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)');
  for (const name of readdirSync('drizzle').filter(f => f.endsWith('.sql')).sort()) {
    const source = readFileSync('drizzle/' + name, 'utf8');
    const checksum = createHash('sha256').update(source).digest('hex');
    const previous = await client.execute({sql:'SELECT checksum FROM workhub_migrations WHERE name=?',args:[name]});
    if (previous.rows.length) {
      if (previous.rows[0].checksum !== checksum) throw new Error('Applied migration changed: ' + name);
      continue;
    }
    if (source.includes('-- execute-multiple')) {
      const statements = source.split('--> statement-breakpoint').map(stripLeadingComments).filter(Boolean);
      const isOffPragma = (s) => /^PRAGMA\s+(foreign_keys\s*=\s*OFF|legacy_alter_table\s*=\s*ON)\s*;?$/i.test(s);
      const isOnPragma = (s) => /^PRAGMA\s+(foreign_keys\s*=\s*ON|legacy_alter_table\s*=\s*OFF)\s*;?$/i.test(s);
      const pre = [];
      const post = [];
      const inner = [];
      for (const s of statements) {
        if (!inner.length && isOffPragma(s)) pre.push(s.replace(/;?$/, ';'));
        else if (isOnPragma(s)) post.push(s.replace(/;?$/, ';'));
        else inner.push(s.replace(/;?$/, ';'));
      }
      const script = [...pre, 'BEGIN IMMEDIATE;', ...inner, 'COMMIT;', ...post].join('\n');
      await client.executeMultiple(script);
      const fkIssues = await client.execute('PRAGMA foreign_key_check');
      if (fkIssues.rows.length) {
        throw new Error('Foreign key check failed after ' + name + ': ' + JSON.stringify(fkIssues.rows.slice(0, 5)));
      }
      await client.execute({sql:'INSERT INTO workhub_migrations VALUES(?,?,?)',args:[name,checksum,Date.now()]});
    } else {
      const statements = source.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean);
      await client.batch([...statements,{sql:'INSERT INTO workhub_migrations VALUES(?,?,?)',args:[name,checksum,Date.now()]}], 'write');
    }
    console.log('Applied ' + name);
  }
} finally { client.close(); }
