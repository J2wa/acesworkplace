import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { parsePeerOrigin } from '../lib/service-origins';
import { localFoundation, localFoundationStore } from '../lib/wz-handoff';
import { pilot } from '../lib/p5-local';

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
