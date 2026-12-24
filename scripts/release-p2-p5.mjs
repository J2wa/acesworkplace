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
  const directName = '0027_direct_employee_assignment.sql';
  const direct = parseSqlFile(
    '../drizzle/' + directName,
    /^CREATE (TABLE|INDEX) IF NOT EXISTS (wz_direct_assignment_history|idx_wz_direct_assign_\w+)\b/,
    '0027 migration',
  );
  if (direct.objects.length !== 4) throw new Error('Incomplete 0027 migration');
  const triggers = includeTriggers
    ? parseSqlFile(
        '../scripts/p5-enforcement-triggers.sql',
        /^CREATE (TRIGGER) IF NOT EXISTS (p5_\w+)\b/,
        'P5 trigger',
      )
    : null;
  const directTriggerName = 'p5-direct-assignment-trigger.sql';
  const directTrigger = includeTriggers
    ? (() => {
        const source = readFileSync(new URL('../scripts/' + directTriggerName, import.meta.url), 'utf8');
        const checksum = createHash('sha256').update(source).digest('hex');
        const statements = source
          .split('--> statement-breakpoint')
          .map(stripLeadingComments)
          .filter(Boolean);
        if (
          statements.length !== 2 ||
          statements[0] !== 'DROP TRIGGER IF EXISTS p5_membership;' ||
          !/^CREATE TRIGGER p5_membership BEFORE INSERT ON project_assignments\b/.test(statements[1])
        ) {
          throw new Error('Unexpected P5 direct assignment trigger script');
        }
        return { checksum, statements };
      })()
    : null;

  const expectedObjects = [...mig0021.objects, ...unified.objects, ...reset.objects, ...detection.objects, ...direct.objects, ...(triggers ? triggers.objects : [])];
  const allStatements = [...mig0021.statements, ...unified.statements, ...reset.statements, ...detection.statements, ...direct.statements, ...(triggers ? triggers.statements : [])];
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
    await tx.execute({
      sql: 'INSERT OR IGNORE INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
      args: [directName, direct.checksum, now],
    });
    const directRecord = await tx.execute({sql:'SELECT checksum FROM workhub_migrations WHERE name=?',args:[directName]});
    if (directRecord.rows[0]?.checksum !== direct.checksum) throw new Error('Migration 0027 checksum changed');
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
    if (triggers && directTrigger) {
      await tx.execute({
        sql: 'INSERT OR IGNORE INTO workhub_migrations(name, checksum, applied_at) VALUES(?,?,?)',
        args: ['p5-enforcement-triggers.sql', triggers.checksum, now],
      });
      const prevDirectTrigger = (
        await tx.execute({ sql: 'SELECT checksum FROM workhub_migrations WHERE name=?', args: [directTriggerName] })
      ).rows[0];
      if (prevDirectTrigger && prevDirectTrigger.checksum !== directTrigger.checksum) {
        throw new Error('Applied trigger script changed: ' + directTriggerName);
      }
      if (!prevDirectTrigger) {
        await tx.batch(directTrigger.statements);
        await tx.execute({
          sql: 'INSERT INTO workhub_migrations(name, checksum, applied_at) VALUES(?,?,?)',
          args: [directTriggerName, directTrigger.checksum, now],
        });
      }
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

  const offersName = '0028_direct_project_offers.sql';
  const offersSource = readFileSync(new URL('../drizzle/' + offersName, import.meta.url), 'utf8');
  const offersChecksum = createHash('sha256').update(offersSource).digest('hex');
  const offersApplied = (
    await db.execute({ sql: 'SELECT checksum FROM workhub_migrations WHERE name=?', args: [offersName] })
  ).rows[0];
  if (offersApplied && offersApplied.checksum !== offersChecksum) {
    throw new Error('Migration 0028 checksum changed');
  }
  const assignmentSql = String(
    (await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='p5_assignments'")).rows[0]?.sql ?? '',
  );
  const currentViewSql = String(
    (await db.execute("SELECT sql FROM sqlite_master WHERE type='view' AND name='p5_current'")).rows[0]?.sql ?? '',
  );
  const needsOffersMigration =
    !offersApplied || /wz_links/i.test(assignmentSql) || !/COALESCE/i.test(currentViewSql);
  if (needsOffersMigration) {
    const beforeOffers = (await db.execute(snapshot)).rows[0];
    const p5Snapshot = `SELECT
      (SELECT count(*) FROM p5_assignments) assignments,
      (SELECT count(*) FROM p5_offers) offers,
      (SELECT count(*) FROM p5_decisions) decisions`;
    const beforeP5 = (await db.execute(p5Snapshot)).rows[0];
    const statements = offersSource
      .split('--> statement-breakpoint')
      .map(stripLeadingComments)
      .filter(Boolean);
    const extraTriggers = (
      await db.execute(
        "SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name<>'p5_cleanup' AND sql IS NOT NULL AND (sql LIKE '%p5_assignments%' OR sql LIKE '%p5_current%' OR sql LIKE '%p5_eligible%' OR sql LIKE '%p5_members%' OR sql LIKE '%p5_ready%') ORDER BY name",
      )
    ).rows;
    const dropTriggers = extraTriggers.map((r) => `DROP TRIGGER IF EXISTS "${String(r.name).replace(/"/g, '""')}"`);
    const recreateTriggers = extraTriggers.map((r) => String(r.sql));
    await db.migrate([...dropTriggers, ...statements, ...recreateTriggers]);
    const fkIssues = await db.execute('PRAGMA foreign_key_check');
    if (fkIssues.rows.length) {
      throw new Error('Foreign key check failed after ' + offersName);
    }
    const afterAssignmentSql = String(
      (await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='p5_assignments'")).rows[0]?.sql ?? '',
    );
    const afterOffersSql = String(
      (await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='p5_offers'")).rows[0]?.sql ?? '',
    );
    const afterCurrentViewSql = String(
      (await db.execute("SELECT sql FROM sqlite_master WHERE type='view' AND name='p5_current'")).rows[0]?.sql ?? '',
    );
    if (
      /wz_links/i.test(afterAssignmentSql) ||
      !/REFERENCES\s+projects\s*\(\s*id\s*\)/i.test(afterAssignmentSql) ||
      !/REFERENCES\s+p5_assignments/i.test(afterOffersSql) ||
      /p5_assignments_v2/i.test(afterOffersSql) ||
      !/COALESCE/i.test(afterCurrentViewSql)
    ) {
      throw new Error('Direct project offers schema verification failed.');
    }
    const viewNames = new Set(
      (
        await db.execute(
          "SELECT name FROM sqlite_master WHERE type='view' AND name IN ('p5_current','p5_eligible','p5_members','p5_ready')",
        )
      ).rows.map((r) => String(r.name)),
    );
    for (const v of ['p5_current', 'p5_eligible', 'p5_members', 'p5_ready']) {
      if (!viewNames.has(v)) throw new Error('Missing view after migration 0028: ' + v);
    }
    await db.execute('SELECT count(*) c FROM p5_ready');
    const triggerNames = new Set(
      (await db.execute("SELECT name FROM sqlite_master WHERE type='trigger'")).rows.map((r) => String(r.name)),
    );
    if (!triggerNames.has('p5_cleanup')) throw new Error('Missing trigger after migration 0028: p5_cleanup');
    for (const r of extraTriggers) {
      const name = String(r.name);
      if (!triggerNames.has(name)) throw new Error('Missing trigger after migration 0028: ' + name);
    }
    const afterOffers = (await db.execute(snapshot)).rows[0];
    if (snapshotChanged(beforeOffers, afterOffers)) {
      throw new Error('Historical totals changed during migration 0028.');
    }
    const afterP5 = (await db.execute(p5Snapshot)).rows[0];
    if (snapshotChanged(beforeP5, afterP5)) {
      throw new Error('P5 row counts changed during migration 0028.');
    }
    await db.execute({
      sql: 'INSERT OR IGNORE INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
      args: [offersName, offersChecksum, now],
    });
  }

  const profilePayrollName = '0029_profile_payroll_enhancements.sql';
  const profilePayroll = parseSqlFile(
    '../drizzle/' + profilePayrollName,
    /^CREATE (TABLE|INDEX) IF NOT EXISTS (user_profiles|payout_profile_details|payment_invoice_metadata|payment_invoice_emails|idx_payment_invoice_emails_state)\b/,
    '0029 migration',
  );
  if (profilePayroll.objects.length !== 5) throw new Error('Incomplete 0029 migration');
  const ppTx = await db.transaction('write');
  try {
    const beforePp = (await ppTx.execute(snapshot)).rows[0];
    await ppTx.batch(profilePayroll.statements);
    await ppTx.execute({
      sql: 'INSERT OR IGNORE INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
      args: [profilePayrollName, profilePayroll.checksum, now],
    });
    const ppRecord = (
      await ppTx.execute({ sql: 'SELECT checksum FROM workhub_migrations WHERE name=?', args: [profilePayrollName] })
    ).rows[0];
    if (ppRecord?.checksum !== profilePayroll.checksum) {
      throw new Error('Migration 0029 checksum changed');
    }
    const ppRows = (
      await ppTx.execute(
        "SELECT type, name FROM sqlite_master WHERE name IN ('user_profiles','payout_profile_details','payment_invoice_metadata','payment_invoice_emails','idx_payment_invoice_emails_state')",
      )
    ).rows;
    const missingPp = profilePayroll.objects.filter(
      ([type, name]) => !ppRows.some((r) => String(r.type).toLowerCase() === type && String(r.name) === name),
    );
    if (missingPp.length) {
      throw new Error(`Migration 0029 verification failed (missing: ${missingPp.map(([t, n]) => `${t}:${n}`).join(', ')})`);
    }
    const afterPp = (await ppTx.execute(snapshot)).rows[0];
    if (snapshotChanged(beforePp, afterPp)) {
      throw new Error('Historical totals changed during migration 0029.');
    }
    await ppTx.commit();
  } catch (error) {
    if (!ppTx.closed) await ppTx.rollback();
    throw error;
  } finally {
    ppTx.close();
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
      console.log('Direct employee assignment migration 0027 verified.');
      console.log('Direct project offers migration 0028 verified.');
      console.log('Profile & payroll enhancements migration 0029 verified.');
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
