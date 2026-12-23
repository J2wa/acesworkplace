// Production-only additive release gate for P2/P5 schema (0021) and opt-in P5 triggers.
// Run after the Next build and scripts/release-workzone.mjs, before traffic moves.
import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const snapshot = `SELECT
  (SELECT count(*) FROM users) people,
  (SELECT count(password_hash) FROM users) passwords,
  (SELECT count(*) FROM project_assignments) memberships,
  (SELECT count(*) FROM contract_assignments) agreements,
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
  const resetName = '0025_password_reset.sql';
  const reset = parseSqlFile(
    '../drizzle/' + resetName,
    /^CREATE (TABLE|INDEX) IF NOT EXISTS (wz_password_reset|idx_wz_password_reset_expiry|idx_wz_password_reset_user)\b/,
    '0025 migration',
  );
  if (reset.objects.length !== 3) throw new Error('Incomplete 0025 migration');
  const detectionName = '0026_account_detection_index.sql';
  const detection = parseSqlFile(
    '../drizzle/' + detectionName,
    /^CREATE (INDEX) IF NOT EXISTS (idx_users_email_normalized|idx_wz_onboarding_email_normalized)\b/,
    '0026 migration',
  );
  if (detection.objects.length !== 2) throw new Error('Incomplete 0026 migration');
  const triggers = includeTriggers
    ? parseSqlFile(
        '../scripts/p5-enforcement-triggers.sql',
        /^CREATE (TRIGGER) IF NOT EXISTS (p5_\w+)\b/,
        'P5 trigger',
      )
    : null;

  const expectedObjects = [...mig0021.objects, ...unified.objects, ...reset.objects, ...detection.objects, ...(triggers ? triggers.objects : [])];
  const allStatements = [...mig0021.statements, ...unified.statements, ...reset.statements, ...detection.statements, ...(triggers ? triggers.statements : [])];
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
    await tx.execute({
      sql: 'INSERT OR IGNORE INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
      args: [resetName, reset.checksum, now],
    });
    const resetRecord = await tx.execute({sql:'SELECT checksum FROM workhub_migrations WHERE name=?',args:[resetName]});
    if (resetRecord.rows[0]?.checksum !== reset.checksum) throw new Error('Migration 0025 checksum changed');
    await tx.execute({
      sql: 'INSERT OR IGNORE INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
      args: [detectionName, detection.checksum, now],
    });
    const detectionRecord = await tx.execute({sql:'SELECT checksum FROM workhub_migrations WHERE name=?',args:[detectionName]});
    if (detectionRecord.rows[0]?.checksum !== detection.checksum) throw new Error('Migration 0026 checksum changed');
    const name = '0024_returning_employee.sql';
    const source = readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8');
    const checksum = createHash('sha256').update(source).digest('hex');
    const applied = (await tx.execute({sql:'SELECT checksum FROM workhub_migrations WHERE name=?',args:[name]})).rows[0];
    if (applied && applied.checksum !== checksum) throw new Error('Migration 0024 checksum changed');
    if (!applied) {
      const steps = source.split('--> statement-breakpoint').map(s=>s.trim());
      if (steps.length !== 2 || steps[0] !== 'DROP INDEX IF EXISTS wz_onboarding_active_applicant;' ||
          !/^CREATE UNIQUE INDEX IF NOT EXISTS wz_onboarding_active_applicant\s+ON wz_recruitment_onboardings\(applicant_id\)\s+WHERE status NOT IN \('active_assigned','expired','failed','withdrawn','cancelled'\);$/.test(steps[1]))
        throw new Error('Unexpected 0024 index migration');
      await tx.batch(steps);
      await tx.execute({sql:'INSERT INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',args:[name,checksum,now]});
    }
    const index = (await tx.execute("SELECT sql FROM sqlite_master WHERE type='index' AND name='wz_onboarding_active_applicant'")).rows[0];
    if (!String(index?.sql).includes("NOT IN ('active_assigned','expired','failed','withdrawn','cancelled')"))
      throw new Error('Pending onboarding uniqueness check failed');
    if (triggers) {
      await tx.execute({
        sql: 'INSERT OR IGNORE INTO workhub_migrations(name, checksum, applied_at) VALUES(?,?,?)',
        args: ['p5-enforcement-triggers.sql', triggers.checksum, now],
      });
    }

    const schemaRows = (
      await tx.execute(
        "SELECT type, name FROM sqlite_master WHERE name GLOB 'wz_*' OR name GLOB 'p5_*' OR name GLOB 'idx_wz_*' OR name = 'idx_users_email_normalized'",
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
      console.log('Account detection migration 0026 verified.');
      console.log('Password recovery migration 0025 verified.');
      console.log('Migration 0024 verified. Employee, password, membership, agreement and signature counts preserved.');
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
