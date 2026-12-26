import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';

const ORIGIN = 'http://localhost:3000';
const CAREERS_TO_WZ_TOKEN = 'test-wz-careers-service-token-1234567890';
const WZ_TO_CAREERS_TOKEN = 'test-careers-wz-service-token-1234567890';

type MockApplicant = {
  portalApplication?: boolean;
  onboardingConsent?: 'current' | 'missing' | 'withdrawn';
  applications?: { applicationId: string; status: string; portalApplication?: boolean; onboardingConsent: string }[];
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
  const applicants = new Map<string, MockApplicant>([
    [
      'cand-new',
      {
        applicantId: 'cand-new',
        fullName: 'New Candidate',
        email: 'new.cand@example.test',
        appliedRole: 'Audio Annotator',
        applicationId: 'app-new',
        applicationStatus: 'shortlisted',
        submittedAt: nowIso,
        emailVerified: false,
        emailVerifiedAt: null,
        banned: false,
        consent: {
          state: 'opted_in',
          current: true,
          privacyNoticeVersion: '2026-12-careers-v1',
          decidedAt: nowIso,
          withdrawnAt: null,
        },
        availability: {
          timeZone: 'Asia/Manila',
          availableHoursPerWeek: 25,
          confirmedAt: nowIso,
          vetting: 'passed',
          skills: ['audio'],
          languages: ['en'],
        },
        ambiguousIdentity: false,
        onboarding: null,
        blockers: ['email_unverified_needs_proof'],
        eligibleForOnboarding: true,
      },
    ],
    [
      'cand-existing',
      {
        applicantId: 'cand-existing',
        fullName: 'Existing Verified',
        email: 'existing@example.test',
        appliedRole: 'QA Reviewer',
        applicationId: 'app-existing',
        applicationStatus: 'shortlisted',
        submittedAt: nowIso,
        emailVerified: false,
        emailVerifiedAt: null,
        banned: false,
        consent: {
          state: 'opted_in',
          current: true,
          privacyNoticeVersion: '2026-12-careers-v1',
          decidedAt: nowIso,
          withdrawnAt: null,
        },
        availability: {
          timeZone: 'Asia/Manila',
          availableHoursPerWeek: 20,
          confirmedAt: nowIso,
          vetting: 'passed',
          skills: ['qa'],
          languages: ['en'],
        },
        ambiguousIdentity: false,
        onboarding: null,
        blockers: [],
        eligibleForOnboarding: true,
      },
    ],
    [
      'cand-conflict',
      {
        applicantId: 'cand-conflict',
        fullName: 'Email Conflict',
        email: 'unlinked@example.test',
        appliedRole: 'Annotator',
        applicationId: 'app-conflict',
        applicationStatus: 'shortlisted',
        submittedAt: nowIso,
        emailVerified: true,
        emailVerifiedAt: nowIso,
        banned: false,
        consent: {
          state: 'opted_in',
          current: true,
          privacyNoticeVersion: '2026-12-careers-v1',
          decidedAt: nowIso,
          withdrawnAt: null,
        },
        availability: {
          timeZone: 'Asia/Manila',
          availableHoursPerWeek: 15,
          confirmedAt: nowIso,
          vetting: 'pending',
          skills: ['text'],
          languages: ['en'],
        },
        ambiguousIdentity: false,
        onboarding: null,
        blockers: [],
        eligibleForOnboarding: true,
      },
    ],
  ]);

  const receivedEvents: Array<Record<string, unknown>> = [];
  let failEvents = false;

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-aces-service'] !== 'workzone' || req.headers.authorization !== `Bearer ${WZ_TO_CAREERS_TOKEN}`) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/v1/workzone/recruitment/applicants') {
      const items = [...applicants.values()];
      res.end(JSON.stringify({ total: items.length, page: 1, limit: 25, items }));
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
      if (failEvents) {
        res.statusCode = 503;
        res.end(JSON.stringify({ error: 'Temporary Careers outage' }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      receivedEvents.push(body);
      res.end(JSON.stringify({ ok: true, status: 'applied' }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not found' }));
  };

  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const origin = `http://127.0.0.1:${addr.port}`;

  return {
    origin,
    applicants,
    receivedEvents,
    setFailEvents(flag: boolean) {
      failEvents = flag;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Unified recruitment onboarding enforces roles, identity binding, email proof, contracts, recovery, and activation gates', async () => {
  const careers = await startMockCareersServer();
  const dir = mkdtempSync(join(tmpdir(), 'wz-recruit-'));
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
  const pw = await hashPassword('ExistingPass!1234');
  const now = Date.now();

  await client.batch(
    [
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('admin-1','Admin','admin@example.test',?,'ADMIN',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-existing','Existing Verified','existing@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-unlinked','Unlinked Email','unlinked@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO user_onboarding VALUES('emp-existing',0),('emp-unlinked',0)`, args: [] },
      { sql: `INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-existing','emp-existing','admin-1',0)`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-target','Target Project','Desc','active',10,20000,'#2563eb','WORKING_HOUR','')`, args: [] },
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

  async function call(path: string, method: string, cookie: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const req = new Request(`${ORIGIN}/api/${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await handle(req);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  try {
    const adminCookie = await cookieFor('admin-1');
    const empCookie = await cookieFor('emp-existing');

    // 1. Flag off -> 404
    assert.equal((await call('recruitment/applicants', 'GET', adminCookie)).status, 404);

    // Enable flag
    process.env.WORKZONE_UNIFIED_RECRUITMENT_ENABLED = 'true';

    // 2. Participant & guest denied
    assert.equal((await call('recruitment/applicants', 'GET', '')).status, 401);
    assert.equal((await call('recruitment/applicants', 'GET', empCookie)).status, 403);
    assert.equal((await call('recruitment/onboardings', 'GET', empCookie)).status, 403);

    // 3. Admin lists applicants — email-only match is conflict_ambiguous, NOT auto-linked!
    const listRes = await call('recruitment/applicants', 'GET', adminCookie);
    assert.equal(listRes.status, 200);
    const byId = new Map<string, Record<string, unknown>>(
      listRes.data.items.map((i: Record<string, unknown>) => [String(i.applicantId), i]),
    );
    assert.equal(byId.get('cand-new')?.workzoneResolution, 'new_pending_account');
    assert.equal(byId.get('cand-existing')?.workzoneResolution, 'existing_verified_link');
    assert.equal(byId.get('cand-conflict')?.workzoneResolution, 'conflict_ambiguous');

    // A non-subscriber can consent to one application without authorizing any other.
    const scopedApplicant = careers.applicants.get('cand-new')!;
    scopedApplicant.consent = { state: 'not_opted_in', current: false, privacyNoticeVersion: null, decidedAt: null, withdrawnAt: null };
    scopedApplicant.onboardingConsent = 'missing';
    scopedApplicant.applications = [{ applicationId: 'other', status: 'shortlisted', onboardingConsent: 'current' }];
    const scope = { applicantIds: ['cand-new'], targetProjectId: 'proj-target', targetProjectRole: 'Contributor' };
    const check = (applicationId: string) => call('recruitment/onboard/preview', 'POST', adminCookie, {
      ...scope, applicationMap: { 'cand-new': applicationId },
    });
    assert.equal((await check('app-new')).data.eligibleCount, 0);
    assert.equal((await check('other')).data.eligibleCount, 1);
    scopedApplicant.onboardingConsent = 'current';
    scopedApplicant.applications[0].onboardingConsent = 'withdrawn';
    assert.equal((await check('other')).data.eligibleCount, 0);
    const approved = await check('app-new');
    assert.equal(approved.data.eligibleCount, 1);
    scopedApplicant.onboardingConsent = 'withdrawn';
    assert.equal((await call('recruitment/onboard/confirm', 'POST', adminCookie, {
      ...scope, previewHash: approved.data.previewHash, confirmed: true,
    })).status, 409);
    scopedApplicant.onboardingConsent = 'current';

    // Only the selected application can supply the admin onboarding basis.
    scopedApplicant.onboardingConsent = 'missing';
    scopedApplicant.applications[0].portalApplication = true;
    scopedApplicant.applications[0].status = 'submitted';
    assert.equal((await check('other')).data.eligibleCount, 1);
    assert.equal((await check('app-new')).data.eligibleCount, 0);
    assert.equal((await check('wrong-owner')).status, 409);
    scopedApplicant.portalApplication = true;
    scopedApplicant.applications[0].portalApplication = false;
    assert.equal((await check('other')).data.eligibleCount, 0);
    scopedApplicant.consent.state = 'withdrawn';
    for (const status of ['reviewing', 'shortlisted', 'not_selected', 'hired', 'submitted']) {
      scopedApplicant.applicationStatus = status;
      const preview = await check('app-new');
      assert.equal(preview.data.eligibleCount, 1);
      assert.equal(preview.data.items[0].portalApplication, true);
      assert.equal(preview.data.items[0].consentCurrent, false);
    }
    scopedApplicant.banned = true;
    assert.equal((await check('app-new')).data.eligibleCount, 0);
    scopedApplicant.banned = false;

    // 4. Preview & confirm batch for cand-new, cand-existing, cand-conflict (simulating Careers sync failure first!)
    careers.setFailEvents(true);
    const previewRes = await call('recruitment/onboard/preview', 'POST', adminCookie, {
      applicantIds: ['cand-new', 'cand-existing', 'cand-conflict'],
      targetProjectId: 'proj-target',
      targetProjectRole: 'Contributor',
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.data.eligibleCount, 2);
    assert.equal(previewRes.data.blockedCount, 1);

    process.env.VERCEL_ENV = 'production';
    try {
      const paused = await call('recruitment/onboard/confirm', 'POST', adminCookie, {
        applicantIds: ['cand-new', 'cand-existing', 'cand-conflict'],
        targetProjectId: 'proj-target',
        targetProjectRole: 'Contributor',
        previewHash: previewRes.data.previewHash,
        confirmed: true,
      });
      assert.equal(paused.status, 409);
      assert.equal((await client.execute('SELECT id FROM wz_recruitment_onboardings')).rows.length, 0);
    } finally {
      delete process.env.VERCEL_ENV;
    }

    const confirmRes = await call('recruitment/onboard/confirm', 'POST', adminCookie, {
      applicantIds: ['cand-new', 'cand-existing', 'cand-conflict'],
      targetProjectId: 'proj-target',
      targetProjectRole: 'Contributor',
      previewHash: previewRes.data.previewHash,
      confirmed: true,
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.data.invited, 2);
    assert.equal(confirmRes.data.sync.failed >= 2, true);

    const newItem = confirmRes.data.results.find((r: { applicantId: string }) => r.applicantId === 'cand-new');
    const existingItem = confirmRes.data.results.find((r: { applicantId: string }) => r.applicantId === 'cand-existing');
    assert.ok(newItem.mockLink);
    assert.ok(existingItem.mockLink);
    assert.equal(existingItem.workzoneUserId, 'emp-existing'); // No duplicate account!

    // No premature project assignment!
    const preAssign = await client.execute(
      `SELECT count(*) AS n FROM project_assignments WHERE project_id='proj-target'`,
    );
    assert.equal(Number(preAssign.rows[0].n), 0);

    // No raw token in audit_log!
    const newToken = new URL(newItem.mockLink).hash.slice(1);
    const auditText = JSON.stringify((await client.execute('SELECT * FROM audit_log')).rows);
    assert.equal(auditText.includes(newToken), false);

    // Duplicate onboarding request blocked
    const dupPreview = await call('recruitment/onboard/preview', 'POST', adminCookie, {
      applicantIds: ['cand-new'],
      targetProjectId: 'proj-target',
    });
    assert.equal(dupPreview.data.eligibleCount, 0);
    assert.ok(dupPreview.data.items[0].blockers.includes('duplicate_active_onboarding'));

    // Recover failed Careers sync events via reconcile
    careers.setFailEvents(false);
    const recRes = await call('recruitment/onboard/reconcile', 'POST', adminCookie, {});
    assert.equal(recRes.status, 200);
    assert.ok(recRes.data.sync.delivered >= 2);

    // Existing account credentials preserved untouched
    const existingUser = (
      await client.execute({ sql: 'SELECT password_hash FROM users WHERE id=?', args: ['emp-existing'] })
    ).rows[0];
    assert.equal(await checkPassword('ExistingPass!1234', String(existingUser.password_hash)), true);

    // Existing account completes link WITHOUT changing password
    const existingToken = new URL(existingItem.mockLink).hash.slice(1);
    const rejectPwOverwrite = await call('recruitment/onboard/complete', 'POST', '', {
      key: existingToken,
      confirmEmailOwnership: true,
      password: 'NewAttemptedPassword!123',
    });
    assert.equal(rejectPwOverwrite.status, 400);

    // Actually wait: token was consumed before password check? It ran inside tx and threw -> rolled back!
    const existingComplete = await call('recruitment/onboard/complete', 'POST', '', {
      key: existingToken,
      confirmEmailOwnership: true,
    });
    assert.equal(existingComplete.status, 200);
    assert.equal(existingComplete.data.status, 'ready_for_activation');

    // Reused token rejected safely
    const reused = await call('recruitment/onboard/complete', 'POST', '', {
      key: existingToken,
      confirmEmailOwnership: true,
    });
    assert.equal(reused.status, 409);

    // New candidate proves email ownership and sets own password
    const inspectNew = await call('recruitment/onboard/inspect', 'POST', '', { key: newToken });
    assert.equal(inspectNew.status, 200);
    assert.equal(inspectNew.data.needsPassword, true);

    assert.equal((await client.execute({sql: 'SELECT consent_verified FROM wz_recruitment_onboardings WHERE id=?', args:[newItem.onboardingId]})).rows[0].consent_verified, 0);
    scopedApplicant.portalApplication = false;
    assert.equal((await call('recruitment/onboard/resend', 'POST', adminCookie, {
      onboardingId: newItem.onboardingId,
    })).status, 409);
    assert.equal((await call('recruitment/onboard/complete', 'POST', '', {
      key: newToken, confirmEmailOwnership: true, password: 'CandidateOwnPassword!123',
    })).status, 409);
    scopedApplicant.portalApplication = true;

    // Rotate/resend token for cand-new -> old token revoked!
    const resendRes = await call('recruitment/onboard/resend', 'POST', adminCookie, {
      onboardingId: newItem.onboardingId,
    });
    assert.equal(resendRes.status, 200);
    assert.ok(resendRes.data.mockLink);
    const revokedInspect = await call('recruitment/onboard/inspect', 'POST', '', { key: newToken });
    assert.equal(revokedInspect.status, 410);

    const freshToken = new URL(resendRes.data.mockLink).hash.slice(1);
    const completeNew = await call('recruitment/onboard/complete', 'POST', '', {
      key: freshToken,
      confirmEmailOwnership: true,
      password: 'CandidateOwnPassword!123',
    });
    assert.equal(completeNew.status, 200);
    assert.equal(completeNew.data.status, 'ready_for_activation');
    assert.ok(completeNew.data.user);

    // Verify Careers received emailVerifiedViaLink=true for cand-new
    assert.ok(
      careers.receivedEvents.some(
        (ev) =>
          ev.type === 'workzone.onboarding.email_verified' &&
          (ev.recordIds as Record<string, unknown>).applicantId === 'cand-new' &&
          (ev.payload as Record<string, unknown>).emailVerifiedViaLink === true,
      ),
    );

    // Losing the source application blocks activation. Talent-pool opt-out does not.
    scopedApplicant.portalApplication = false;
    const blockedAct = await call('recruitment/onboard/activate', 'POST', adminCookie, {
      onboardingId: newItem.onboardingId,
    });
    assert.equal(blockedAct.status, 409);

    scopedApplicant.portalApplication = true;
    assert.equal(scopedApplicant.consent.state, 'withdrawn');
    const actRes = await call('recruitment/onboard/activate', 'POST', adminCookie, {
      onboardingId: newItem.onboardingId,
    });
    assert.equal(actRes.status, 200);
    assert.equal(actRes.data.activated, true);

    const postAssign = await client.execute({
      sql: `SELECT count(*) AS n FROM project_assignments WHERE project_id='proj-target' AND user_id=?`,
      args: [newItem.workzoneUserId],
    });
    assert.equal(Number(postAssign.rows[0].n), 1);

    // Unsigned contract blocks activation gate
    await client.execute({
      sql: `INSERT INTO contract_templates(id,title,pdf_base64,sha256,created_by,created_at) VALUES('tpl-1','Agreement','JVBERi0=','hash1','admin-1',?)`,
      args: [now],
    });
    const contractBlocked = await call('recruitment/onboard/activate', 'POST', adminCookie, {
      onboardingId: existingItem.onboardingId,
    });
    assert.equal(contractBlocked.status, 409);

    // Reviewed link: a match alone never writes a binding.
    const link={applicantId:'cand-conflict',employeeId:'emp-unlinked',applicantName:'Email Conflict',
      employeeName:'Unlinked Email',email:'unlinked@example.test',confirmed:true};
    const approve=(data:object,cookie=adminCookie)=>call('recruitment/link-employee','POST',cookie,data);
    assert.equal((await approve(link,empCookie)).status,403);
    assert.equal((await approve({...link,confirmed:false})).status,400);
    assert.equal((await approve({...link,employeeId:'emp-existing'})).status,409);
    const person=careers.applicants.get('cand-conflict')!;
    person.portalApplication=true;
    person.applicationStatus='reviewing';
    person.consent.current=false;
    person.consent.state='not_opted_in';
    person.emailVerified=false;
    assert.equal((await approve(link)).status,409);
    person.emailVerified=true;
    person.banned=true;
    assert.equal((await approve(link)).status,409);
    person.banned=false;
    assert.equal((await approve(link)).status,200);
    assert.equal((await approve(link)).status,409);
    assert.equal((await client.execute("SELECT 1 FROM audit_log WHERE action='employee_link_approved'")).rows.length,1);
    const req={applicantIds:['cand-conflict'],targetProjectId:'proj-target'};
    const reviewed=await call('recruitment/onboard/preview','POST',adminCookie,req);
    assert.equal(reviewed.data.items[0].unsignedContracts,1);
    assert.equal(reviewed.data.items[0].reuseVerified,true);
    const created=await call('recruitment/onboard/confirm','POST',adminCookie,{...req,previewHash:reviewed.data.previewHash,confirmed:true});
    assert.equal(created.data.employeeReviews,1);
    const reviewId=created.data.results[0].onboardingId;
    assert.equal((await call('recruitment/onboard/activate','POST',adminCookie,{onboardingId:reviewId})).status,409);
    assert.equal((await call('recruitment/onboard/revoke','POST',adminCookie,{onboardingId:reviewId})).status,200);
    assert.equal((await client.execute("SELECT restricted FROM p5_people WHERE employee='emp-unlinked'")).rows[0].restricted,0);

    // Service endpoint rejects missing/bad Careers token
    const badSvc = await call('v1/recruitment/projects', 'GET', '', undefined, {
      'x-aces-service': 'careers',
      Authorization: 'Bearer wrong',
    });
    assert.equal(badSvc.status, 401);
    const okSvc = await call('v1/recruitment/projects', 'GET', '', undefined, {
      'x-aces-service': 'careers',
      Authorization: `Bearer ${CAREERS_TO_WZ_TOKEN}`,
    });
    assert.equal(okSvc.status, 200);
    assert.equal(okSvc.data.projects.length, 1);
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
