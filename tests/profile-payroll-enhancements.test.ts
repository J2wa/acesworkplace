import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const ORIGIN = 'http://localhost:3000';

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
  'base64',
);
const VALID_PNG_2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);
const VALID_WEBP = Buffer.from('52494646100000005745425056503820', 'hex');

test('Project team, employee profile, completion, payroll pay, PDF invoice, and email delivery', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wz-enhancements-'));
  const dbUrl = `file:${join(dir, 'enhancements.p2.db')}`;
  const savedEnv = { ...process.env };

  execFileSync('node', ['scripts/migrate.mjs'], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH, NODE_ENV: 'test', TURSO_DATABASE_URL: dbUrl },
  });

  // Loopback mock Resend server
  let resendStatus = 500;
  let resendCounter = 0;
  const resendRequests: Array<{
    headers: Record<string, string | string[] | undefined>;
    body: {
      from: string;
      to: string[];
      reply_to?: string;
      subject: string;
      html: string;
      text: string;
      attachments: Array<{ filename: string; content: string; content_type: string }>;
    };
  }> = [];
  const mailServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (req.url === '/emails' && req.method === 'POST') {
        resendCounter += 1;
        resendRequests.push({
          headers: req.headers,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
        res.writeHead(resendStatus, { 'Content-Type': 'application/json' });
        if (resendStatus >= 200 && resendStatus < 300) {
          res.end(JSON.stringify({ id: `re_test_${resendCounter}` }));
        } else {
          res.end(JSON.stringify({ message: 'Simulated failure' }));
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => mailServer.listen(0, '127.0.0.1', () => resolve()));
  const mailPort = (mailServer.address() as AddressInfo).port;

  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, {
    TURSO_DATABASE_URL: dbUrl,
    NODE_ENV: 'test',
    P5_LOCAL: '1',
    WZ_FOUNDATION_LOCAL: '1',
    WORKZONE_EMPLOYEE_PREVIEW_ENABLED: 'true',
    WORKZONE_PAYROLL_MAIL_MODE: 'live',
    RESEND_API_BASE_URL: `http://127.0.0.1:${mailPort}`,
    RESEND_API_KEY: 're_synthetic_test_key',
    PAYROLL_EMAIL_FROM: 'ACES Payroll <payroll@synthetic.test>',
  });

  const { getClient } = await import('../lib/database');
  const { handle } = await import('../lib/api');
  const { hashPassword, sha, token } = await import('../lib/auth');
  const { ensureContracts } = await import('../lib/contracts');
  const { ensureUnifiedSchema, resetUnifiedSchemaCacheForTest } = await import('../lib/unified-schema');
  const { ensureDirectAssignmentSchema, resetDirectAssignmentSchemaCacheForTest } = await import(
    '../lib/direct-assignment'
  );
  const { ensureProfilePayrollSchema, resetProfilePayrollSchemaCacheForTest } = await import(
    '../lib/profile'
  );
  const { ensurePayrollSchema } = await import('../lib/payroll');
  const { ensureLogSchema } = await import('../lib/log-schema');
  const { ensureProfitSchema } = await import('../lib/profit-schema.mjs');
  const { ensureEmployeeApproval } = await import('../lib/employee-approval');
  const { ensureDeletionSchema } = await import('../lib/admin-deletion');
  const { ensureWorkAccountDeletion } = await import('../lib/work-account-deletion');
  const { ensureProjectLinks } = await import('../lib/project-links');
  const { ensureTimerSchema } = await import('../lib/timer-schema.mjs');
  const { midnight, weekStart } = await import('../lib/core.mjs');

  const client = getClient();
  t.after(async () => {
    mailServer.close();
    resetProfilePayrollSchemaCacheForTest();
    resetDirectAssignmentSchemaCacheForTest();
    resetUnifiedSchemaCacheForTest();
    client.close();
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
    rmSync(dir, { recursive: true, force: true });
  });

  await Promise.all([
    ensurePayrollSchema(),
    ensureLogSchema(),
    ensureTimerSchema(client),
    ensureEmployeeApproval(),
    ensureDeletionSchema(),
    ensureWorkAccountDeletion(),
    ensureProjectLinks(),
    ensureProfitSchema(client),
    ensureContracts(),
    ensureUnifiedSchema(),
    ensureDirectAssignmentSchema(),
    ensureProfilePayrollSchema(),
  ]);

  const pwHash = await hashPassword('StrongPass!2026');
  const now = Date.now();
  const tplSha = 'a'.repeat(64);
  const pdfPlaceholder = Buffer.from('%PDF-1.4\n%synthetic\n');

  await client.batch(
    [
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('owner-1','Super Admin','owner@example.test',?,'ADMIN',1,?)`, args: [pwHash, now] },
      { sql: `INSERT INTO wz_owner(singleton,user_id) VALUES(1,'owner-1')`, args: [] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-1','Alice Complete','alice@synthetic.test',?,'EMPLOYEE',1,?)`, args: [pwHash, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-2','Ben Incomplete','ben@synthetic.test',?,'EMPLOYEE',1,?)`, args: [pwHash, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-3','Cara Unsigned','cara@synthetic.test',?,'EMPLOYEE',1,?)`, args: [pwHash, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-4','Dan Onboarding','dan@synthetic.test',?,'EMPLOYEE',1,?)`, args: [pwHash, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-5','Eve Inactive','eve@synthetic.test',?,'EMPLOYEE',0,?)`, args: [pwHash, now] },
      { sql: `INSERT INTO user_onboarding(user_id,require_password_change) VALUES('emp-1',0),('emp-2',0),('emp-3',0),('emp-4',1),('emp-5',0)`, args: [] },
      { sql: `INSERT INTO wz_staff(user_id,code,department,position,employment,start,availability,photo) VALUES('emp-1','EMP-001','Operations','Annotator','Contractor','2026-01-15','Available','https://legacy.example/old.png')`, args: [] },
      { sql: `INSERT INTO wz_staff(user_id,code,department,position,employment,start,availability) VALUES('emp-2','EMP-002','Operations','Reviewer','Contractor','2026-02-01','Available')`, args: [] },
      { sql: `INSERT INTO wz_staff(user_id,code,department,position,employment,start,availability) VALUES('emp-3','EMP-003','Operations','Annotator','Contractor','2026-02-10','Available')`, args: [] },
      { sql: `INSERT INTO contract_templates(id,title,pdf_base64,sha256,created_by,created_at) VALUES('tpl-1','NDA 2026',?,?, 'owner-1', ?)`, args: [pdfPlaceholder.toString('base64'), tplSha, now] },
      { sql: `INSERT INTO contract_assignments(id,template_id,user_id,assigned_at) VALUES('ca-1','tpl-1','emp-1',?),('ca-2','tpl-1','emp-2',?),('ca-3','tpl-1','emp-3',?),('ca-4','tpl-1','emp-4',?)`, args: [now, now, now, now] },
      { sql: `INSERT INTO contract_signatures(assignment_id,signer_name,signer_email,address,method,consent,signed_at,document_sha256,pdf_base64) VALUES('ca-1','Alice Complete','alice@synthetic.test','Manila','typed','Agreed',?,?,?),('ca-2','Ben Incomplete','ben@synthetic.test','Cebu','typed','Agreed',?,?,?)`, args: [now, tplSha, pdfPlaceholder.toString('base64'), now, tplSha, pdfPlaceholder.toString('base64')] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-direct','Direct Task Alpha','Original desc','active',20,25000,'#2563eb','TASK','')`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-hour','Direct Hourly Beta','Hourly work','active',40,12000,'#16a34a','WORKING_HOUR','')`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-video','Direct Video Gamma','Video QA','active',20,30000,'#7c3aed','VIDEO_HOUR','')`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-leads','Leads Linked Delta','From ACES Leads','active',20,20000,'#ea580c','TASK','')`, args: [] },
      { sql: `INSERT INTO project_client_rates(project_id,rate_cents) VALUES('proj-direct',40000),('proj-hour',20000),('proj-video',45000),('proj-leads',35000)`, args: [] },
      { sql: `INSERT INTO wz_links(handoff,opportunity,project_id,creator,digest,terms,created) VALUES('h-1','opp-1','proj-leads','owner-1','dig-1','{}',?)`, args: [now] },
      { sql: `INSERT INTO wz_staffing(project_id,version,needs) VALUES('proj-direct',1,?)`, args: [JSON.stringify([{ role: 'QA', qualificationTest: 'qa-cert-v1' }])] },
      { sql: `INSERT INTO p5_tests(person,project,test,examiner,passed) VALUES('emp-1','proj-direct','qa-cert-v1','owner-1',1)`, args: [] },
      { sql: `INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('acct-direct','proj-direct','alpha-acct',1,'')`, args: [] },
      { sql: `INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('acct-hour','proj-hour','beta-acct',1,'')`, args: [] },
      { sql: `INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('acct-video','proj-video','gamma-acct',1,'')`, args: [] },
      { sql: `INSERT INTO project_assignments(project_id,user_id) VALUES('proj-hour','emp-1'),('proj-hour','emp-2'),('proj-video','emp-1'),('proj-leads','emp-1')`, args: [] },
      { sql: `INSERT INTO account_assignments(account_id,user_id) VALUES('acct-hour','emp-1'),('acct-hour','emp-2'),('acct-video','emp-1')`, args: [] },
      { sql: `INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES('proj-leads','emp-1','Contributor',0)`, args: [] },
    ],
    'write',
  );

  execFileSync('node', ['scripts/enable-p5-triggers.mjs'], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH, NODE_ENV: 'test', TURSO_DATABASE_URL: dbUrl },
  });

  async function cookieFor(userId: string) {
    const raw = token();
    await client.execute({
      sql: 'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
      args: [await sha(raw), userId, Date.now(), Date.now() + 7200_000],
    });
    return `aces_session=${raw}`;
  }

  async function callJson(
    path: string,
    opts: { method?: string; cookie?: string; body?: unknown } = {},
  ) {
    const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
    const res = await handle(
      new Request(`${ORIGIN}/api/${path}`, {
        method,
        headers: {
          Origin: ORIGIN,
          ...(opts.cookie ? { Cookie: opts.cookie } : {}),
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      }),
    );
    const text = await res.text();
    const ct = res.headers.get('content-type') || '';
    return {
      status: res.status,
      headers: res.headers,
      data: ct.includes('json') ? JSON.parse(text) : text,
    };
  }

  async function callForm(path: string, form: FormData, cookie = '') {
    const res = await handle(
      new Request(`${ORIGIN}/api/${path}`, {
        method: 'POST',
        headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
        body: form,
      }),
    );
    const text = await res.text();
    const ct = res.headers.get('content-type') || '';
    return {
      status: res.status,
      headers: res.headers,
      data: ct.includes('json') ? JSON.parse(text) : text,
    };
  }

  const adminCookie = await cookieFor('owner-1');
  const aliceCookie = await cookieFor('emp-1');
  const benCookie = await cookieFor('emp-2');

  await t.test('1. Project Team Management: bulk add, duplicate skip, blockers, role change, removal, settings save', async () => {
    // Check workspace evaluation and blockers
    const evalRes = await callJson('projects/direct-assignment?project_id=proj-direct&role=QA', {
      cookie: adminCookie,
    });
    assert.equal(evalRes.status, 200);
    assert.equal(evalRes.data.project.projectSource, 'direct');
    assert.equal(evalRes.data.project.eligible, true);
    const byId = new Map<string, Record<string, unknown>>(
      evalRes.data.candidates.map((c: Record<string, unknown>) => [String(c.id), c]),
    );
    assert.equal(byId.get('emp-1')?.status, 'eligible');
    assert.equal(byId.get('emp-2')?.status, 'blocked_ineligible'); // missing QA qual
    assert.equal(byId.get('emp-3')?.status, 'blocked_contracts');
    assert.equal(byId.get('emp-4')?.status, 'blocked_onboarding');
    assert.equal(byId.get('emp-5')?.status, 'blocked_inactive');

    // Leads-linked project shows blocked status
    const leadsEval = await callJson('projects/direct-assignment?project_id=proj-leads', {
      cookie: adminCookie,
    });
    assert.equal(leadsEval.status, 200);
    assert.equal(leadsEval.data.project.isLeadsLinked, true);
    assert.equal(leadsEval.data.project.eligible, false);

    // Bulk assign emp-1 (qualified) + emp-2 (missing qa-cert-v1) + emp-3 (unsigned contract) on proj-direct
    const assignRes = await callJson('projects/direct-assignment', {
      cookie: adminCookie,
      body: {
        projectId: 'proj-direct',
        employeeIds: ['emp-1', 'emp-2', 'emp-3'],
        projectRole: 'Contributor',
        requestMissingContracts: false,
      },
    });
    assert.equal(assignRes.status, 200);
    const outcomes = new Map<string, string>(
      assignRes.data.results.map((r: { userId: string; outcome: string }) => [r.userId, r.outcome]),
    );
    assert.equal(outcomes.get('emp-1'), 'assigned');
    assert.equal(outcomes.get('emp-2'), 'blocked_ineligible');
    assert.equal(outcomes.get('emp-3'), 'blocked_contracts');

    // Grant emp-1 access to acct-direct work account so Subtest 3 can log tasks on proj-direct
    await client.execute({
      sql: `INSERT INTO account_assignments(account_id,user_id) VALUES('acct-direct','emp-1')`,
      args: [],
    });

    // Assign emp-2 on proj-video (direct project with no staffing requirements)
    const assignVideoRes = await callJson('projects/direct-assignment', {
      cookie: adminCookie,
      body: {
        projectId: 'proj-video',
        employeeIds: ['emp-2'],
        projectRole: 'Contributor',
        requestMissingContracts: false,
      },
    });
    assert.equal(assignVideoRes.status, 200);
    assert.equal(assignVideoRes.data.results[0].outcome, 'assigned');

    // Duplicate assignment skipped safely
    const dupRes = await callJson('projects/direct-assignment', {
      cookie: adminCookie,
      body: { projectId: 'proj-direct', employeeIds: ['emp-1'], projectRole: 'Contributor' },
    });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.data.results[0].outcome, 'skipped_duplicate');

    // Inline role update: employee denied 403
    const roleEmp = await callJson('projects/direct-assignment/role', {
      cookie: aliceCookie,
      body: { projectId: 'proj-direct', userId: 'emp-1', projectRole: 'QA' },
    });
    assert.equal(roleEmp.status, 403);

    // Inline role update: emp-1 passes qa-cert-v1 -> succeeds and audits
    const roleOk = await callJson('projects/direct-assignment/role', {
      cookie: adminCookie,
      body: { projectId: 'proj-direct', userId: 'emp-1', projectRole: 'QA' },
    });
    assert.equal(roleOk.status, 200);
    assert.equal(roleOk.data.projectRole, 'QA');
    const roleAudit = await client.execute(
      "SELECT action, after_json FROM audit_log WHERE entity='projects' AND entity_id='proj-direct' AND action='direct_assignment_role_updated'",
    );
    assert.equal(roleAudit.rows.length, 1);

    // Inline role update: missing role-matching qualification -> 409
    await client.execute({
      sql: `UPDATE wz_staffing SET needs=? WHERE project_id='proj-direct'`,
      args: [JSON.stringify([{ role: 'QA', qualificationTest: 'qa-cert-v1' }, { role: 'Lead', qualificationTest: 'lead-cert-v1' }])],
    });
    const roleBlocked = await callJson('projects/direct-assignment/role', {
      cookie: adminCookie,
      body: { projectId: 'proj-direct', userId: 'emp-1', projectRole: 'Lead' },
    });
    assert.equal(roleBlocked.status, 409);

    // Inline role update: Leads-linked project -> 409
    const roleLeads = await callJson('projects/direct-assignment/role', {
      cookie: adminCookie,
      body: { projectId: 'proj-leads', userId: 'emp-1', projectRole: 'Lead' },
    });
    assert.equal(roleLeads.status, 409);

    // Saving Project Settings without employee_ids preserves team (P5 ON and OFF)
    for (const p5On of [true, false]) {
      process.env.P5_LOCAL = p5On ? '1' : '0';
      process.env.WZ_FOUNDATION_LOCAL = p5On ? '1' : '0';
      const saveSettings = await callJson('projects', {
        cookie: adminCookie,
        body: {
          id: 'proj-video',
          name: 'Direct Video Gamma',
          description: p5On ? 'Updated P5 ON' : 'Updated P5 OFF',
          status: 'active',
          pay_basis: 'VIDEO_HOUR',
          hourly_target: 20,
          rate_cents: 30000,
          client_rate_cents: 45000,
          color: '#7c3aed',
          time_tracking_enabled: 1,
        },
      });
      assert.equal(saveSettings.status, 200);
      const teamCheck = await client.execute(
        "SELECT user_id FROM project_assignments WHERE project_id='proj-video' ORDER BY user_id",
      );
      assert.deepEqual(
        teamCheck.rows.map((r) => String(r.user_id)),
        ['emp-1', 'emp-2'],
      );
    }
    process.env.P5_LOCAL = '1';
    process.env.WZ_FOUNDATION_LOCAL = '1';

    // Running timer blocks removal
    await client.execute({
      sql: `INSERT INTO time_entries(id,user_id,project_id,start_ms,end_ms,rate_cents,source,notes,created_at) VALUES('run-1','emp-2','proj-video',?,NULL,30000,'timer','',?)`,
      args: [now - 60_000, now],
    });
    const remBlocked = await callJson('projects/direct-assignment/remove', {
      cookie: adminCookie,
      body: { projectId: 'proj-video', userId: 'emp-2', confirmed: true },
    });
    assert.equal(remBlocked.status, 409);
    await client.execute({
      sql: "UPDATE time_entries SET end_ms=? WHERE id='run-1'",
      args: [now],
    });

    // Seed preserved history for emp-2 before removal
    const beforePw = String(
      (await client.execute("SELECT password_hash FROM users WHERE id='emp-2'")).rows[0].password_hash,
    );
    await client.execute({
      sql: `INSERT INTO account_assignments(account_id,user_id) VALUES('acct-video','emp-2')`,
      args: [],
    });
    const remOk = await callJson('projects/direct-assignment/remove', {
      cookie: adminCookie,
      body: { projectId: 'proj-video', userId: 'emp-2', confirmed: true },
    });
    assert.equal(remOk.status, 200);

    // emp-2 removed from proj-video + acct-video, but account, password, contract, proj-hour preserved
    assert.equal(
      (await client.execute("SELECT 1 FROM project_assignments WHERE project_id='proj-video' AND user_id='emp-2'"))
        .rows.length,
      0,
    );
    assert.equal(
      (await client.execute("SELECT 1 FROM account_assignments WHERE account_id='acct-video' AND user_id='emp-2'"))
        .rows.length,
      0,
    );
    assert.equal(
      (await client.execute("SELECT 1 FROM project_assignments WHERE project_id='proj-hour' AND user_id='emp-2'"))
        .rows.length,
      1,
    );
    assert.equal(
      String((await client.execute("SELECT password_hash FROM users WHERE id='emp-2'")).rows[0].password_hash),
      beforePw,
    );
    assert.equal(
      (await client.execute("SELECT 1 FROM contract_signatures WHERE assignment_id='ca-2'")).rows.length,
      1,
    );

    // Check currentTeam includes photo/accessStatus/canUpdateRole/canRemove
    const teamList = await callJson('projects/direct-assignment?project_id=proj-direct', {
      cookie: adminCookie,
    });
    assert.equal(teamList.status, 200);
    const aliceMember = teamList.data.currentTeam.find((m: { id: string }) => m.id === 'emp-1');
    assert.equal(aliceMember.projectRole, 'QA');
    assert.equal(aliceMember.accessStatus, 'active');
    assert.equal(aliceMember.canUpdateRole, true);
    assert.equal(aliceMember.canRemove, true);
  });

  await t.test('2. Employee profile, photos, completion indicator, privacy & non-blocking access', async () => {
    // Initial profile is incomplete (0/4)
    const initialProf = await callJson('profile', { cookie: aliceCookie });
    assert.equal(initialProf.status, 200);
    assert.equal(initialProf.data.completion.complete, false);
    assert.equal(initialProf.data.completion.completedCount, 0);
    assert.equal(initialProf.data.contracts_summary.signed, 1);
    assert.ok(initialProf.data.assigned_projects.some((p: { id: string }) => p.id === 'proj-direct'));

    // Update editable personal fields succeeds
    const savePersonal = await callJson('profile', {
      cookie: aliceCookie,
      body: {
        preferred_name: 'Ali',
        phone: '+63 917 555 0101',
        address: 'BGC, Taguig City',
        emergency_contact_name: 'Maria',
        emergency_contact_phone: '+63 917 555 0102',
        bio: 'Audio & video QA specialist',
      },
    });
    assert.equal(savePersonal.status, 200);
    assert.equal(savePersonal.data.personal.preferred_name, 'Ali');

    // Admin-controlled fields rejected with 400 (.strict())
    for (const badBody of [
      { preferred_name: 'Ali', role: 'ADMIN' },
      { preferred_name: 'Ali', email: 'hacked@synthetic.test' },
      { preferred_name: 'Ali', active: 0 },
      { preferred_name: 'Ali', department: 'Executive' },
    ]) {
      const bad = await callJson('profile', { cookie: aliceCookie, body: badBody });
      assert.equal(bad.status, 400);
    }

    // Photo upload validation: fake -> 400, >2MB -> 413
    const fakeForm = new FormData();
    fakeForm.set('photo', new File(['not-an-image'], 'fake.png', { type: 'image/png' }));
    assert.equal((await callForm('profile/photo', fakeForm, aliceCookie)).status, 400);

    const bigForm = new FormData();
    bigForm.set('photo', new File([Buffer.alloc(2 * 1024 * 1024 + 64)], 'big.png', { type: 'image/png' }));
    assert.equal((await callForm('profile/photo', bigForm, aliceCookie)).status, 413);

    // Upload valid PNG, JPEG, WebP and verify binary serving headers + cache buster
    const pngForm = new FormData();
    pngForm.set('photo', new File([VALID_PNG], 'avatar1.png', { type: 'image/png' }));
    const up1 = await callForm('profile/photo', pngForm, aliceCookie);
    assert.equal(up1.status, 200);
    assert.match(up1.data.photo, /^\/api\/profile\/photo\/emp-1\?v=\d+$/);

    // Unauthenticated photo request -> 401
    assert.equal((await callJson('profile/photo/emp-1')).status, 401);

    // Authorized photo request returns nosniff + CSP default-src 'none'
    const rawPhotoRes = await handle(
      new Request(`${ORIGIN}${up1.data.photo}`, { headers: { Cookie: benCookie } }),
    );
    assert.equal(rawPhotoRes.status, 200);
    assert.equal(rawPhotoRes.headers.get('content-type'), 'image/png');
    assert.equal(rawPhotoRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(rawPhotoRes.headers.get('content-security-policy'), "default-src 'none'");
    assert.deepEqual(Buffer.from(await rawPhotoRes.arrayBuffer()), VALID_PNG);

    // Replace with JPEG & WebP
    const jpegForm = new FormData();
    jpegForm.set('photo', new File([VALID_JPEG], 'avatar.jpg', { type: 'image/jpeg' }));
    const up2 = await callForm('profile/photo', jpegForm, aliceCookie);
    assert.equal(up2.status, 200);
    const jpegRes = await handle(
      new Request(`${ORIGIN}${up2.data.photo}`, { headers: { Cookie: aliceCookie } }),
    );
    assert.equal(jpegRes.headers.get('content-type'), 'image/jpeg');

    const webpForm = new FormData();
    webpForm.set('photo', new File([VALID_WEBP], 'avatar.webp', { type: 'image/webp' }));
    const up3 = await callForm('profile/photo', webpForm, aliceCookie);
    assert.equal(up3.status, 200);
    const webpRes = await handle(
      new Request(`${ORIGIN}${up3.data.photo}`, { headers: { Cookie: aliceCookie } }),
    );
    assert.equal(webpRes.headers.get('content-type'), 'image/webp');

    // Directory view exposes uploaded photo URL
    const dirRes = await callJson('zone?view=Directory', { cookie: adminCookie });
    assert.equal(dirRes.status, 200);
    const dirAlice = dirRes.data.people.find((p: { id: string }) => p.id === 'emp-1');
    assert.equal(dirAlice.photo, up3.data.photo);

    // Hidden photo for inactive user -> 404 to another employee
    await client.execute({
      sql: `INSERT INTO user_profiles(user_id,photo_mime,photo_base64,photo_updated_at,updated_at) VALUES('emp-5','image/png',?,?,?)`,
      args: [VALID_PNG.toString('base64'), now, now],
    });
    assert.equal((await callJson('profile/photo/emp-5', { cookie: aliceCookie })).status, 404);

    // Removal via POST /api/profile/photo/remove clears user_profiles and wz_staff.photo
    const rm1 = await callJson('profile/photo/remove', { method: 'POST', cookie: aliceCookie, body: {} });
    assert.equal(rm1.status, 200);
    assert.equal(rm1.data.photo, null);
    assert.equal(
      (await client.execute("SELECT photo FROM wz_staff WHERE user_id='emp-1'")).rows[0].photo,
      null,
    );
    const dirAfterRemove = await callJson('zone?view=Directory', { cookie: adminCookie });
    assert.equal(dirAfterRemove.data.people.find((p: { id: string }) => p.id === 'emp-1').photo, null);

    // Re-upload and remove via HTTP DELETE /api/profile/photo
    const pngForm2 = new FormData();
    pngForm2.set('photo', new File([VALID_PNG_2], 'avatar2.png', { type: 'image/png' }));
    assert.equal((await callForm('profile/photo', pngForm2, aliceCookie)).status, 200);
    const rmDel = await callJson('profile/photo', { method: 'DELETE', cookie: aliceCookie });
    assert.equal(rmDel.status, 200);
    assert.equal(rmDel.data.photo, null);

    // Legacy payout without account_number stays Incomplete (3/4 missing Account Number)
    const partialPayout = new FormData();
    partialPayout.set('bank_name', 'BDO');
    partialPayout.set('account_name', 'Alice Complete');
    partialPayout.set('qr', new File([VALID_PNG], 'qr.png', { type: 'image/png' }));
    const ppRes = await callForm('profile/payout', partialPayout, aliceCookie);
    assert.equal(ppRes.status, 200);
    assert.equal(ppRes.data.completion.complete, false);
    assert.deepEqual(ppRes.data.completion.missingFields, ['account_number']);

    // Saving full payout flips to Profile Complete (4/4)
    const fullPayout = new FormData();
    fullPayout.set('bank_name', 'BDO Unibank');
    fullPayout.set('account_name', 'Alice Complete');
    fullPayout.set('account_number', '0012-3456-7890');
    fullPayout.set('require_account_number', '1');
    const fpRes = await callForm('profile/payout', fullPayout, aliceCookie);
    assert.equal(fpRes.status, 200);
    assert.equal(fpRes.data.completion.complete, true);
    assert.equal(fpRes.data.completion.completedCount, 4);

    // Non-owner payout access -> 403
    assert.equal((await callJson('profile/payout?user=emp-1', { cookie: benCookie })).status, 403);
    const hijack = new FormData();
    hijack.set('bank_name', 'Evil');
    hijack.set('account_name', 'Evil');
    assert.equal((await callForm('profile/payout?user=emp-1', hijack, benCookie)).status, 403);

    // Admin workspace exposes payout_status_by_user without leaking account numbers or QR bytes
    const adminWs = await callJson('workspace', { cookie: adminCookie });
    assert.equal(adminWs.status, 200);
    assert.equal(adminWs.data.payout_status_by_user['emp-1'].complete, true);
    assert.equal(adminWs.data.payout_status_by_user['emp-2'].complete, false);
    const statusJson = JSON.stringify(adminWs.data.payout_status_by_user);
    assert.ok(!statusJson.includes('0012-3456-7890'));
    assert.ok(!statusJson.includes('base64'));

    // Incomplete payout does NOT block Ben from logging tasks on his assigned project
    const benTask = await callJson('tasks', {
      cookie: benCookie,
      body: {
        date: '2026-11-04',
        project_id: 'proj-hour',
        account_id: 'acct-hour',
        video_id: 'BEN-OK-01',
        status: 'PENDING',
        minutes: 60,
      },
    });
    assert.equal(benTask.status, 200);
  });

  let createdInvoiceId = '';
  let createdInvoiceNumber = '';

  await t.test('3. Payroll row pay, pay_basis scoping, weekly/monthly, adjustments, proof, duplicate & stale checks', async () => {
    const mon = weekStart('2026-11-04'); // 2026-11-02
    const t1 = await callJson('tasks', {
      cookie: aliceCookie,
      body: { date: '2026-11-04', project_id: 'proj-direct', account_id: 'acct-direct', video_id: 'TASK-001', status: 'PENDING', minutes: 0 },
    });
    assert.equal(t1.status, 200);
    await callJson('tasks', {
      cookie: adminCookie,
      body: { id: t1.data.id, version: 1, date: '2026-11-04', project_id: 'proj-direct', account_id: 'acct-direct', video_id: 'TASK-001', status: 'APPROVED', minutes: 0 },
    });

    const t2 = await callJson('tasks', {
      cookie: aliceCookie,
      body: { date: '2026-11-04', project_id: 'proj-hour', account_id: 'acct-hour', video_id: 'HOUR-001', status: 'PENDING', minutes: 120 },
    });
    assert.equal(t2.status, 200);

    const t3 = await callJson('tasks', {
      cookie: aliceCookie,
      body: { date: '2026-11-05', project_id: 'proj-video', account_id: 'acct-video', video_id: 'VID-001', duration: '0:30:00', status: 'PENDING', minutes: 0 },
    });
    assert.equal(t3.status, 200);
    await callJson('tasks', {
      cookie: adminCookie,
      body: { id: t3.data.id, version: 1, date: '2026-11-05', project_id: 'proj-video', account_id: 'acct-video', video_id: 'VID-001', duration: '0:30:00', status: 'APPROVED', minutes: 0 },
    });

    const wsAdmin = await callJson('workspace', { cookie: adminCookie });
    const hourTask = wsAdmin.data.tasks.find((x: { id: string }) => x.id === t2.data.id);
    await callJson('task-hours', {
      cookie: adminCookie,
      body: { task_id: t2.data.id, signature: hourTask.hours_signature, action: 'approve' },
    });

    // pay_basis scoping in preview produces zero DB writes
    const prevTask = await callJson('payroll/preview', {
      cookie: adminCookie,
      body: { filters: { employee: 'emp-1', project: 'proj-direct', pay_basis: 'TASK', from: mon, to: '2026-11-08' } },
    });
    assert.equal(prevTask.status, 200);
    assert.equal(prevTask.data.total_cents, 25000);
    assert.equal(prevTask.data.pay_basis, 'TASK');
    assert.equal((await client.execute('SELECT COUNT(*) AS c FROM payment_invoices')).rows[0].c, 0);

    const prevHour = await callJson('payroll/preview', {
      cookie: adminCookie,
      body: { filters: { employee: 'emp-1', project: 'proj-hour', pay_basis: 'WORKING_HOUR', from: '2026-11-01', to: '2026-11-30' } },
    });
    assert.equal(prevHour.status, 200);
    assert.equal(prevHour.data.total_cents, 24000);

    const prevVideo = await callJson('payroll/preview', {
      cookie: adminCookie,
      body: { filters: { employee: 'emp-1', project: 'proj-video', pay_basis: 'VIDEO_HOUR', from: '2026-11-01', to: '2026-11-30' } },
    });
    assert.equal(prevVideo.status, 200);
    assert.equal(prevVideo.data.total_cents, 15000);

    // Adjustment without reason fails 400
    const badAdj = new FormData();
    badAdj.set(
      'payload',
      JSON.stringify({
        filters: { employee: 'emp-1', project: 'proj-direct', pay_basis: 'TASK', from: mon, to: '2026-11-08' },
        signature: prevTask.data.signature,
        request_id: randomUUID(),
        adjustment_cents: 5000,
      }),
    );
    assert.equal((await callForm('payroll/pay', badAdj, adminCookie)).status, 400);

    // Mismatched expected_total_cents returns 409
    const staleTotal = new FormData();
    staleTotal.set(
      'payload',
      JSON.stringify({
        filters: { employee: 'emp-1', project: 'proj-direct', pay_basis: 'TASK', from: mon, to: '2026-11-08' },
        signature: prevTask.data.signature,
        request_id: randomUUID(),
        adjustment_cents: 5000,
        adjustment_reason: 'QA bonus',
        expected_total_cents: 99999,
      }),
    );
    assert.equal((await callForm('payroll/pay', staleTotal, adminCookie)).status, 409);

    // Stale signature after editing an approved task returns 409
    const staleFilters = { employee: 'emp-1', project: 'proj-direct', pay_basis: 'TASK', from: mon, to: '2026-11-08' };
    await callJson('tasks', {
      cookie: adminCookie,
      body: { id: t1.data.id, version: 2, date: '2026-11-04', project_id: 'proj-direct', account_id: 'acct-direct', video_id: 'TASK-001', status: 'APPROVED', notes: 'Revised', minutes: 0 },
    });
    const staleSigRes = await callJson('payroll/pay', {
      cookie: adminCookie,
      body: { filters: staleFilters, signature: prevTask.data.signature, request_id: randomUUID() },
    });
    assert.equal(staleSigRes.status, 409);

    // Refresh preview and confirm atomic payment with adjustment + PNG proof + weekly period
    const freshPrev = await callJson('payroll/preview', { cookie: adminCookie, body: { filters: staleFilters } });
    const reqId = randomUUID();
    const payForm = new FormData();
    payForm.set(
      'payload',
      JSON.stringify({
        filters: staleFilters,
        signature: freshPrev.data.signature,
        request_id: reqId,
        reference: 'INSTAPAY-9988',
        notes: 'Weekly payout test',
        adjustment_cents: 5000,
        adjustment_reason: 'QA accuracy bonus',
        expected_total_cents: 30000,
        period_type: 'weekly',
      }),
    );
    payForm.set('proof', new File([VALID_PNG], 'receipt.png', { type: 'image/png' }));
    const payRes = await callForm('payroll/pay', payForm, adminCookie);
    assert.equal(payRes.status, 200);
    assert.equal(payRes.data.already_recorded, false);
    const inv = payRes.data.invoices[0];
    createdInvoiceId = inv.id;
    createdInvoiceNumber = inv.number;
    assert.equal(inv.total_cents, 30000);
    assert.equal(inv.subtotal_cents, 25000);
    assert.equal(inv.adjustment_cents, 5000);
    assert.equal(inv.payout_account_number_masked, '•••• 7890');
    assert.match(inv.period_label, /^Weekly · /);
    assert.equal(inv.has_proof, 1);

    // Same request_id is idempotent
    const dupSame = await callJson('payroll/pay', {
      cookie: adminCookie,
      body: { filters: staleFilters, signature: freshPrev.data.signature, request_id: reqId },
    });
    assert.equal(dupSame.status, 200);
    assert.equal(dupSame.data.already_recorded, true);
    assert.equal((await client.execute('SELECT COUNT(*) AS c FROM payment_invoices')).rows[0].c, 1);

    // New request_id on already-paid work returns 409
    const dupNew = await callJson('payroll/pay', {
      cookie: adminCookie,
      body: { filters: staleFilters, signature: freshPrev.data.signature, request_id: randomUUID() },
    });
    assert.equal(dupNew.status, 409);

    // Monthly hourly work remains unpaid and payable
    const remHour = await callJson('payroll/preview', {
      cookie: adminCookie,
      body: { filters: { employee: 'emp-1', project: 'proj-hour', pay_basis: 'WORKING_HOUR', from: '2026-11-01', to: '2026-11-30' } },
    });
    assert.equal(remHour.data.total_cents, 24000);
    const monthlyPay = await callJson('payroll/pay', {
      cookie: adminCookie,
      body: {
        filters: { employee: 'emp-1', project: 'proj-hour', pay_basis: 'WORKING_HOUR', from: '2026-11-01', to: '2026-11-30' },
        signature: remHour.data.signature,
        request_id: randomUUID(),
        adjustment_cents: -4000,
        adjustment_reason: 'Advance deduction',
        expected_total_cents: 20000,
        period_type: 'monthly',
      },
    });
    assert.equal(monthlyPay.status, 200);
    assert.match(monthlyPay.data.invoices[0].period_label, /^Monthly · November 2026/);
    assert.equal(monthlyPay.data.invoices[0].total_cents, 20000);
  });

  await t.test('4. Branded PDF, private proof download, email preview, attachment delivery & retry', async () => {
    // PDF invoice auth and bytes
    assert.equal((await callJson(`invoices/${createdInvoiceId}?format=pdf`)).status, 401);
    assert.equal((await callJson(`invoices/${createdInvoiceId}?format=pdf`, { cookie: benCookie })).status, 404);
    const pdfRes = await handle(
      new Request(`${ORIGIN}/api/invoices/${createdInvoiceId}?format=pdf`, { headers: { Cookie: aliceCookie } }),
    );
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    assert.equal(pdfRes.headers.get('cache-control'), 'private, no-store');
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

    // Proof binary download auth and exact bytes
    assert.equal((await callJson(`invoices/${createdInvoiceId}/proof?download=1`)).status, 401);
    assert.equal((await callJson(`invoices/${createdInvoiceId}/proof?download=1`, { cookie: benCookie })).status, 404);
    const proofDl = await handle(
      new Request(`${ORIGIN}/api/invoices/${createdInvoiceId}/proof?download=1`, { headers: { Cookie: aliceCookie } }),
    );
    assert.equal(proofDl.status, 200);
    assert.match(proofDl.headers.get('content-disposition') || '', /attachment;/);
    assert.deepEqual(Buffer.from(await proofDl.arrayBuffer()), VALID_PNG);

    // Email preview is admin-only and strictly read-only
    assert.equal((await callJson(`invoices/${createdInvoiceId}/email-preview`, { cookie: aliceCookie })).status, 403);
    const emailPrev = await callJson(`invoices/${createdInvoiceId}/email-preview`, { cookie: adminCookie });
    assert.equal(emailPrev.status, 200);
    assert.equal((await client.execute('SELECT COUNT(*) AS c FROM payment_invoice_emails')).rows[0].c, 0);
    assert.equal(emailPrev.data.preview.subject, 'ACES Intelligence | Payment Confirmation & Invoice');
    assert.ok(emailPrev.data.preview.text.includes('Hi Alice Complete,'));
    assert.ok(
      emailPrev.data.preview.text.includes(
        `Your payment for Direct Task Alpha covering ${emailPrev.data.invoice.period_label} has been completed. The total amount paid is PHP 300.00. Please find your itemized paid invoice and proof of payment attached for your records.`,
      ),
    );
    assert.ok(emailPrev.data.preview.text.includes('Thank you for your work.\nACES Intelligence'));
    assert.equal(emailPrev.data.attachments.length, 2);
    assert.equal(emailPrev.data.attachments[0].filename, `${createdInvoiceNumber}.pdf`);
    assert.equal(emailPrev.data.attachments[1].filename, `${createdInvoiceNumber}-proof.png`);

    // First send hits mock Resend 500 -> failed without duplicating invoice
    resendStatus = 500;
    const failSend = await callJson(`invoices/${createdInvoiceId}/send-email`, {
      cookie: adminCookie,
      body: { confirmed: true },
    });
    assert.equal(failSend.status, 200);
    assert.equal(failSend.data.sent, false);
    assert.equal(failSend.data.email.state, 'failed');
    assert.equal(failSend.data.email.attempts, 1);
    assert.equal((await client.execute('SELECT COUNT(*) AS c FROM payment_invoices')).rows[0].c, 2);

    // Retry hits mock Resend 200 -> sent with PDF + exact PNG proof attachments
    resendStatus = 200;
    const okSend = await callJson(`invoices/${createdInvoiceId}/send-email`, {
      cookie: adminCookie,
      body: { confirmed: true },
    });
    assert.equal(okSend.status, 200);
    assert.equal(okSend.data.sent, true);
    assert.equal(okSend.data.email.state, 'sent');
    assert.equal(okSend.data.email.attempts, 2);
    const lastResend = resendRequests.at(-1)!;
    assert.equal(lastResend.body.attachments.length, 2);
    const sentPdf = Buffer.from(lastResend.body.attachments[0].content, 'base64');
    const sentProof = Buffer.from(lastResend.body.attachments[1].content, 'base64');
    assert.equal(sentPdf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.deepEqual(sentProof, VALID_PNG);

    // Repeat send after sent returns 409
    const dupSend = await callJson(`invoices/${createdInvoiceId}/send-email`, {
      cookie: adminCookie,
      body: { confirmed: true },
    });
    assert.equal(dupSend.status, 409);

    // Mock mode skips network and records mock_sent
    const monthlyInv = (
      await client.execute("SELECT id FROM payment_invoices WHERE id!=? LIMIT 1", [createdInvoiceId])
    ).rows[0];
    const reqsBeforeMock = resendRequests.length;
    process.env.WORKZONE_PAYROLL_MAIL_MODE = 'mock';
    const mockSend = await callJson(`invoices/${String(monthlyInv.id)}/send-email`, {
      cookie: adminCookie,
      body: { confirmed: true },
    });
    assert.equal(mockSend.status, 200);
    assert.equal(mockSend.data.email.state, 'mock_sent');
    assert.equal(resendRequests.length, reqsBeforeMock);
  });

  await t.test('5. Super Admin Employee Preview remains strictly read-only on all new routes', async () => {
    const enter = await callJson('preview/enter', {
      cookie: adminCookie,
      body: { mode: 'employee', targetUserId: 'emp-1' },
    });
    assert.equal(enter.status, 200);

    // Mutations rejected 403
    assert.equal((await callJson('profile', { cookie: adminCookie, body: { preferred_name: 'No' } })).status, 403);
    const pf = new FormData();
    pf.set('photo', new File([VALID_PNG], 'p.png', { type: 'image/png' }));
    assert.equal((await callForm('profile/photo', pf, adminCookie)).status, 403);
    const po = new FormData();
    po.set('bank_name', 'No');
    po.set('account_name', 'No');
    assert.equal((await callForm('profile/payout', po, adminCookie)).status, 403);
    assert.equal(
      (await callJson('payroll/pay', { cookie: adminCookie, body: { filters: {}, signature: 'a'.repeat(64), request_id: randomUUID() } })).status,
      403,
    );
    assert.equal(
      (await callJson(`invoices/${createdInvoiceId}/send-email`, { cookie: adminCookie, body: { confirmed: true } })).status,
      403,
    );
    assert.equal(
      (await callJson('projects/direct-assignment/role', { cookie: adminCookie, body: { projectId: 'proj-direct', userId: 'emp-1', projectRole: 'Lead' } })).status,
      403,
    );
    // Admin-only email preview denied under employee preview
    assert.equal((await callJson(`invoices/${createdInvoiceId}/email-preview`, { cookie: adminCookie })).status, 403);

    await callJson('preview/exit', { cookie: adminCookie, body: {} });
  });

  void midnight;
});
