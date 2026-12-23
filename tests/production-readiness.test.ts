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

test('releaseP2P5 applies 0021 atomically, defers and installs P5 triggers idempotently, and preserves totals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wz-release-p2p5-'));
  const db = createClient({ url: `file:${join(dir, 'release.db')}` });
  try {
    const files = readdirSync('drizzle')
      .filter((f) => f.endsWith('.sql') && f !== '0021_p2_p5_production.sql')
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

    // Pass 1 & 2 without triggers
    await releaseP2P5(db, { includeTriggers: false });
    await releaseP2P5(db, { includeTriggers: false });

    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('wz_service_nonces','p5_offers','p5_exit') ORDER BY name",
    );
    assert.deepEqual(tables.rows.map((r) => String(r.name)), ['p5_exit', 'p5_offers', 'wz_service_nonces']);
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
      'p5-enforcement-triggers.sql',
    ]);
    const users = await db.execute('SELECT count(*) c FROM users');
    assert.equal(Number(users.rows[0].c), 1);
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
