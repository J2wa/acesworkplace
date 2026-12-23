import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const ORIGIN = 'http://localhost:3000';

async function setupWorkzone(flags: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'wz-market-'));
  const dbUrl = `file:${join(dir, 'workhub.db')}`;
  execFileSync('node', ['scripts/migrate.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, TURSO_DATABASE_URL: dbUrl },
  });

  const saved = { ...process.env };
  process.env.TURSO_DATABASE_URL = dbUrl;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  for (const [k, v] of Object.entries(flags)) process.env[k] = v;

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
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('admin-1','Admin','admin@example.test',?,'ADMIN',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-1','Emp One','emp1@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-2','Emp Two','emp2@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-audio','Audio Emp','audio@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-inactive','Inactive Emp','inactive@example.test',?,'EMPLOYEE',0,?)`, args: [pw, now] },
      { sql: `INSERT INTO user_onboarding VALUES('emp-1',0),('emp-2',0),('emp-audio',0),('emp-inactive',0)`, args: [] },
      { sql: `INSERT INTO wz_staff(user_id,department,skills) VALUES('emp-1','Text','rubrics'),('emp-2','Text','annotation'),('emp-audio','Audio','whisper,qa')`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-open','Internal QA Project','Desc','active',10,20000,'#2563eb','WORKING_HOUR','')`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-closed','Closed Legacy Project','Legacy','active',10,15000,'#647c45','WORKING_HOUR','')`, args: [] },
      { sql: `INSERT INTO project_client_rates(project_id,rate_cents) VALUES('proj-open',99900)`, args: [] },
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
    dir,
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

test('marketplace enforces flag-off, visibility, privacy, duplicate prevention, and atomic final-slot capacity', async () => {
  const ctx = await setupWorkzone({ WORKZONE_PROJECT_MARKETPLACE_ENABLED: 'false' });
  try {
    const empCookie = await ctx.cookieFor('emp-1');
    const adminCookie = await ctx.cookieFor('admin-1');
    const offRes = await ctx.call('marketplace/projects', 'GET', empCookie);
    assert.equal(offRes.status, 404);

    // Enable marketplace flag
    process.env.WORKZONE_PROJECT_MARKETPLACE_ENABLED = 'true';

    // Existing project is closed by default
    const closedApply = await ctx.call('marketplace/apply', 'POST', empCookie, {
      projectId: 'proj-closed',
    });
    assert.equal(closedApply.status, 403);

    // Admin configures proj-open with 1 slot, open to all active
    const openRes = await ctx.call('marketplace/admin/openings', 'POST', adminCookie, {
      projectId: 'proj-open',
      isOpen: true,
      roleTitle: 'QA Reviewer',
      projectRole: 'QA',
      publicDescription: 'Review outputs',
      requirements: 'Careful eye',
      expectedWorkload: '15 hrs/week',
      totalSlots: 1,
      visibility: 'all',
      talentGroups: [],
      questions: [{ id: 'q1', label: 'Years of QA?', required: true }],
    });
    assert.equal(openRes.status, 200);
    assert.equal(openRes.data.newlyOpened, true);

    // Notification sent to active employees
    const alerts = await ctx.client.execute(
      `SELECT recipient FROM wz_alerts WHERE scope='proj-open' AND kind='Marketplace'`,
    );
    assert.ok(alerts.rows.length >= 3);

    // Participant listing hides client_rate_cents
    const listRes = await ctx.call('marketplace/projects', 'GET', empCookie);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.projects.length, 1);
    assert.equal(JSON.stringify(listRes.data).includes('99900'), false);
    assert.equal(JSON.stringify(listRes.data).includes('client_rate'), false);

    // Missing required question rejected
    const missingQ = await ctx.call('marketplace/apply', 'POST', empCookie, {
      projectId: 'proj-open',
      availabilityNote: '20 hrs',
    });
    assert.equal(missingQ.status, 400);

    // Participant 1 applies
    const apply1 = await ctx.call('marketplace/apply', 'POST', empCookie, {
      projectId: 'proj-open',
      availabilityNote: '20 hrs/wk',
      experienceNote: 'QA background',
      answers: { q1: '3' },
    });
    assert.equal(apply1.status, 200);

    // Duplicate apply rejected
    const dupApply = await ctx.call('marketplace/apply', 'POST', empCookie, {
      projectId: 'proj-open',
      answers: { q1: '3' },
    });
    assert.equal(dupApply.status, 409);

    // Participant 2 applies
    const emp2Cookie = await ctx.cookieFor('emp-2');
    const apply2 = await ctx.call('marketplace/apply', 'POST', emp2Cookie, {
      projectId: 'proj-open',
      answers: { q1: '4' },
    });
    assert.equal(apply2.status, 200);

    // Participant 1 sees only own application
    const myApps = await ctx.call('marketplace/applications', 'GET', empCookie);
    assert.equal(myApps.data.applications.length, 1);

    // Fetch application IDs as admin
    const appList = await ctx.call('marketplace/admin/applicants?project_id=proj-open', 'GET', adminCookie);
    assert.equal(appList.data.applicants.length, 2);
    const [a1, a2] = appList.data.applicants;

    // Concurrent approvals for final slot (totalSlots = 1): exactly ONE succeeds!
    const [r1, r2] = await Promise.all([
      ctx.call('marketplace/admin/review', 'POST', adminCookie, {
        projectId: 'proj-open',
        applicationIds: [a1.id],
        decision: 'accepted',
      }),
      ctx.call('marketplace/admin/review', 'POST', adminCookie, {
        projectId: 'proj-open',
        applicationIds: [a2.id],
        decision: 'accepted',
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const acceptedRows = await ctx.client.execute(
      `SELECT count(*) AS n FROM wz_project_applications WHERE project_id='proj-open' AND status='accepted'`,
    );
    assert.equal(Number(acceptedRows.rows[0].n), 1);

    const assignments = await ctx.client.execute(
      `SELECT count(*) AS n FROM project_assignments WHERE project_id='proj-open'`,
    );
    assert.equal(Number(assignments.rows[0].n), 1);

    // Closing recruitment preserves existing valid assignment
    const closeRes = await ctx.call('marketplace/admin/openings', 'POST', adminCookie, {
      projectId: 'proj-open',
      isOpen: false,
      totalSlots: 1,
      visibility: 'all',
      talentGroups: [],
      questions: [],
    });
    assert.equal(closeRes.status, 200);
    const assignmentsAfter = await ctx.client.execute(
      `SELECT count(*) AS n FROM project_assignments WHERE project_id='proj-open'`,
    );
    assert.equal(Number(assignmentsAfter.rows[0].n), 1);

    // Talent-group visibility restriction
    await ctx.call('marketplace/admin/openings', 'POST', adminCookie, {
      projectId: 'proj-closed',
      isOpen: true,
      roleTitle: 'Audio Specialist',
      projectRole: 'Contributor',
      totalSlots: 2,
      visibility: 'groups',
      talentGroups: ['Audio'],
      questions: [],
    });
    const audioCookie = await ctx.cookieFor('emp-audio');
    const audioList = await ctx.call('marketplace/projects', 'GET', audioCookie);
    assert.ok(audioList.data.projects.some((p: { projectId: string }) => p.projectId === 'proj-closed'));
    const textBlocked = await ctx.call('marketplace/apply', 'POST', empCookie, {
      projectId: 'proj-closed',
    });
    assert.equal(textBlocked.status, 403);
  } finally {
    ctx.cleanup();
  }
});
