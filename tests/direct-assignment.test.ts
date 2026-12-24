import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

type TestEnv = {
  origin: string;
  send: (
    path: string,
    opts?: { method?: string; session?: string; body?: unknown },
  ) => Promise<{ status: number; data: Record<string, unknown> }>;
  adminSession: string;
  empSession: string;
  previewSession: string;
};

async function setupDb(t: test.TestContext): Promise<TestEnv & {
  db: typeof import('../lib/auth');
  client: ReturnType<typeof import('../lib/database').getClient>;
  pwHash: string;
}> {
  const dir = mkdtempSync(join(tmpdir(), 'wz-direct-assign-'));
  const dbUrl = 'file:' + join(dir, 'direct.p2.db');
  const saved = { ...process.env };
  const origin = 'http://localhost:3000';
  const childEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    TURSO_DATABASE_URL: dbUrl,
  };
  for (const script of ['scripts/migrate.mjs', 'scripts/enable-p5-triggers.mjs']) {
    execFileSync('node', [script], { env: childEnv });
  }
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, {
    TURSO_DATABASE_URL: dbUrl,
    WZ_FOUNDATION_LOCAL: '1',
    P5_LOCAL: '1',
    WORKZONE_EMPLOYEE_PREVIEW_ENABLED: 'true',
  });

  const { getClient } = await import('../lib/database');
  const { resetDirectAssignmentSchemaCacheForTest } = await import('../lib/direct-assignment');
  const { resetUnifiedSchemaCacheForTest } = await import('../lib/unified-schema');
  t.after(() => {
    resetDirectAssignmentSchemaCacheForTest();
    resetUnifiedSchemaCacheForTest();
    getClient().close();
    process.env = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  const db = await import('../lib/auth');
  const { handle } = await import('../lib/api');
  const { ensureContracts } = await import('../lib/contracts');
  const { ensureUnifiedSchema } = await import('../lib/unified-schema');
  const { ensureDirectAssignmentSchema } = await import('../lib/direct-assignment');
  await Promise.all([ensureContracts(), ensureUnifiedSchema(), ensureDirectAssignmentSchema()]);

  const pwHash = await db.hashPassword('StrongPassword123!');
  const now = Date.now();
  const adminSession = db.token();
  const empSession = db.token();
  const previewSession = db.token();

  await db.stmt(
    `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES(?,?,?,?, 'ADMIN', 1, ?)`,
    'admin-1',
    'Ada Admin',
    'owner@example.test',
    pwHash,
    now,
  ).run();
  await db.stmt(`INSERT INTO wz_owner(singleton,user_id) VALUES(1,'admin-1')`).run();
  await db.stmt(
    `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES(?,?,?,?, 'EMPLOYEE', 1, ?)`,
    'emp-viewer',
    'Eve Viewer',
    'eve@example.test',
    pwHash,
    now,
  ).run();
  await db.stmt('INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
    await db.sha(adminSession), 'admin-1', now, now + 600_000).run();
  await db.stmt('INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
    await db.sha(empSession), 'emp-viewer', now, now + 600_000).run();
  await db.stmt('INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
    await db.sha(previewSession), 'admin-1', now, now + 600_000).run();
  await db.stmt(
    `INSERT INTO wz_preview_sessions(session_token_hash,super_admin_id,mode,target_user_id,started_at,expires_at)
     VALUES(?, 'admin-1', 'generic', NULL, ?, ?)`,
    await db.sha(previewSession),
    now,
    now + 600_000,
  ).run();

  const send = async (
    path: string,
    opts: { method?: string; session?: string; body?: unknown } = {},
  ) => {
    const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
    const headers: Record<string, string> = {
      origin,
      cookie: `aces_session=${opts.session ?? adminSession}`,
    };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const res = await handle(
      new Request(`${origin}/api/${path}`, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }),
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, data };
  };

  return { origin, send, adminSession, empSession, previewSession, db, client: getClient(), pwHash };
}

test('direct assignment enforces auth, preview, project gates, contract reuse, preservation, bulk 12-employee flow, and confirmed removal under active P5 triggers', async (t) => {
  const { send, empSession, previewSession, db, pwHash } = await setupDb(t);
  const now = Date.now();

  // Create projects: internal A (existing work), internal B (target), linked C (wz_links), staffed D (wz_staffing), archived E
  for (const [pid, name, status] of [
    ['proj-a', 'Internal Alpha', 'active'],
    ['proj-b', 'Internal Beta', 'active'],
    ['proj-c', 'Linked Gamma', 'active'],
    ['proj-d', 'Staffed Delta', 'active'],
    ['proj-e', 'Archived Echo', 'archived'],
  ] as const) {
    await db.stmt(
      `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id)
       VALUES(?,?, '', ?, 20, 15000, '#2563eb', 'WORKING_HOUR', '')`,
      pid,
      name,
      status,
    ).run();
  }
  await db.stmt(`INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('acc-b','proj-b','Beta Main',1,'')`).run();
  await db.stmt(`INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('acc-a','proj-a','Alpha Main',1,'')`).run();
  await db.stmt(
    `INSERT INTO wz_links(handoff,opportunity,project_id,creator,digest,terms,created)
     VALUES('h-1','opp-1','proj-c','admin-1','dig-1','{}',?)`,
    now,
  ).run();
  await db.stmt(
    `INSERT INTO wz_staffing(project_id,version,needs)
     VALUES('proj-d',1,?)`,
    JSON.stringify([{ role: 'Contributor', qualificationTest: 'test-1' }]),
  ).run();

  // Contract templates T1 & T2
  await db.stmt(
    `INSERT INTO contract_templates(id,title,pdf_base64,sha256,created_by,created_at)
     VALUES('tpl-1','Independent Contractor Agreement','JVBERi0xLjQK','sha-tpl-1','admin-1',?)`,
    now,
  ).run();
  await db.stmt(
    `INSERT INTO contract_templates(id,title,pdf_base64,sha256,created_by,created_at)
     VALUES('tpl-2','Data Security Addendum','JVBERi0xLjQK','sha-tpl-2','admin-1',?)`,
    now + 1,
  ).run();

  async function seedEmployee(
    id: string,
    name: string,
    opts: {
      active?: number;
      passwordHash?: string | null;
      googleSub?: string | null;
      signed?: string[];
      assigned?: string[];
      requirePasswordChange?: number;
      p5?: { approvedBy: string | null; restricted: number };
      exited?: boolean;
      deleted?: boolean;
      pendingOnboarding?: boolean;
    } = {},
  ) {
    await db.stmt(
      `INSERT INTO users(id,name,email,password_hash,google_sub,role,active,created_at)
       VALUES(?,?,?,?,?,'EMPLOYEE',?,?)`,
      id,
      name,
      `${id}@example.test`,
      opts.passwordHash === undefined ? pwHash : opts.passwordHash,
      opts.googleSub ?? null,
      opts.active ?? 1,
      now,
    ).run();

    if (opts.requirePasswordChange !== undefined) {
      await db.stmt(
        'INSERT INTO user_onboarding(user_id,require_password_change) VALUES(?,?)',
        id,
        opts.requirePasswordChange,
      ).run();
    }
    if (opts.p5) {
      await db.stmt(
        'INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES(?,?,?,?)',
        `person-${id}`,
        id,
        opts.p5.approvedBy,
        opts.p5.restricted,
      ).run();
    }
    if (opts.exited) {
      await db.stmt(
        `INSERT INTO p5_exit(employee,id,decided_by,created) VALUES(?,?, 'admin-1', ?)`,
        id,
        `exit-${id}`,
        now,
      ).run();
    }
    if (opts.deleted) {
      await db.stmt(
        `INSERT INTO deleted_records(entity,entity_id,deleted_by,deleted_at,previous_state) VALUES('users',?,'admin-1',?,'{"active":1}')`,
        id,
        now,
      ).run();
    }
    if (opts.pendingOnboarding) {
      await db.stmt(
        `INSERT INTO wz_recruitment_onboardings(
          id,applicant_id,workzone_user_id,identity_resolution,status,applicant_email,applicant_name,invited_by,created_at,updated_at
        ) VALUES(?,?,?,'new_pending_account','onboarding_invited',?,?,'admin-1',?,?)`,
        `ob-${id}`,
        `app-${id}`,
        id,
        `${id}@example.test`,
        name,
        now,
        now,
      ).run();
    }
    for (const tplId of opts.signed ?? []) {
      const assignId = `ca-${id}-${tplId}`;
      await db.stmt(
        `INSERT INTO contract_assignments(id,template_id,user_id,assigned_at) VALUES(?,?,?,?)`,
        assignId,
        tplId,
        id,
        now,
      ).run();
      await db.stmt(
        `INSERT INTO contract_signatures(assignment_id,signer_name,signer_email,address,method,consent,signed_at,document_sha256,pdf_base64)
         VALUES(?,?,?,'Manila, PH','typed','I agree',?,?,'JVBERi0=')`,
        assignId,
        name,
        `${id}@example.test`,
        now,
        `sig-${id}-${tplId}`,
      ).run();
    }
    for (const tplId of opts.assigned ?? []) {
      await db.stmt(
        `INSERT INTO contract_assignments(id,template_id,user_id,assigned_at) VALUES(?,?,?,?)`,
        `ca-${id}-${tplId}`,
        tplId,
        id,
        now,
      ).run();
    }
  }

  // 1. Auth & Employee Preview guards
  assert.equal((await send('projects/direct-assignment?project_id=proj-b', { session: empSession })).status, 403);
  assert.equal(
    (await send('projects/direct-assignment', {
      session: empSession,
      body: { projectId: 'proj-b', employeeIds: ['emp-viewer'] },
    })).status,
    403,
  );
  assert.equal(
    (await send('projects/direct-assignment/remove', {
      session: empSession,
      body: { projectId: 'proj-b', userId: 'emp-viewer', confirmed: true },
    })).status,
    403,
  );
  assert.equal((await send('projects/direct-assignment?project_id=proj-b', { session: previewSession })).status, 403);
  assert.equal(
    (await send('projects/direct-assignment', {
      session: previewSession,
      body: { projectId: 'proj-b', employeeIds: ['emp-viewer'] },
    })).status,
    403,
  );

  // 2. Project gates (wz_links, wz_staffing, archived) & workspace annotation
  const ws = await send('workspace');
  assert.equal(ws.status, 200);
  const wsProjects = ws.data.projects as Array<{
    id: string;
    is_leads_linked: boolean;
    project_source: string;
    has_staffing_requirements: boolean;
    requires_workforce_approval: boolean;
  }>;
  const projB = wsProjects.find((p) => p.id === 'proj-b');
  const projC = wsProjects.find((p) => p.id === 'proj-c');
  const projD = wsProjects.find((p) => p.id === 'proj-d');
  assert.equal(projB?.is_leads_linked, false);
  assert.equal(projB?.project_source, 'direct');
  assert.equal(projB?.has_staffing_requirements, false);
  assert.equal(projB?.requires_workforce_approval, false);
  assert.equal(projC?.is_leads_linked, true);
  assert.equal(projC?.project_source, 'leads_linked');
  assert.equal(projC?.requires_workforce_approval, true);
  assert.equal(projD?.is_leads_linked, false);
  assert.equal(projD?.project_source, 'direct');
  assert.equal(projD?.has_staffing_requirements, true);
  assert.equal(projD?.requires_workforce_approval, false);

  // Leads-linked (proj-c) and archived (proj-e) remain blocked from direct assignment
  for (const gatedId of ['proj-c', 'proj-e']) {
    const info = await send(`projects/direct-assignment?project_id=${gatedId}`);
    assert.equal(info.status, 200);
    assert.equal((info.data.project as { eligible: boolean }).eligible, false);
    const blocked = await send('projects/direct-assignment', {
      body: { projectId: gatedId, employeeIds: ['emp-viewer'] },
    });
    assert.equal(blocked.status, 409);
  }
  // Staffed direct project (proj-d) IS eligible as a direct Workzone project with qualification checks
  const projDInfo = await send('projects/direct-assignment?project_id=proj-d');
  assert.equal(projDInfo.status, 200);
  assert.equal((projDInfo.data.project as { eligible: boolean }).eligible, true);
  assert.equal((projDInfo.data.project as { isLeadsLinked: boolean }).isLeadsLinked, false);
  assert.equal((projDInfo.data.project as { hasStaffingRequirements: boolean }).hasStaffingRequirements, true);

  // 3. Seed 12-employee bulk scenario + extra onboarding/inactive cases
  // 8 eligible (e1..e8): include p5_people(approved, unrestricted=0), Google-only, and employee already on proj-a with history
  const eligibleIds = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'];
  for (const eid of eligibleIds) {
    await seedEmployee(eid, `Eligible ${eid}`, {
      signed: ['tpl-1', 'tpl-2'],
      p5: eid === 'e1' || eid === 'e2' ? { approvedBy: 'admin-1', restricted: 0 } : undefined,
      passwordHash: eid === 'e3' ? null : pwHash,
      googleSub: eid === 'e3' ? 'google-sub-e3' : null,
    });
  }
  // e4 already works on Project A as Lead with account assignment, task, time entry, and invoice
  await db.stmt(`INSERT INTO project_assignments(project_id,user_id) VALUES('proj-a','e4')`).run();
  await db.stmt(`INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES('proj-a','e4','Lead',1)`).run();
  await db.stmt(`INSERT INTO account_assignments(account_id,user_id) VALUES('acc-a','e4')`).run();
  await db.stmt(
    `INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,created_at,updated_at,pay_basis,rate_cents)
     VALUES('task-a1','2026-12-20','proj-a','acc-a','e4','VID-001',0,'APPROVED','',?,?, 'WORKING_HOUR',15000)`,
    now,
    now,
  ).run();
  await db.stmt(
    `INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis)
     VALUES('time-a1','proj-a','e4','task-a1',?,?,15000,'manual','',?,'WORKING_HOUR')`,
    now - 3_600_000,
    now - 1_800_000,
    now,
  ).run();
  await db.stmt(
    `INSERT INTO payment_batches(id,created_by,created_at) VALUES('batch-1','admin-1',?)`,
    now,
  ).run();
  await db.stmt(
    `INSERT INTO payment_invoices(id,number,batch_id,user_id,employee_name,employee_email,paid_at,total_cents,reference,notes,created_by)
     VALUES('inv-1','INV-0001','batch-1','e4','Eligible e4','e4@example.test',?,15000,'','', 'admin-1')`,
    now,
  ).run();

  // 2 duplicates already assigned to proj-b (keep existing Manager role & can_approve=1!)
  await seedEmployee('dup-1', 'Dup Manager', { signed: ['tpl-1', 'tpl-2'] });
  await seedEmployee('dup-2', 'Dup QA', { signed: ['tpl-1', 'tpl-2'] });
  await db.stmt(`INSERT INTO project_assignments(project_id,user_id) VALUES('proj-b','dup-1')`).run();
  await db.stmt(`INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES('proj-b','dup-1','Manager',1)`).run();
  await db.stmt(`INSERT INTO project_assignments(project_id,user_id) VALUES('proj-b','dup-2')`).run();
  await db.stmt(`INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES('proj-b','dup-2','QA',1)`).run();

  // 1 missing contract (tpl-1 signed, tpl-2 missing)
  await seedEmployee('miss-tpl', 'Missing Addendum', { signed: ['tpl-1'] });
  // 1 inactive
  await seedEmployee('inact-1', 'Inactive User', { active: 0, signed: ['tpl-1', 'tpl-2'] });

  // Extra onboarding/inactive/offboarded cases
  await seedEmployee('ob-nocred', 'No Creds', { passwordHash: null, signed: ['tpl-1', 'tpl-2'] });
  await seedEmployee('ob-tmppw', 'Temp Password', { requirePasswordChange: 1, signed: ['tpl-1', 'tpl-2'] });
  await seedEmployee('ob-restr', 'Restricted Recruit', { p5: { approvedBy: 'admin-1', restricted: 1 }, signed: ['tpl-1', 'tpl-2'] });
  await seedEmployee('ob-unappr', 'Unapproved P5', { p5: { approvedBy: null, restricted: 0 }, signed: ['tpl-1', 'tpl-2'] });
  await seedEmployee('ob-pending', 'Pending Careers', { pendingOnboarding: true, signed: ['tpl-1', 'tpl-2'] });
  await seedEmployee('exit-1', 'Offboarded User', { exited: true, signed: ['tpl-1', 'tpl-2'] });
  await seedEmployee('del-1', 'Deleted User', { deleted: true, signed: ['tpl-1', 'tpl-2'] });

  // 4. GET preview reflects exact statuses
  const previewRes = await send('projects/direct-assignment?project_id=proj-b');
  assert.equal(previewRes.status, 200);
  const candidates = previewRes.data.candidates as Array<{ id: string; status: string; missingContracts: Array<{ templateId: string }> }>;
  const byId = new Map(candidates.map((c) => [c.id, c]));
  for (const eid of eligibleIds) assert.equal(byId.get(eid)?.status, 'eligible', eid);
  assert.equal(byId.get('dup-1')?.status, 'already_assigned');
  assert.equal(byId.get('miss-tpl')?.status, 'blocked_contracts');
  assert.deepEqual(byId.get('miss-tpl')?.missingContracts.map((m) => m.templateId), ['tpl-2']);
  assert.equal(byId.get('inact-1')?.status, 'blocked_inactive');
  assert.equal(byId.get('exit-1')?.status, 'blocked_inactive');
  assert.equal(byId.get('del-1')?.status, 'blocked_inactive');
  assert.equal(byId.get('ob-nocred')?.status, 'blocked_onboarding');
  assert.equal(byId.get('ob-tmppw')?.status, 'blocked_onboarding');
  assert.equal(byId.get('ob-restr')?.status, 'blocked_onboarding');
  assert.equal(byId.get('ob-unappr')?.status, 'blocked_onboarding');
  assert.equal(byId.get('ob-pending')?.status, 'blocked_onboarding');

  // 5. Execute exact 12-employee bulk assignment (8 eligible + 2 duplicates + 1 missing contract + 1 inactive)
  const bulk12 = [...eligibleIds, 'dup-1', 'dup-2', 'miss-tpl', 'inact-1'];
  const batchRes = await send('projects/direct-assignment', {
    body: {
      projectId: 'proj-b',
      employeeIds: bulk12,
      projectRole: 'Contributor',
      requestMissingContracts: true,
    },
  });
  assert.equal(batchRes.status, 200);
  const summary = batchRes.data.summary as Record<string, number>;
  assert.equal(summary.selected, 12);
  assert.equal(summary.assigned, 8);
  assert.equal(summary.skippedDuplicate, 2);
  assert.equal(summary.blockedContracts, 1);
  assert.equal(summary.blockedInactive, 1);
  assert.equal(summary.contractsRequested, 1);

  // Verify DB state: 8 new + 2 existing = 10 on proj-b
  const assignedCount = await db.one('SELECT COUNT(*) AS n FROM project_assignments WHERE project_id=?', 'proj-b');
  assert.equal(Number(assignedCount?.n), 10);

  // Verify p5_people employees e1 & e2 succeeded under active P5 triggers
  assert.ok(await db.one("SELECT 1 FROM project_assignments WHERE project_id='proj-b' AND user_id='e1'"));
  assert.ok(await db.one("SELECT 1 FROM wz_roles WHERE project_id='proj-b' AND user_id='e1' AND role='Contributor'"));
  assert.ok(await db.one("SELECT 1 FROM wz_alerts WHERE recipient='e1' AND scope='proj-b' AND kind='Project'"));

  // Verify duplicates kept their existing roles and permissions untouched
  assert.ok(await db.one("SELECT 1 FROM wz_roles WHERE project_id='proj-b' AND user_id='dup-1' AND role='Manager' AND can_approve=1"));
  assert.ok(await db.one("SELECT 1 FROM wz_roles WHERE project_id='proj-b' AND user_id='dup-2' AND role='QA' AND can_approve=1"));

  // Verify e4 preserved Project A membership, Lead role, account, task, time, invoice, password, contracts
  assert.ok(await db.one("SELECT 1 FROM project_assignments WHERE project_id='proj-a' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM wz_roles WHERE project_id='proj-a' AND user_id='e4' AND role='Lead' AND can_approve=1"));
  assert.ok(await db.one("SELECT 1 FROM account_assignments WHERE account_id='acc-a' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM task_entries WHERE id='task-a1' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM time_entries WHERE id='time-a1' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM payment_invoices WHERE id='inv-1' AND total_cents=15000"));
  assert.equal((await db.one("SELECT password_hash FROM users WHERE id='e4'"))?.password_hash, pwHash);
  assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM contract_signatures WHERE assignment_id LIKE 'ca-e4-%'"))?.n), 2);

  // Verify missing contract employee received ONLY tpl-2 request; tpl-1 signature reused untouched
  assert.equal(await db.one("SELECT 1 FROM project_assignments WHERE project_id='proj-b' AND user_id='miss-tpl'"), null);
  assert.ok(await db.one("SELECT 1 FROM contract_assignments WHERE user_id='miss-tpl' AND template_id='tpl-2'"));
  assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM contract_assignments WHERE user_id='miss-tpl'"))?.n), 2);
  assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM contract_signatures WHERE assignment_id='ca-miss-tpl-tpl-1'"))?.n), 1);

  // Re-running missing contract request does not duplicate contract_assignments
  const repeatMiss = await send('projects/direct-assignment', {
    body: { projectId: 'proj-b', employeeIds: ['miss-tpl'], requestMissingContracts: true },
  });
  assert.equal(repeatMiss.status, 200);
  assert.equal((repeatMiss.data.summary as Record<string, number>).contractsRequested, 0);

  // Once miss-tpl signs tpl-2, direct assignment succeeds immediately
  const tpl2Assign = await db.one("SELECT id FROM contract_assignments WHERE user_id='miss-tpl' AND template_id='tpl-2'");
  await db.stmt(
    `INSERT INTO contract_signatures(assignment_id,signer_name,signer_email,address,method,consent,signed_at,document_sha256,pdf_base64)
     VALUES(?,'Missing Addendum','miss-tpl@example.test','Manila, PH','typed','I agree',?,'sig-miss-2','JVBERi0=')`,
    tpl2Assign!.id,
    now,
  ).run();
  const afterSign = await send('projects/direct-assignment', {
    body: { projectId: 'proj-b', employeeIds: ['miss-tpl'], projectRole: 'QA' },
  });
  assert.equal(afterSign.status, 200);
  assert.equal((afterSign.data.summary as Record<string, number>).assigned, 1);
  assert.ok(await db.one("SELECT 1 FROM project_assignments WHERE project_id='proj-b' AND user_id='miss-tpl'"));

  // Verify inactive user remained inactive & blocked
  assert.equal(await db.one("SELECT 1 FROM project_assignments WHERE project_id='proj-b' AND user_id='inact-1'"), null);
  assert.equal(Number((await db.one("SELECT active FROM users WHERE id='inact-1'"))?.active), 0);

  // 6. Server-side recheck blocks all onboarding & offboarded/deleted cases
  const blockedBatch = await send('projects/direct-assignment', {
    body: {
      projectId: 'proj-b',
      employeeIds: ['ob-nocred', 'ob-tmppw', 'ob-restr', 'ob-unappr', 'ob-pending', 'exit-1', 'del-1'],
    },
  });
  assert.equal(blockedBatch.status, 200);
  const blockedSummary = blockedBatch.data.summary as Record<string, number>;
  assert.equal(blockedSummary.assigned, 0);
  assert.equal(blockedSummary.blockedOnboarding, 5);
  assert.equal(blockedSummary.blockedInactive, 2);

  // 6b. Admin ID and non-existent user ID return blockedIneligible without FK error
  const ineligibleBatch = await send('projects/direct-assignment', {
    body: {
      projectId: 'proj-b',
      employeeIds: ['admin-1', 'does-not-exist'],
    },
  });
  assert.equal(ineligibleBatch.status, 200);
  const ineligibleSummary = ineligibleBatch.data.summary as Record<string, number>;
  assert.equal(ineligibleSummary.blockedIneligible, 2);

  // 7. History & audit_log recorded (non-existent user ID omitted from FK history table)
  const histCount = await db.one('SELECT COUNT(*) AS n FROM wz_direct_assignment_history WHERE project_id=?', 'proj-b');
  assert.equal(Number(histCount?.n), 12 + 1 + 1 + 7 + 1);
  const auditRow = await db.one("SELECT id FROM audit_log WHERE entity='projects' AND entity_id='proj-b' AND action='direct_assignment_batch' LIMIT 1");
  assert.ok(auditRow);

  // 8. Separate confirmed removal action & running timer guard
  assert.equal(
    (await send('projects/direct-assignment/remove', {
      body: { projectId: 'proj-b', userId: 'e4', confirmed: false },
    })).status,
    400,
  );
  assert.equal(
    (await send('projects/direct-assignment/remove', {
      body: { projectId: 'proj-c', userId: 'e4', confirmed: true },
    })).status,
    409,
  );

  // Give e4 account access + running timer on proj-b
  await db.stmt(`INSERT INTO project_time_tracking(project_id,enabled) VALUES('proj-b',1)`).run();
  await db.stmt(`INSERT INTO account_assignments(account_id,user_id) VALUES('acc-b','e4')`).run();
  await db.stmt(
    `INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis)
     VALUES('time-b-run','proj-b','e4',NULL,?,NULL,15000,'timer','',?,'WORKING_HOUR')`,
    now - 60_000,
    now,
  ).run();
  assert.equal(
    (await send('projects/direct-assignment/remove', {
      body: { projectId: 'proj-b', userId: 'e4', confirmed: true },
    })).status,
    409,
  );

  // Stop timer and remove e4 from proj-b only
  await db.stmt(`UPDATE time_entries SET end_ms=? WHERE id='time-b-run'`, now).run();
  const remRes = await send('projects/direct-assignment/remove', {
    body: { projectId: 'proj-b', userId: 'e4', confirmed: true },
  });
  assert.equal(remRes.status, 200);
  assert.equal(await db.one("SELECT 1 FROM project_assignments WHERE project_id='proj-b' AND user_id='e4'"), null);
  assert.equal(await db.one("SELECT 1 FROM account_assignments WHERE account_id='acc-b' AND user_id='e4'"), null);
  // Everything else for e4 is preserved
  assert.ok(await db.one("SELECT 1 FROM project_assignments WHERE project_id='proj-a' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM wz_roles WHERE project_id='proj-a' AND user_id='e4' AND role='Lead'"));
  assert.ok(await db.one("SELECT 1 FROM account_assignments WHERE account_id='acc-a' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM task_entries WHERE id='task-a1' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM time_entries WHERE id='time-b-run' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM payment_invoices WHERE id='inv-1' AND user_id='e4'"));
  assert.ok(await db.one("SELECT 1 FROM wz_direct_assignment_history WHERE project_id='proj-b' AND user_id='e4' AND outcome='removed'"));
  assert.ok(await db.one("SELECT 1 FROM audit_log WHERE entity='projects' AND entity_id='proj-b' AND action='direct_assignment_removed'"));
});
