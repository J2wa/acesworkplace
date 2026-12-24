import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const ORIGIN = 'http://localhost:3000';
const CAREERS_TO_WZ_TOKEN = 'test-det-careers-to-wz-token-1234567890';
const WZ_TO_CAREERS_TOKEN = 'test-det-wz-to-careers-token-1234567890';

type MockCareersApplicant = {
  applicantId: string;
  fullName: string;
  email: string;
  appliedRole: string;
  applicationId: string;
  applicationStatus: string;
  submittedAt: string;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  banned: boolean;
  consent: {
    state: string;
    current: boolean;
    privacyNoticeVersion: string | null;
    decidedAt: string | null;
    withdrawnAt: string | null;
  };
  availability: {
    timeZone: string;
    availableHoursPerWeek: number;
    confirmedAt: string;
    vetting: string;
    skills: string[];
    languages: string[];
  };
  ambiguousIdentity: boolean;
  onboarding: null;
  blockers: string[];
  eligibleForOnboarding: boolean;
};

async function startMockCareersServer() {
  const nowIso = new Date().toISOString();
  const baseConsent = {
    state: 'opted_in',
    current: true,
    privacyNoticeVersion: '2026-12-careers-v1',
    decidedAt: nowIso,
    withdrawnAt: null,
  };
  const baseAvail = {
    timeZone: 'Asia/Manila',
    availableHoursPerWeek: 20,
    confirmedAt: nowIso,
    vetting: 'passed',
    skills: ['qa'],
    languages: ['en'],
  };

  const applicants = new Map<string, MockCareersApplicant>([
    [
      'cand-brand-new',
      {
        applicantId: 'cand-brand-new',
        fullName: 'Brand New Candidate',
        email: 'brand.new@example.test',
        appliedRole: 'QA Reviewer',
        applicationId: 'app-brand-new',
        applicationStatus: 'shortlisted',
        submittedAt: nowIso,
        emailVerified: true,
        emailVerifiedAt: nowIso,
        banned: false,
        consent: baseConsent,
        availability: baseAvail,
        ambiguousIdentity: false,
        onboarding: null,
        blockers: [],
        eligibleForOnboarding: true,
      },
    ],
    [
      'cand-unlinked',
      {
        applicantId: 'cand-unlinked',
        fullName: 'Returning Employee',
        email: '  RETURNING@Example.Test ',
        appliedRole: 'Senior Annotator',
        applicationId: 'app-returning-2',
        applicationStatus: 'shortlisted',
        submittedAt: nowIso,
        emailVerified: true,
        emailVerifiedAt: nowIso,
        banned: false,
        consent: baseConsent,
        availability: baseAvail,
        ambiguousIdentity: false,
        onboarding: null,
        blockers: [],
        eligibleForOnboarding: true,
      },
    ],
    [
      'cand-unverified-link',
      {
        applicantId: 'cand-unverified-link',
        fullName: 'Unverified Email Candidate',
        email: 'unverified.emp@example.test',
        appliedRole: 'Annotator',
        applicationId: 'app-unverified',
        applicationStatus: 'shortlisted',
        submittedAt: nowIso,
        emailVerified: false,
        emailVerifiedAt: null,
        banned: false,
        consent: baseConsent,
        availability: baseAvail,
        ambiguousIdentity: false,
        onboarding: null,
        blockers: ['email_unverified_needs_proof'],
        eligibleForOnboarding: true,
      },
    ],
    [
      'cand-banned',
      {
        applicantId: 'cand-banned',
        fullName: 'Banned Candidate',
        email: 'banned.emp@example.test',
        appliedRole: 'Annotator',
        applicationId: 'app-banned',
        applicationStatus: 'shortlisted',
        submittedAt: nowIso,
        emailVerified: true,
        emailVerifiedAt: nowIso,
        banned: true,
        consent: baseConsent,
        availability: baseAvail,
        ambiguousIdentity: false,
        onboarding: null,
        blockers: ['account_banned'],
        eligibleForOnboarding: false,
      },
    ],
    [
      'cand-bench-link',
      {
        applicantId: 'cand-bench-link',
        fullName: 'Bench Match',
        email: 'bench.match@example.test',
        appliedRole: 'QA',
        applicationId: 'app-bench',
        applicationStatus: 'reviewing', // NOT shortlisted: identity link must still work from Talent Bench
        submittedAt: nowIso,
        emailVerified: true,
        emailVerifiedAt: nowIso,
        banned: false,
        consent: baseConsent,
        availability: baseAvail,
        ambiguousIdentity: false,
        onboarding: null,
        blockers: ['not_shortlisted'],
        eligibleForOnboarding: false,
      },
    ],
  ]);

  const receivedEvents: Array<Record<string, unknown>> = [];
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (
      req.headers['x-aces-service'] !== 'workzone' ||
      req.headers.authorization !== `Bearer ${WZ_TO_CAREERS_TOKEN}`
    ) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/v1/workzone/recruitment/applicants/')) {
      const id = decodeURIComponent(url.pathname.split('/').pop() || '');
      const rec = applicants.get(id);
      if (!rec) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'Not found' }));
        return;
      }
      res.end(JSON.stringify({ applicant: rec }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/v1/workzone/recruitment/events') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      receivedEvents.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      res.end(JSON.stringify({ ok: true, status: 'applied' }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    applicants,
    receivedEvents,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Workzone account detection covers all 6 statuses, S2S auth, safe linking, concurrent onboarding, and employee record preservation', async () => {
  const careers = await startMockCareersServer();
  const dir = mkdtempSync(join(tmpdir(), 'wz-det-'));
  const dbUrl = `file:${join(dir, 'workhub.db')}`;
  execFileSync('node', ['scripts/migrate.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, TURSO_DATABASE_URL: dbUrl },
  });

  const saved = { ...process.env };
  process.env.TURSO_DATABASE_URL = dbUrl;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  process.env.APP_URL = ORIGIN;
  process.env.CAREERS_ORIGIN = careers.origin;
  process.env.CAREERS_WORKZONE_SERVICE_TOKEN = WZ_TO_CAREERS_TOKEN;
  process.env.WORKZONE_CAREERS_SERVICE_TOKEN = CAREERS_TO_WZ_TOKEN;
  process.env.WORKZONE_UNIFIED_RECRUITMENT_ENABLED = 'false';
  process.env.WORKZONE_ONBOARDING_MAIL_MODE = 'mock';

  const { getClient } = await import('../lib/database');
  const { handle } = await import('../lib/api');
  const { checkPassword, hashPassword, sha, token } = await import('../lib/auth');
  const { ensureUnifiedSchema } = await import('../lib/unified-schema');
  await ensureUnifiedSchema();

  const client = getClient();
  const adminPw = await hashPassword('AdminPass!12345');
  const existingEmpPw = await hashPassword('KeepMyPass!12345');
  const now = Date.now();

  await client.batch(
    [
      // Admin & Owner
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('admin-1','Admin User','admin@example.test',?,'ADMIN',1,?)`,
        args: [adminPw, now],
      },
      // Active verified employee with project, Lead role, signed contract, task, time, timesheet
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-active','Active Verified','active.emp@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      { sql: `INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-active','emp-active','admin-1',0)`, args: [] },
      // Pending onboarding employee
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-pending','Pending Person','pending.emp@example.test',NULL,'EMPLOYEE',1,?)`,
        args: [now],
      },
      { sql: `INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-pending','emp-pending','admin-1',1)`, args: [] },
      {
        sql: `INSERT INTO wz_recruitment_onboardings(
          id,applicant_id,application_id,workzone_user_id,identity_resolution,status,status_reason,
          target_project_id,target_project_name,target_project_role,consent_verified,
          applicant_email,applicant_name,invited_by,sync_sequence,created_at,updated_at
        ) VALUES('ob-pending-1','cand-pending','app-pending','emp-pending','new_pending_account','onboarding_invited','Awaiting proof',NULL,NULL,NULL,1,'pending.emp@example.test','Pending Person','admin-1',1,?,?)`,
        args: [now, now],
      },
      // Inactive / deactivated employee
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-inactive','Inactive User','inactive.emp@example.test',?,'EMPLOYEE',0,?)`,
        args: [existingEmpPw, now],
      },
      { sql: `INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-inactive','emp-inactive','admin-1',0)`, args: [] },
      // Deleted employee
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-deleted','Deleted User','deleted.emp@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      { sql: `INSERT INTO deleted_records(entity,entity_id,deleted_at,deleted_by,previous_state) VALUES('users','emp-deleted',?,'admin-1','{}')`, args: [now] },
      // Exited employee
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-exited','Exited User','exited.emp@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      { sql: `INSERT INTO p5_exit(employee,id,decided_by,created) VALUES('emp-exited','exit-1','admin-1',?)`, args: [now] },
      // Unlinked returning employee with existing password, signed contract, project, role, work history
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-returning','Returning Employee','returning@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      { sql: `INSERT INTO user_onboarding(user_id,require_password_change) VALUES('emp-returning',0)`, args: [] },
      // Unlinked employee for Talent Bench (non-shortlisted) link test
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-bench','Bench Match','bench.match@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      // Unverified email unlinked employee
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-unverified','Unverified Email Candidate','unverified.emp@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      // Banned applicant unlinked employee
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-banned','Banned Candidate','banned.emp@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      // Unapproved p5_people binding
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-unapproved-link','Unapproved Link','unapproved.link@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      { sql: `INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-unapproved-link','emp-unapproved-link',NULL,0)`, args: [] },
      // Duplicate normalized emails (ambiguous)
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-dup-1','Dup One','dup@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      {
        sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-dup-2','Dup Two','DUP@example.test',?,'EMPLOYEE',1,?)`,
        args: [existingEmpPw, now],
      },
      // Projects, roles, contract template, signed contract, and work history
      {
        sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-existing','Existing Project','Desc','active',10,20000,'#0a3594','WORKING_HOUR','')`,
        args: [],
      },
      {
        sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-new','Second Project','Desc','active',10,25000,'#2f7bff','WORKING_HOUR','')`,
        args: [],
      },
      {
        sql: `INSERT INTO accounts(id,project_id,name,active) VALUES('acct-1','proj-existing','Account 1',1)`,
        args: [],
      },
      { sql: `INSERT INTO project_assignments(project_id,user_id) VALUES('proj-existing','emp-active'),('proj-existing','emp-returning')`, args: [] },
      { sql: `INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES('proj-existing','emp-active','Contributor',0),('proj-existing','emp-returning','Lead',1)`, args: [] },
      {
        sql: `INSERT INTO contract_templates(id,title,pdf_base64,sha256,created_by,created_at) VALUES('tpl-nda','NDA','JVBERi0=','sha-nda','admin-1',?)`,
        args: [now],
      },
      {
        sql: `INSERT INTO contract_assignments(id,template_id,user_id,assigned_at) VALUES('ca-ret-1','tpl-nda','emp-returning',?)`,
        args: [now],
      },
      {
        sql: `INSERT INTO contract_signatures(assignment_id,signer_name,signer_email,address,method,consent,signed_at,document_sha256,pdf_base64) VALUES('ca-ret-1','Returning Employee','returning@example.test','Manila','typed','I agree',?,'sha-nda','JVBERi0=')`,
        args: [now],
      },
      {
        sql: `INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,version,created_at,updated_at) VALUES('task-hist-1','2026-12-01','proj-existing','acct-1','emp-returning','vid-001',1800,'APPROVED','Historic task',1,?,?)`,
        args: [now, now],
      },
      {
        sql: `INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at) VALUES('time-hist-1','proj-existing','emp-returning','task-hist-1',?,?,20000,'manual','Historic log',?)`,
        args: [now - 3600_000, now, now],
      },
      {
        sql: `INSERT INTO timesheets(id,user_id,week_start,start_ms,end_ms,status,comment,reviewed_by,updated_at) VALUES('ts-hist-1','emp-returning','2026-11-30',?,?,'APPROVED','Historic sheet','admin-1',?)`,
        args: [now - 7 * 86400_000, now, now],
      },
    ],
    'write',
  );

  async function adminCookie() {
    const raw = token();
    await client.execute({
      sql: 'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
      args: [await sha(raw), 'admin-1', Date.now(), Date.now() + 3600_000],
    });
    return `aces_session=${raw}`;
  }

  async function callSvc(path: string, body: unknown, opts: { auth?: string; service?: string; origin?: string | null; actor?: string } = {}) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-aces-service': opts.service ?? 'careers',
      'x-aces-actor-id': opts.actor ?? 'careers-admin-1',
      Authorization: opts.auth ?? `Bearer ${CAREERS_TO_WZ_TOKEN}`,
    };
    if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    const res = await handle(
      new Request(`${ORIGIN}/api/${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    );
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  try {
    // 1. Flag OFF -> 404
    const offRes = await callSvc('v1/recruitment/account-status/batch', {
      source: 'applications',
      items: [{ key: 'k1', applicantId: 'cand-brand-new', email: 'brand.new@example.test' }],
    });
    assert.equal(offRes.status, 404);

    process.env.WORKZONE_UNIFIED_RECRUITMENT_ENABLED = 'true';

    // 2. Auth & origin fail-closed
    assert.equal(
      (await callSvc('v1/recruitment/account-status/batch', { items: [{ key: 'k1', email: 'a@example.test' }] }, { auth: 'Bearer bad' })).status,
      401,
    );
    assert.equal(
      (await callSvc('v1/recruitment/account-status/batch', { items: [{ key: 'k1', email: 'a@example.test' }] }, { service: 'leads' })).status,
      403,
    );
    assert.equal(
      (await callSvc('v1/recruitment/account-status/batch', { items: [{ key: 'k1', email: 'a@example.test' }] }, { origin: 'https://evil.example' })).status,
      403,
    );

    // 3. Batch detection covering ALL 6 canonical statuses & edge cases
    const batchRes = await callSvc('v1/recruitment/account-status/batch', {
      mode: 'batch',
      source: 'applications',
      items: [
        { key: 'new', applicantId: 'cand-brand-new', email: 'brand.new@example.test' },
        { key: 'contact-new', email: 'nobody.here@example.test' },
        { key: 'active', applicantId: 'cand-active', email: 'active.emp@example.test' },
        { key: 'pending', applicantId: 'cand-pending', email: 'pending.emp@example.test' },
        { key: 'inactive', applicantId: 'cand-inactive', email: 'inactive.emp@example.test' },
        { key: 'deleted', email: 'deleted.emp@example.test' },
        { key: 'exited', email: 'exited.emp@example.test' },
        { key: 'unlinked', applicantId: 'cand-unlinked', email: '  RETURNING@Example.Test ' },
        { key: 'unapproved', applicantId: 'cand-unapproved-link', email: 'unapproved.link@example.test' },
        { key: 'contact-unlinked', email: 'Returning@Example.Test' },
        { key: 'dup', email: 'dup@example.test' },
        { key: 'admin', email: 'admin@example.test' },
        { key: 'reserved', email: 'owner@example.test' },
        { key: 'careers-ambig', applicantId: 'cand-brand-new', email: 'brand.new@example.test', careersAmbiguousIdentity: true },
        { key: 'mismatch', applicantId: 'cand-active', email: 'different@example.test' },
        { key: 'wrong-bound', applicantId: 'someone-else', email: 'active.emp@example.test' },
      ],
    });
    assert.equal(batchRes.status, 200);
    const byKey = new Map<string, Record<string, unknown>>(
      batchRes.data.items.map((i: Record<string, unknown>) => [String(i.key), i]),
    );

    // Check zero sensitive fields leaked
    const serialized = JSON.stringify(batchRes.data);
    assert.equal(serialized.includes('password_hash'), false);
    assert.equal(serialized.includes('google_sub'), false);
    assert.equal(serialized.includes('KeepMyPass'), false);

    assert.equal(byKey.get('new')?.status, 'no_existing_account');
    assert.equal(byKey.get('new')?.canOnboardNew, true);
    assert.equal(byKey.get('contact-new')?.status, 'no_existing_account');

    assert.equal(byKey.get('active')?.status, 'existing_active_account');
    assert.equal(byKey.get('active')?.verifiedBinding, true);
    const activeWz = byKey.get('active')?.workzoneAccount as Record<string, unknown>;
    assert.equal(activeWz.assignedProjectCount, 1);

    assert.equal(byKey.get('pending')?.status, 'pending_onboarding');
    assert.equal(byKey.get('pending')?.canOnboardNew, false);

    assert.equal(byKey.get('inactive')?.status, 'inactive_account');
    assert.equal(byKey.get('deleted')?.status, 'inactive_account');
    assert.equal(byKey.get('exited')?.status, 'inactive_account');

    // Unlinked match MUST NOT expose assignedProjects or contract counts before binding!
    assert.equal(byKey.get('unlinked')?.status, 'existing_requires_binding');
    assert.equal(byKey.get('unlinked')?.verifiedBinding, false);
    const unlinkedWz = byKey.get('unlinked')?.workzoneAccount as Record<string, unknown>;
    assert.equal(unlinkedWz.linkReviewEligible, true);
    assert.equal(unlinkedWz.assignedProjectCount, 0);
    assert.deepEqual(unlinkedWz.assignedProjects, []);
    assert.equal(unlinkedWz.signedContractCount, 0);

    assert.equal(byKey.get('unapproved')?.status, 'existing_requires_binding');
    assert.equal((byKey.get('unapproved')?.workzoneAccount as Record<string, unknown>).linkReviewEligible, false);
    assert.equal(byKey.get('contact-unlinked')?.status, 'existing_requires_binding');
    assert.equal((byKey.get('contact-unlinked')?.workzoneAccount as Record<string, unknown>).linkReviewEligible, false);

    // Ambiguous / admin / reserved / mismatch / wrong-bound
    for (const k of ['dup', 'admin', 'reserved', 'careers-ambig', 'mismatch', 'wrong-bound']) {
      assert.equal(byKey.get(k)?.status, 'ambiguous_or_unavailable', `Expected ${k} to be ambiguous_or_unavailable`);
      assert.equal(byKey.get(k)?.canOnboardNew, false);
    }
    // Admin & reserved MUST NOT expose workzoneAccount
    assert.equal(byKey.get('admin')?.workzoneAccount, null);
    assert.equal(byKey.get('reserved')?.workzoneAccount, null);

    // 4. Verified identity binding via S2S endpoint
    // Reject unverified email, banned, confirmed: false, wrong name
    assert.equal(
      (await callSvc('v1/recruitment/link-employee', {
        applicantId: 'cand-unverified-link',
        employeeId: 'emp-unverified',
        applicantName: 'Unverified Email Candidate',
        employeeName: 'Unverified Email Candidate',
        email: 'unverified.emp@example.test',
        confirmed: true,
      })).status,
      409,
    );
    assert.equal(
      (await callSvc('v1/recruitment/link-employee', {
        applicantId: 'cand-banned',
        employeeId: 'emp-banned',
        applicantName: 'Banned Candidate',
        employeeName: 'Banned Candidate',
        email: 'banned.emp@example.test',
        confirmed: true,
      })).status,
      409,
    );
    assert.equal(
      (await callSvc('v1/recruitment/link-employee', {
        applicantId: 'cand-unlinked',
        employeeId: 'emp-returning',
        applicantName: 'Returning Employee',
        employeeName: 'Returning Employee',
        email: 'returning@example.test',
        confirmed: false,
      })).status,
      400,
    );
    // Talent Bench non-shortlisted candidate CAN link verified identity
    const benchLinkRes = await callSvc('v1/recruitment/link-employee', {
      applicantId: 'cand-bench-link',
      employeeId: 'emp-bench',
      applicantName: 'Bench Match',
      employeeName: 'Bench Match',
      email: 'bench.match@example.test',
      confirmed: true,
    });
    assert.equal(benchLinkRes.status, 200);

    // Link returning employee (mixed-case email input normalized)
    const linkRes = await callSvc('v1/recruitment/link-employee', {
      applicantId: 'cand-unlinked',
      employeeId: 'emp-returning',
      applicantName: 'Returning Employee',
      employeeName: 'Returning Employee',
      email: 'RETURNING@EXAMPLE.TEST',
      confirmed: true,
    });
    assert.equal(linkRes.status, 200);
    // Duplicate link attempt rejected with 409
    assert.equal(
      (await callSvc('v1/recruitment/link-employee', {
        applicantId: 'cand-unlinked',
        employeeId: 'emp-returning',
        applicantName: 'Returning Employee',
        employeeName: 'Returning Employee',
        email: 'returning@example.test',
        confirmed: true,
      })).status,
      409,
    );

    // Re-checking returning employee now reports existing_active_account WITH projects & contracts!
    const refreshed = await callSvc('v1/recruitment/account-status/batch', {
      mode: 'manual',
      source: 'applications',
      items: [{ key: 'ret', applicantId: 'cand-unlinked', email: 'returning@example.test' }],
    });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.data.items[0].status, 'existing_active_account');
    assert.equal(refreshed.data.items[0].verifiedBinding, true);
    assert.equal(refreshed.data.items[0].workzoneAccount.assignedProjectCount, 1);
    assert.equal(refreshed.data.items[0].workzoneAccount.assignedProjects[0].role, 'Lead');
    assert.equal(refreshed.data.items[0].workzoneAccount.signedContractCount, 1);
    assert.equal(refreshed.data.items[0].workzoneAccount.unsignedContractCount, 0);

    // 5. Additional project onboarding preserves existing employee password, contracts, projects, roles, and history!
    const prevRet = await callSvc('v1/recruitment/onboard/preview', {
      applicantIds: ['cand-unlinked'],
      targetProjectId: 'proj-new',
      targetProjectRole: 'QA',
      applicationMap: { 'cand-unlinked': 'app-returning-2' },
    });
    assert.equal(prevRet.status, 200);
    assert.equal(prevRet.data.eligibleCount, 1);
    assert.equal(prevRet.data.items[0].reuseVerified, true);

    const confRet = await callSvc('v1/recruitment/onboard/confirm', {
      applicantIds: ['cand-unlinked'],
      targetProjectId: 'proj-new',
      targetProjectRole: 'QA',
      previewHash: prevRet.data.previewHash,
      confirmed: true,
      applicationMap: { 'cand-unlinked': 'app-returning-2' },
    });
    assert.equal(confRet.status, 200);
    assert.equal(confRet.data.employeeReviews, 1);
    assert.equal(confRet.data.invited, 0); // NO invitation sent to existing employee!
    const retObId = confRet.data.results[0].onboardingId;

    const cookie = await adminCookie();
    const actRet = await handle(
      new Request(`${ORIGIN}/api/recruitment/onboard/activate`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ onboardingId: retObId }),
      }),
    );
    assert.equal(actRet.status, 200);

    // Verify all existing records preserved 100% intact
    const retUser = (await client.execute({ sql: `SELECT password_hash, role, active FROM users WHERE id='emp-returning'` })).rows[0];
    assert.equal(await checkPassword('KeepMyPass!12345', String(retUser.password_hash)), true);
    assert.equal(retUser.role, 'EMPLOYEE');
    assert.equal(Number(retUser.active), 1);

    const assignments = (await client.execute(`SELECT project_id FROM project_assignments WHERE user_id='emp-returning' ORDER BY project_id`)).rows.map((r) => String(r.project_id));
    assert.deepEqual(assignments, ['proj-existing', 'proj-new']);
    const existingRole = (await client.execute(`SELECT role, can_approve FROM wz_roles WHERE project_id='proj-existing' AND user_id='emp-returning'`)).rows[0];
    assert.equal(existingRole.role, 'Lead');
    assert.equal(Number(existingRole.can_approve), 1);
    assert.equal((await client.execute(`SELECT 1 FROM contract_signatures WHERE assignment_id='ca-ret-1'`)).rows.length, 1);
    assert.equal((await client.execute(`SELECT 1 FROM task_entries WHERE id='task-hist-1'`)).rows.length, 1);
    assert.equal((await client.execute(`SELECT 1 FROM time_entries WHERE id='time-hist-1'`)).rows.length, 1);
    assert.equal((await client.execute(`SELECT 1 FROM timesheets WHERE id='ts-hist-1'`)).rows.length, 1);

    // 6. Concurrent onboarding for brand-new applicant creates AT MOST ONE account, onboarding, and mail row!
    const prevNew = await callSvc('v1/recruitment/onboard/preview', {
      applicantIds: ['cand-brand-new'],
      targetProjectId: 'proj-new',
      targetProjectRole: 'Contributor',
      applicationMap: { 'cand-brand-new': 'app-brand-new' },
    });
    assert.equal(prevNew.status, 200);
    assert.equal(prevNew.data.eligibleCount, 1);

    const payload = {
      applicantIds: ['cand-brand-new'],
      targetProjectId: 'proj-new',
      targetProjectRole: 'Contributor',
      previewHash: prevNew.data.previewHash,
      confirmed: true,
      applicationMap: { 'cand-brand-new': 'app-brand-new' },
    };
    const [r1, r2] = await Promise.all([
      callSvc('v1/recruitment/onboard/confirm', payload),
      callSvc('v1/recruitment/onboard/confirm', payload),
    ]);
    const invitedTotal =
      (r1.status === 200 ? Number(r1.data.invited ?? 0) : 0) +
      (r2.status === 200 ? Number(r2.data.invited ?? 0) : 0);
    assert.equal(invitedTotal, 1);
    for (const res of [r1, r2]) {
      assert.ok(
        res.status === 200 || res.status === 409,
        `Unexpected concurrent status ${res.status}`,
      );
    }

    assert.equal(
      (await client.execute(`SELECT count(*) AS n FROM users WHERE lower(trim(email))='brand.new@example.test'`)).rows[0].n,
      1,
    );
    assert.equal(
      (await client.execute(`SELECT count(*) AS n FROM wz_recruitment_onboardings WHERE applicant_id='cand-brand-new'`)).rows[0].n,
      1,
    );
    assert.equal(
      (await client.execute(`SELECT count(*) AS n FROM wz_onboarding_mail_outbox WHERE recipient_email='brand.new@example.test'`)).rows[0].n,
      1,
    );

    // 7. Audit log integrity: records detection, link approval, project review, and invitation with NO raw emails/passwords/tokens
    const auditRows = (await client.execute(`SELECT action, after_json FROM audit_log`)).rows;
    const actions = new Set(auditRows.map((r) => String(r.action)));
    assert.ok(actions.has('account_status_batch_checked'));
    assert.ok(actions.has('employee_link_approved'));
    assert.ok(actions.has('employee_direct_assigned') || actions.has('employee_project_review'));
    assert.ok(actions.has('onboarding_invited'));

    const auditDump = JSON.stringify(auditRows);
    assert.equal(auditDump.includes('KeepMyPass'), false);
    assert.equal(auditDump.includes('brand.new@example.test'), false);
    assert.equal(auditDump.includes('returning@example.test'), false);
  } finally {
    client.close();
    await careers.close();
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
    rmSync(dir, { recursive: true, force: true });
  }
});
