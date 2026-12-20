import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

test('Workzone release gates and atomic upgrade of a populated legacy database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-test-'));
  const url = 'file:' + join(dir, 'db');
  const db = createClient({ url });
  const run = (extra = {}) =>
    execFileSync(process.execPath, ['scripts/release-workzone.mjs'], {
      env: { TURSO_DATABASE_URL: url, VERCEL_ENV: 'production', ...extra },
      stdio: 'pipe',
    });
  const count = async (table) => (await db.execute('SELECT count(*) n FROM ' + table)).rows[0].n;
  try {
    for (const file of readdirSync('drizzle')
      .filter((x) => x.endsWith('.sql') && x < '0020')
      .sort()) {
      const statements = readFileSync('drizzle/' + file, 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean);
      await db.batch(statements, 'write');
    }
    await db.execute(
      "INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('one','Test','owner@example.test','test','EMPLOYEE',1,1)",
    );
    run({ VERCEL_ENV: 'preview' });
    assert.throws(() => run(), /administrator could not be verified/);
    await db.execute("UPDATE users SET role='ADMIN' WHERE id='one'");
    assert.throws(() => run({ VERIFIED_OWNER_ID: 'other' }), /Owner ID mismatch/);
    await db.execute(
      "INSERT INTO sessions(token_hash,user_id,expires_at,last_seen) VALUES('old','one',42,12)",
    );
    await db.execute(
      "CREATE TRIGGER fail_test BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'rollback_test'); END",
    );
    assert.throws(() => run(), /rollback_test/);
    assert.equal(await count('sessions'), 1);
    assert.equal(
      (await db.execute("SELECT count(*) n FROM sqlite_master WHERE name GLOB 'wz_*'")).rows[0].n,
      0,
    );
    await db.execute('DROP TRIGGER fail_test');
    run();
    assert.equal(await count('sessions'), 0);
    await db.execute(
      "INSERT INTO sessions(token_hash,user_id,expires_at,last_seen) VALUES('new','one',42,12)",
    );
    run();
    assert.equal(await count('sessions'), 1);
    assert.equal(await count('audit_log'), 1);
    assert.equal((await db.execute('SELECT user_id FROM wz_owner')).rows[0].user_id, 'one');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
