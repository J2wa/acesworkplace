import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { parsePeerOrigin, resolveLeadsWorkzoneActorId } from '../lib/service-origins';
import { localFoundation, localFoundationStore } from '../lib/wz-handoff';
import { pilot } from '../lib/p5-local';
import { releaseP2P5 } from '../scripts/release-p2-p5.mjs';

test('Workzone migration 0021 applies idempotently on top of 0000..0020 and supports wz_service_nonces', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wz-prod-mig-'));
  const db = createClient({ url: `file:${join(dir, 'test.db')}` });
  try {
    const files = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const source = await readFile(join('drizzle', file), 'utf8');
      const statements = source
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const s of statements) await db.execute(s);
    }
    // Re-apply 0021 idempotently, then apply opt-in P5 enforcement triggers twice, then p5-workforce.sql
    const mig0021 = await readFile('drizzle/0021_p2_p5_production.sql', 'utf8');
    for (const s of mig0021.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) {
      await db.execute(s);
    }
    const triggerSql = await readFile('scripts/p5-enforcement-triggers.sql', 'utf8');
    const triggerStatements = triggerSql.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
    for (let pass = 0; pass < 2; pass++) {
      for (const s of triggerStatements) await db.execute(s);
    }
    const expectedTriggers = [
      'p5_account',
      'p5_assign_job',
      'p5_membership',
      'p5_new_job',
      'p5_no_edit',
      'p5_no_move',
      'p5_project_role',
      'p5_task',
    ];
    const foundTriggers = await db.execute(
      `SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (${expectedTriggers.map(() => '?').join(',')}) ORDER BY name`,
      expectedTriggers,
    );
    assert.deepEqual(
      foundTriggers.rows.map((r) => String(r.name)),
      expectedTriggers,
    );
    const fixtureSql = await readFile('tests/fixtures/p5-workforce.sql', 'utf8');
    await db.executeMultiple(fixtureSql);
    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('wz_links','wz_service_nonces','p5_offers','p5_exit')",
    );
    assert.equal(tables.rows.length, 4);
    const first = await db.execute({
      sql: 'INSERT OR IGNORE INTO wz_service_nonces(scope,id,expires_at) VALUES(?,?,?)',
      args: ['handoff', 'n1', Date.now() + 10_000],
    });
    const dup = await db.execute({
      sql: 'INSERT OR IGNORE INTO wz_service_nonces(scope,id,expires_at) VALUES(?,?,?)',
      args: ['handoff', 'n1', Date.now() + 10_000],
    });
    assert.equal(Number(first.rowsAffected), 1);
    assert.equal(Number(dup.rowsAffected), 0);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Workzone origin validator and production switches default off and block HTTP on Vercel', () => {
  const saved = { ...process.env };
  try {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.WZ_FOUNDATION_ENABLED;
    delete process.env.P5_WORKFORCE_ENABLED;
    delete process.env.WZ_FOUNDATION_LOCAL;
    delete process.env.P5_LOCAL;
    assert.equal(parsePeerOrigin('http://127.0.0.1:3810'), 'http://127.0.0.1:3810');
    assert.equal(parsePeerOrigin('https://leads.acesintelligence.xyz'), 'https://leads.acesintelligence.xyz');

    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    process.env.TURSO_DATABASE_URL = 'libsql://example.turso.io';
    assert.equal(parsePeerOrigin('http://127.0.0.1:3810'), null);
    assert.equal(parsePeerOrigin('https://leads.acesintelligence.xyz'), 'https://leads.acesintelligence.xyz');
    assert.equal(localFoundationStore(), false);
    assert.equal(localFoundation(), false);
    assert.equal(pilot(), false);

    process.env.WZ_FOUNDATION_ENABLED = '1';
    assert.equal(localFoundation(), true);
    assert.equal(pilot(), false);
    process.env.P5_WORKFORCE_ENABLED = '1';
    assert.equal(pilot(), true);

    process.env.VERCEL_ENV = 'preview';
    assert.equal(localFoundation(), false);
    assert.equal(pilot(), false);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('releaseP2P5 applies 0021 atomically, upgrades to 0028 preserving existing rows, defers and installs P5 triggers idempotently', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wz-release-p2p5-'));
  const db = createClient({ url: `file:${join(dir, 'release.db')}` });
  try {
    const files = readdirSync('drizzle')
      .filter((f) => f.endsWith('.sql') && f !== '0021_p2_p5_production.sql' && f !== '0028_direct_project_offers.sql')
      .sort();
    for (const file of files) {
      const source = await readFile(join('drizzle', file), 'utf8');
      for (const s of source.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) {
        await db.execute(s);
      }
    }
    await db.execute({
      sql: "INSERT INTO users(id,name,email,role,active,created_at) VALUES(?,?,?,?,?,?)",
      args: ['00000000-0000-4000-8000-000000000999', 'Snapshot User', 'snap@example.test', 'ADMIN', 1, Date.now()],
    });
    await db.execute({
      sql: "INSERT INTO users(id,name,email,role,active,password_hash,created_at) VALUES(?,?,?,?,?,?,?)",
      args: ['00000000-0000-4000-8000-000000000888', 'Direct Emp', 'emp@example.test', 'EMPLOYEE', 1, 'hash', Date.now()],
    });
    await db.execute({
      sql: "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES(?,?, '', 'active', 10, 100, '#000000', 'WORKING_HOUR', '')",
      args: ['proj-linked', 'Linked'],
    });
    await db.execute({
      sql: "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES(?,?, '', 'active', 10, 100, '#000000', 'WORKING_HOUR', '')",
      args: ['proj-direct', 'Direct'],
    });
    // Simulate an existing 0021 database with populated p5_assignments/p5_offers/p5_decisions BEFORE 0028 runs
    const mig0021 = await readFile('drizzle/0021_p2_p5_production.sql', 'utf8');
    for (const s of mig0021.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) {
      await db.execute(s);
    }
    await db.execute(
      "INSERT INTO wz_links(handoff,opportunity,project_id,creator,digest,terms,created) VALUES('h-mig','o-mig','proj-linked','00000000-0000-4000-8000-000000000999','d-mig','{}',1)",
    );
    await db.execute("INSERT INTO p5_assignments VALUES('a-existing','cand-existing','proj-linked','Contributor','o-existing',NULL,NULL)");
    await db.execute("INSERT INTO p5_offers VALUES('o-existing','a-existing',1,1,'{}','dig-existing','00000000-0000-4000-8000-000000000999',1,9999999999999,'2020-01-01','2099-01-01',10,'test-1')");
    await db.execute("INSERT INTO p5_decisions VALUES('o-existing','r-existing','cand-existing',2,'sign',NULL,'dig-existing','proj-linked','a-existing',1)");

    // Pass 1 & 2 without triggers (applies 0028 and preserves populated rows)
    await releaseP2P5(db, { includeTriggers: false });
    await releaseP2P5(db, { includeTriggers: false });

    const fkCheck = await db.execute('PRAGMA foreign_key_check');
    assert.deepEqual(fkCheck.rows, []);
    const preserved = await db.execute("SELECT id, project FROM p5_assignments WHERE id='a-existing'");
    assert.equal(preserved.rows.length, 1);
    assert.equal(String(preserved.rows[0].project), 'proj-linked');
    const preservedOffer = await db.execute("SELECT id FROM p5_offers WHERE id='o-existing'");
    assert.equal(preservedOffer.rows.length, 1);
    const preservedDecision = await db.execute("SELECT offer FROM p5_decisions WHERE offer='o-existing'");
    assert.equal(preservedDecision.rows.length, 1);
    // Direct non-wz_links p5_assignments insert now succeeds!
    await db.execute(
      "INSERT INTO p5_assignments VALUES('a-direct','00000000-0000-4000-8000-000000000888','proj-direct','Contributor',NULL,NULL,NULL)",
    );

    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('wz_service_nonces','p5_offers','p5_exit','wz_direct_assignment_history') ORDER BY name",
    );
    assert.deepEqual(tables.rows.map((r) => String(r.name)), ['p5_exit', 'p5_offers', 'wz_direct_assignment_history', 'wz_service_nonces']);
    const noTrigger = await db.execute("SELECT name FROM sqlite_master WHERE type='trigger' AND name='p5_membership'");
    assert.equal(noTrigger.rows.length, 0);

    // Pass 3 & 4 with triggers
    await releaseP2P5(db, { includeTriggers: true });
    await releaseP2P5(db, { includeTriggers: true });

    const expectedTriggers = [
      'p5_account',
      'p5_assign_job',
      'p5_membership',
      'p5_new_job',
      'p5_no_edit',
      'p5_no_move',
      'p5_project_role',
      'p5_task',
    ];
    const triggers = await db.execute(
      `SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (${expectedTriggers.map(() => '?').join(',')}) ORDER BY name`,
      expectedTriggers,
    );
    assert.deepEqual(triggers.rows.map((r) => String(r.name)), expectedTriggers);

    const migs = await db.execute('SELECT name FROM workhub_migrations ORDER BY name');
    assert.deepEqual(migs.rows.map((r) => String(r.name)), [
      '0021_p2_p5_production.sql',
      '0023_unified_recruitment_marketplace_preview.sql',
      '0024_returning_employee.sql',
      '0025_password_reset.sql',
      '0026_account_detection_index.sql',
      '0027_direct_employee_assignment.sql',
      '0028_direct_project_offers.sql',
      '0029_profile_payroll_enhancements.sql',
      'p5-direct-assignment-trigger.sql',
      'p5-enforcement-triggers.sql',
    ]);
    const users = await db.execute('SELECT count(*) c FROM users');
    assert.equal(Number(users.rows[0].c), 2);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolveLeadsWorkzoneActorId maps valid UUID entries and falls back safely', () => {
  const saved = process.env.WZ_LEADS_STAFF_BINDINGS_JSON;
  const leadsId = '11111111-1111-4111-8111-111111111111';
  const wzId = '22222222-2222-4222-8222-222222222222';
  try {
    delete process.env.WZ_LEADS_STAFF_BINDINGS_JSON;
    assert.equal(resolveLeadsWorkzoneActorId(leadsId), leadsId);

    process.env.WZ_LEADS_STAFF_BINDINGS_JSON = JSON.stringify({ [leadsId]: wzId });
    assert.equal(resolveLeadsWorkzoneActorId(leadsId), wzId);
    assert.equal(resolveLeadsWorkzoneActorId('33333333-3333-4333-8333-333333333333'), '33333333-3333-4333-8333-333333333333');

    process.env.WZ_LEADS_STAFF_BINDINGS_JSON = JSON.stringify({ [leadsId]: 'not-a-uuid' });
    assert.equal(resolveLeadsWorkzoneActorId(leadsId), leadsId);

    process.env.WZ_LEADS_STAFF_BINDINGS_JSON = '{bad-json';
    assert.equal(resolveLeadsWorkzoneActorId(leadsId), leadsId);
  } finally {
    if (saved === undefined) delete process.env.WZ_LEADS_STAFF_BINDINGS_JSON;
    else process.env.WZ_LEADS_STAFF_BINDINGS_JSON = saved;
  }
});

test('releaseP2P5 upgrades existing 0027 database with all P5 triggers through 0028 via db.migrate()', async () => {
  const { createHash } = await import('node:crypto');
  const dir = await mkdtemp(join(tmpdir(), 'wz-release-0028-triggers-'));
  const db = createClient({ url: `file:${join(dir, 'prod-sim.db')}` });
  try {
    const files = readdirSync('drizzle')
      .filter((f) => f.endsWith('.sql') && f !== '0028_direct_project_offers.sql')
      .sort();
    for (const file of files) {
      const source = await readFile(join('drizzle', file), 'utf8');
      for (const s of source.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) {
        await db.execute(s);
      }
    }
    for (const tf of ['scripts/p5-enforcement-triggers.sql', 'scripts/p5-direct-assignment-trigger.sql']) {
      const source = await readFile(tf, 'utf8');
      for (const s of source.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) {
        await db.execute(s);
      }
    }
    await db.execute(
      'CREATE TABLE IF NOT EXISTS workhub_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)',
    );
    const seedMigrations = [
      ['0021_p2_p5_production.sql', 'drizzle/0021_p2_p5_production.sql'],
      ['0023_unified_recruitment_marketplace_preview.sql', 'drizzle/0023_unified_recruitment_marketplace_preview.sql'],
      ['0024_returning_employee.sql', 'drizzle/0024_returning_employee.sql'],
      ['0025_password_reset.sql', 'drizzle/0025_password_reset.sql'],
      ['0026_account_detection_index.sql', 'drizzle/0026_account_detection_index.sql'],
      ['0027_direct_employee_assignment.sql', 'drizzle/0027_direct_employee_assignment.sql'],
      ['p5-enforcement-triggers.sql', 'scripts/p5-enforcement-triggers.sql'],
      ['p5-direct-assignment-trigger.sql', 'scripts/p5-direct-assignment-trigger.sql'],
    ] as const;
    for (const [name, relPath] of seedMigrations) {
      const src = await readFile(relPath, 'utf8');
      const checksum = createHash('sha256').update(src).digest('hex');
      await db.execute({
        sql: 'INSERT INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
        args: [name, checksum, 1],
      });
    }

    await db.execute({
      sql: "INSERT INTO users(id,name,email,role,active,password_hash,created_at) VALUES(?,?,?,?,?,?,?)",
      args: ['u-admin', 'Admin', 'admin@example.test', 'ADMIN', 1, 'hash', 1],
    });
    await db.execute({
      sql: "INSERT INTO users(id,name,email,role,active,password_hash,created_at) VALUES(?,?,?,?,?,?,?)",
      args: ['u-emp', 'Emp', 'emp@example.test', 'EMPLOYEE', 1, 'hash', 1],
    });
    await db.execute(
      "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-linked','Linked','','active',10,100,'#000000','WORKING_HOUR','')",
    );
    await db.execute(
      "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-direct','Direct','','active',10,100,'#000000','WORKING_HOUR','')",
    );
    await db.execute(
      "INSERT INTO wz_links(handoff,opportunity,project_id,creator,digest,terms,created) VALUES('h-1','o-1','proj-linked','u-admin','d-1','{}',1)",
    );
    await db.execute(
      "INSERT INTO p5_assignments VALUES('a-existing','cand-1','proj-linked','Contributor','o-existing',NULL,NULL)",
    );
    await db.execute(
      "INSERT INTO p5_offers VALUES('o-existing','a-existing',1,1,'{}','dig-1','u-admin',1,9999999999999,'2020-01-01','2099-01-01',10,'test-1')",
    );
    await db.execute(
      "INSERT INTO p5_decisions VALUES('o-existing','r-1','cand-1',2,'sign',NULL,'dig-1','proj-linked','a-existing',1)",
    );

    await releaseP2P5(db, { includeTriggers: true });
    await releaseP2P5(db, { includeTriggers: true });

    assert.deepEqual((await db.execute('PRAGMA foreign_key_check')).rows, []);
    const assignDdl = String(
      (await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='p5_assignments'")).rows[0]?.sql ?? '',
    );
    const offersDdl = String(
      (await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='p5_offers'")).rows[0]?.sql ?? '',
    );
    assert.ok(!/wz_links/i.test(assignDdl));
    assert.ok(/REFERENCES\s+projects\s*\(\s*id\s*\)/i.test(assignDdl));
    assert.ok(/REFERENCES\s+p5_assignments/i.test(offersDdl));
    assert.ok(!/p5_assignments_v2/i.test(offersDdl));

    const views = (
      await db.execute(
        "SELECT name FROM sqlite_master WHERE type='view' AND name IN ('p5_current','p5_eligible','p5_members','p5_ready') ORDER BY name",
      )
    ).rows.map((r) => String(r.name));
    assert.deepEqual(views, ['p5_current', 'p5_eligible', 'p5_members', 'p5_ready']);
    assert.equal(Number((await db.execute('SELECT count(*) c FROM p5_ready')).rows[0]?.c), 0);

    const triggers = (
      await db.execute("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'p5_%' ORDER BY name")
    ).rows.map((r) => String(r.name));
    assert.deepEqual(triggers, [
      'p5_account',
      'p5_assign_job',
      'p5_cancel_notifications',
      'p5_cleanup',
      'p5_keep_offer',
      'p5_keep_record',
      'p5_keep_signature',
      'p5_keep_terms',
      'p5_membership',
      'p5_new_job',
      'p5_no_edit',
      'p5_no_move',
      'p5_no_reopen',
      'p5_project_role',
      'p5_task',
    ]);
    const membershipSql = String(
      (await db.execute("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='p5_membership'")).rows[0]?.sql ?? '',
    );
    assert.ok(membershipSql.includes('wz_staffing'));

    assert.equal(Number((await db.execute("SELECT count(*) c FROM p5_assignments WHERE id='a-existing'")).rows[0]?.c), 1);
    assert.equal(Number((await db.execute("SELECT count(*) c FROM p5_offers WHERE id='o-existing'")).rows[0]?.c), 1);
    assert.equal(Number((await db.execute("SELECT count(*) c FROM p5_decisions WHERE offer='o-existing'")).rows[0]?.c), 1);

    await db.execute(
      "INSERT INTO p5_assignments VALUES('a-direct','u-emp','proj-direct','Contributor',NULL,NULL,NULL)",
    );
    await db.execute('PRAGMA foreign_keys = ON');
    await assert.rejects(
      db.execute("INSERT INTO p5_assignments VALUES('a-bad','u-emp','nonexistent','Contributor',NULL,NULL,NULL)"),
      /FOREIGN KEY constraint failed/i,
    );
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

