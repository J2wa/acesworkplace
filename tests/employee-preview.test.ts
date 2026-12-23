import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const ORIGIN = 'http://localhost:3000';

async function setupPreviewEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'wz-preview-'));
  const dbUrl = `file:${join(dir, 'workhub.db')}`;
  execFileSync('node', ['scripts/migrate.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, TURSO_DATABASE_URL: dbUrl },
  });

  const saved = { ...process.env };
  process.env.TURSO_DATABASE_URL = dbUrl;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  process.env.WORKZONE_EMPLOYEE_PREVIEW_ENABLED = 'false';
  process.env.WORKZONE_PROJECT_MARKETPLACE_ENABLED = 'true';

  const { getClient } = await import('../lib/database');
  const { handle } = await import('../lib/api');
  const { hashPassword, sha, token } = await import('../lib/auth');
  const { ensureUnifiedSchema } = await import('../lib/unified-schema');
  await ensureUnifiedSchema();

  const client = getClient();
  const pw = await hashPassword('StrongPass!1234');
  const now = Date.now();

  await client.batch(
    [
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('owner-1','Owner','owner@example.test',?,'ADMIN',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO wz_owner(singleton,user_id) VALUES(1,'owner-1')`, args: [] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('admin-2','Ordinary Admin','admin@example.test',?,'ADMIN',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-1','Emp One','emp1@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-2','Emp Two','emp2@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO user_onboarding VALUES('emp-1',0),('emp-2',0)`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-1','Project One','P1','active',10,18000,'#2563eb','WORKING_HOUR','')`, args: [] },
      { sql: `INSERT INTO project_client_rates(project_id,rate_cents) VALUES('proj-1',88800)`, args: [] },
      { sql: `INSERT INTO project_assignments(project_id,user_id) VALUES('proj-1','emp-1')`, args: [] },
      { sql: `INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('acc-1','proj-1','acct-1',1,'Tab1')`, args: [] },
      { sql: `INSERT INTO account_assignments(account_id,user_id) VALUES('acc-1','emp-1')`, args: [] },
    ],
    'write',
  );

  async function cookieFor(userId: string) {
    const raw = token();
    await client.execute({
      sql: 'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
      args: [await sha(raw), userId, Date.now(), Date.now() + 3600_000],
    });
    return `aces_session=${raw}`;
  }

  async function call(path: string, method: string, cookie: string, body?: unknown) {
    const req = new Request(`${ORIGIN}/api/${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        cookie,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await handle(req);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  return {
    client,
    cookieFor,
    call,
    cleanup() {
      client.close();
      for (const k of Object.keys(process.env)) {
        if (!(k in saved)) delete process.env[k];
      }
      Object.assign(process.env, saved);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('Super Admin employee preview enforces flag-off, role restriction, read-only mutations, privacy, and audit trail', async () => {
  const ctx = await setupPreviewEnv();
  try {
    const ownerCookie = await ctx.cookieFor('owner-1');
    const adminCookie = await ctx.cookieFor('admin-2');
    const empCookie = await ctx.cookieFor('emp-1');

    // Flag off returns 404
    const offRes = await ctx.call('preview/employees', 'GET', ownerCookie);
    assert.equal(offRes.status, 404);

    // Enable preview flag
    process.env.WORKZONE_EMPLOYEE_PREVIEW_ENABLED = 'true';

    // Ordinary admin and employee denied
    assert.equal((await ctx.call('preview/employees', 'GET', adminCookie)).status, 403);
    assert.equal((await ctx.call('preview/enter', 'POST', adminCookie, { mode: 'generic' })).status, 403);
    assert.equal((await ctx.call('preview/enter', 'POST', empCookie, { mode: 'generic' })).status, 403);

    // Super admin enters generic synthetic preview
    const enterGeneric = await ctx.call('preview/enter', 'POST', ownerCookie, { mode: 'generic' });
    assert.equal(enterGeneric.status, 200);
    assert.equal(enterGeneric.data.active, true);

    const genericWs = await ctx.call('workspace', 'GET', ownerCookie);
    assert.equal(genericWs.status, 200);
    assert.equal(genericWs.data.employee_preview.active, true);
    assert.equal(genericWs.data.super_admin, false);
    assert.equal(genericWs.data.user.role, 'EMPLOYEE');
    // Does not leak real employee or client rates
    const genericJson = JSON.stringify(genericWs.data);
    assert.equal(genericJson.includes('emp1@example.test'), false);
    assert.equal(genericJson.includes('88800'), false);

    // Switch to specific employee preview (emp-1)
    const enterEmp = await ctx.call('preview/enter', 'POST', ownerCookie, {
      mode: 'employee',
      targetUserId: 'emp-1',
    });
    assert.equal(enterEmp.status, 200);
    const empWs = await ctx.call('workspace', 'GET', ownerCookie);
    assert.equal(empWs.status, 200);
    assert.equal(empWs.data.user.id, 'emp-1');
    assert.equal(empWs.data.user.role, 'EMPLOYEE');
    assert.equal(empWs.data.super_admin, false);
    // Hides client rates and unrelated emp-2
    const empJson = JSON.stringify(empWs.data);
    assert.equal(empJson.includes('88800'), false);
    assert.equal(empJson.includes('emp2@example.test'), false);

    // Rejects admin reads inside preview
    assert.equal((await ctx.call('admin/presence', 'GET', ownerCookie)).status, 403);
    assert.equal((await ctx.call('zone?view=Executive', 'GET', ownerCookie)).status, 403);
    assert.equal((await ctx.call('audit', 'GET', ownerCookie)).status, 403);

    // Rejects ALL mutation endpoints server-side with 403 preview_read_only
    const mutationAttempts = [
      ['tasks', { date: '2026-12-23', project_id: 'proj-1', account_id: 'acc-1', video_id: 'V1', status: 'PENDING', minutes: 10 }],
      ['timer', { action: 'start', project_id: 'proj-1' }],
      ['time', { project_id: 'proj-1', start_ms: Date.now() - 3600_000, end_ms: Date.now() }],
      ['timesheets', { week_start: '2026-12-21', action: 'submit' }],
      ['claims/claim', { pool_id: 'x' }],
      ['contracts/sign', { assignment_id: 'x' }],
      ['marketplace/apply', { projectId: 'proj-1' }],
      ['presence', {}],
      ['users', { name: 'Bad', email: 'bad@example.test', role: 'EMPLOYEE', active: 1 }],
      ['projects', { name: 'Bad', status: 'active', hourly_target: 1, rate_cents: 100, employee_ids: [] }],
      ['payroll/pay', {}],
      ['zone?action=settings', { version: 0, data: {} }],
    ] as const;

    for (const [path, body] of mutationAttempts) {
      const res = await ctx.call(path, 'POST', ownerCookie, body);
      assert.equal(res.status, 403, `Expected 403 for POST /api/${path}, got ${res.status}`);
      assert.equal(res.data.code, 'preview_read_only');
    }

    // Verify no task rows created
    const taskCount = await ctx.client.execute('SELECT count(*) AS n FROM task_entries');
    assert.equal(Number(taskCount.rows[0].n), 0);

    // Exit preview restores Super Admin session
    const exitRes = await ctx.call('preview/exit', 'POST', ownerCookie, {});
    assert.equal(exitRes.status, 200);
    assert.equal(exitRes.data.active, false);

    const restoredWs = await ctx.call('workspace', 'GET', ownerCookie);
    assert.equal(restoredWs.status, 200);
    assert.equal(restoredWs.data.user.id, 'owner-1');
    assert.equal(restoredWs.data.super_admin, true);
    assert.equal(restoredWs.data.employee_preview, undefined);

    // Verify audit log recorded both enter & exit
    const audits = await ctx.client.execute(
      `SELECT action FROM audit_log WHERE entity='employee_preview' ORDER BY created_at ASC`,
    );
    const actions = audits.rows.map((r) => String(r.action));
    assert.ok(actions.includes('preview_entered'));
    assert.ok(actions.includes('preview_exited'));
  } finally {
    ctx.cleanup();
  }
});
