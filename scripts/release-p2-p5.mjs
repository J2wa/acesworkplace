// Production-only additive release gate for P2/P5 schema (0021) and opt-in P5 triggers.
// Run after the Next build and scripts/release-workzone.mjs, before traffic moves.
import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const snapshot = `SELECT
  (SELECT count(*) FROM users) people,
  (SELECT count(*) FROM task_entries) tasks,
  (SELECT count(*) FROM time_entries) hours,
  (SELECT count(*) FROM contract_signatures) signatures,
  (SELECT count(*) FROM payment_invoices) invoices,
  (SELECT count(*) FROM payment_invoice_items) items,
  (SELECT coalesce(sum(total_cents),0) FROM payment_invoices) paid`;

function stripLeadingComments(chunk) {
  const lines = chunk.split(/\r?\n/);
  while (lines.length && (!lines[0].trim() || lines[0].trim().startsWith('--'))) {
    lines.shift();
  }
  return lines.join('\n').trim();
}

function parseSqlFile(relUrl, pattern, label) {
  const source = readFileSync(new URL(relUrl, import.meta.url), 'utf8');
  const checksum = createHash('sha256').update(source).digest('hex');
  const statements = source
    .split('--> statement-breakpoint')
    .map(stripLeadingComments)
    .filter(Boolean);
  const objects = statements.map((sql) => {
    const match = pattern.exec(sql);
    if (!match) {
      throw new Error(`Unexpected ${label} statement: ${sql.slice(0, 80)}`);
    }
    return [match[1].toLowerCase(), match[2]];
  });
  return { checksum, statements, objects };
}

function snapshotChanged(before, after) {
  return Object.keys(before).some((k) => before[k] !== after[k]);
}

export async function releaseP2P5(db, { includeTriggers = false } = {}) {
  const mig0021 = parseSqlFile(
    '../drizzle/0021_p2_p5_production.sql',
    /^CREATE (?:UNIQUE )?(TABLE|INDEX|VIEW|TRIGGER) IF NOT EXISTS ((?:wz_|p5_|idx_wz_)\w+)\b/,
    '0021 migration',
  );
  const unifiedName = '0023_unified_recruitment_marketplace_preview.sql';
  const unified = parseSqlFile(
    '../drizzle/' + unifiedName,
    /^CREATE (?:UNIQUE )?(TABLE|INDEX) IF NOT EXISTS ((?:wz_|idx_wz_)\w+)\b/,
    '0023 migration',
  );
  if (unified.objects.length !== 15) throw new Error('Incomplete 0023 migration');
  const triggers = includeTriggers
    ? parseSqlFile(
        '../scripts/p5-enforcement-triggers.sql',
        /^CREATE (TRIGGER) IF NOT EXISTS (p5_\w+)\b/,
        'P5 trigger',
      )
    : null;

  const expectedObjects = [...mig0021.objects, ...unified.objects, ...(triggers ? triggers.objects : [])];
  const allStatements = [...mig0021.statements, ...unified.statements, ...(triggers ? triggers.statements : [])];
  const now = Date.now();

  const tx = await db.transaction('write');
  try {
    const before = (await tx.execute(snapshot)).rows[0];

    await tx.batch(allStatements);
    await tx.execute(
      'CREATE TABLE IF NOT EXISTS workhub_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)',
    );
    await tx.execute({
      sql: 'INSERT OR IGNORE INTO workhub_migrations(name, checksum, applied_at) VALUES(?,?,?)',
      args: ['0021_p2_p5_production.sql', mig0021.checksum, now],
    });
    await tx.execute({
      sql: 'INSERT OR IGNORE INTO workhub_migrations(name, checksum, applied_at) VALUES(?,?,?)',
      args: [unifiedName, unified.checksum, now],
    });
    const recorded = await tx.execute({
      sql: 'SELECT checksum FROM workhub_migrations WHERE name=?',
      args: [unifiedName],
    });
    if (recorded.rows[0]?.checksum !== unified.checksum) throw new Error('Applied migration changed: ' + unifiedName);
    if (triggers) {
      await tx.execute({
        sql: 'INSERT OR IGNORE INTO workhub_migrations(name, checksum, applied_at) VALUES(?,?,?)',
        args: ['p5-enforcement-triggers.sql', triggers.checksum, now],
      });
    }

    const schemaRows = (
      await tx.execute(
        "SELECT type, name FROM sqlite_master WHERE name GLOB 'wz_*' OR name GLOB 'p5_*' OR name GLOB 'idx_wz_*'",
      )
    ).rows;

    const missing = expectedObjects.filter(
      ([type, name]) =>
        !schemaRows.some((r) => String(r.type).toLowerCase() === type && String(r.name) === name),
    );
    if (missing.length) {
      throw new Error(
        `P2/P5 schema verification failed (missing: ${missing.map(([t, n]) => `${t}:${n}`).join(', ')})`,
      );
    }

    const after = (await tx.execute(snapshot)).rows[0];
    if (snapshotChanged(before, after)) {
      throw new Error('Historical totals changed during P2/P5 release gate.');
    }

    await tx.commit();
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.VERCEL_ENV === 'production') {
    const url = process.env.TURSO_DATABASE_URL;
    if (!url || (process.env.VERCEL && !/^(libsql|https):\/\//.test(url))) {
      throw new Error('A persistent production database is required');
    }
    const includeTriggers = process.env.P5_WORKFORCE_ENABLED === '1';
    const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
    try {
      await releaseP2P5(db, { includeTriggers });
      console.log('Unified migration 0023 verified (7 tables, 8 indexes, checksum and historical totals).');
      console.log(
        'P2/P5 schema objects and historical totals verified (0021_p2_p5_production.sql; p5_triggers=' +
          (includeTriggers ? 'installed' : 'deferred') +
          ').',
      );
    } finally {
      db.close();
    }
  } else {
    console.log('Skipping production P2/P5 release outside production.');
  }
}
