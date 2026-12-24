import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';

const ORIGIN = 'http://127.0.0.1:3892';
const WZ_TO_CAREERS_TOKEN = 'test-wz-to-careers-token-1234567890';
const CAREERS_TO_WZ_TOKEN = 'test-careers-to-wz-token-1234567890';
const RELAY_SECRET = randomBytes(48).toString('hex');

type MockApplicant = {
  applicantId: string;
  fullName: string;
  email: string;
  appliedRole: string | null;
  applicationId: string | null;
  applicationStatus: string | null;
  applications?: Array<{ applicationId: string; status: string }>;
  submittedAt: string | null;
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
    timeZone: string | null;
    availableHoursPerWeek: number | null;
    confirmedAt: string | null;
    vetting: string;
    skills: string[];
    languages: string[];
  };
  ambiguousIdentity: boolean;
  onboarding: Record<string, unknown> | null;
  blockers: string[];
  eligibleForOnboarding: boolean;
};

async function startMockCareersAndResend() {
  const applicants = new Map<string, MockApplicant>();
  const receivedEvents: Array<Record<string, unknown>> = [];
  const relayedMails: Array<Record<string, unknown>> = [];
  const resendMails: Array<Record<string, unknown>> = [];
  const relayTokens = new Map<string, string>();
  let failEventsRemaining = 0;
  let rejectNextEvent: { status: number; code: string } | null = null;
  let failRelayStatus: number | null = null;
  let failResendStatus: number | null = null;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const json = (status: number, body: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/emails' && req.method === 'POST') {
      if (failResendStatus) {
        return json(failResendStatus, { error: 'provider_error' });
      }
      const mail = JSON.parse(raw);
      resendMails.push({ ...mail, idempotencyKey: req.headers['idempotency-key'] });
      return json(200, { id: crypto.randomUUID() });
    }

    if (req.headers['x-aces-service'] !== 'workzone') {
      return json(403, { error: 'invalid_service_identity' });
    }
    if (req.headers.authorization !== `Bearer ${WZ_TO_CAREERS_TOKEN}`) {
      return json(401, { error: 'invalid_service_token' });
    }

    if (url.pathname === '/api/v1/workzone/recruitment/invitation' && req.method === 'POST') {
      const proof = String(req.headers['x-aces-mail-proof'] || '');
      const expected = createHmac('sha256', RELAY_SECRET).update('request/v1:' + raw).digest('hex');
      if (proof !== expected) return json(403, { error: 'bad_proof' });
      if (failRelayStatus) return json(failRelayStatus, { error: 'relay_failed' });
      const body = JSON.parse(raw);
      const token = createHmac('sha256', RELAY_SECRET)
        .update('link/v1:' + body.mailId + ':' + body.nonce)
        .digest('hex');
      relayTokens.set(body.applicantId, token);
      relayedMails.push(body);
      return json(200, { id: crypto.randomUUID(), templateType: body.templateType });
    }

    if (url.pathname === '/api/v1/workzone/recruitment/events' && req.method === 'POST') {
      if (rejectNextEvent) {
        const { status, code } = rejectNextEvent;
        rejectNextEvent = null;
        return json(status, { error: code, code });
      }
      if (failEventsRemaining > 0) {
        failEventsRemaining--;
        return json(503, { error: 'temporary_outage' });
      }
      const event = JSON.parse(raw);
      receivedEvents.push(event);
      if (event.type === 'workzone.onboarding.email_verified' && event.payload?.emailVerifiedViaLink) {
        const app = applicants.get(event.recordIds?.applicantId);
        if (app) app.emailVerified = true;
      }
      return json(200, { ok: true, status: 'applied' });
    }

    if (url.pathname.startsWith('/api/v1/workzone/recruitment/applicants/') && req.method === 'GET') {
      const appId = decodeURIComponent(url.pathname.split('/').pop() || '');
      const applicant = applicants.get(appId);
      if (!applicant) return json(404, { error: 'Not found' });
      return json(200, { applicant });
    }

    return json(404, { error: 'Not found' });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  return {
    origin,
    applicants,
    receivedEvents,
    relayedMails,
    resendMails,
    relayTokens,
    setFailEvents: (n: number) => {
      failEventsRemaining = n;
    },
    setRejectNextEvent: (v: { status: number; code: string } | null) => {
      rejectNextEvent = v;
    },
    setFailRelayStatus: (s: number | null) => {
      failRelayStatus = s;
    },
    setFailResendStatus: (s: number | null) => {
      failResendStatus = s;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function makeApplicant(overrides: Partial<MockApplicant> & Pick<MockApplicant, 'applicantId' | 'fullName' | 'email'>): MockApplicant {
  return {
    appliedRole: 'AI Evaluator',
    applicationId: `app-${overrides.applicantId}`,
    applicationStatus: 'shortlisted',
    submittedAt: new Date().toISOString(),
    emailVerified: false,
    emailVerifiedAt: null,
    banned: false,
    consent: {
      state: 'opted_in',
      current: true,
      privacyNoticeVersion: '2026-01',
      decidedAt: new Date().toISOString(),
      withdrawnAt: null,
    },
    availability: {
      timeZone: 'Asia/Manila',
      availableHoursPerWeek: 25,
      confirmedAt: new Date().toISOString(),
      vetting: 'vetted',
      skills: ['annotation'],
      languages: ['English'],
    },
    ambiguousIdentity: false,
    onboarding: null,
    blockers: [],
    eligibleForOnboarding: true,
    ...overrides,
  };
}

test('Workzone onboarding email preview, direct assignment, agreement notices, dual delivery paths, and sync retry/rejection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wz-email-workflow-'));
  const dbPath = join(dir, 'workhub.p2.db');
  const owenOfferId = '11111111-1111-4111-8111-111111111111';
  const owenOfferDigest = 'd'.repeat(64);
  const peer = await startMockCareersAndResend();
  const saved = { ...process.env };

  process.env.TURSO_DATABASE_URL = `file:${dbPath}`;
  process.env.WZ_FOUNDATION_LOCAL = '1';
  process.env.P5_LOCAL = '1';
  process.env.APP_URL = ORIGIN;
  process.env.CAREERS_ORIGIN = peer.origin;
  process.env.CAREERS_WORKZONE_SERVICE_TOKEN = WZ_TO_CAREERS_TOKEN;
  process.env.WORKZONE_CAREERS_SERVICE_TOKEN = CAREERS_TO_WZ_TOKEN;
  process.env.WORKZONE_UNIFIED_RECRUITMENT_ENABLED = 'true';
  process.env.WORKZONE_ONBOARDING_MAIL_MODE = 'live';
  process.env.WORKZONE_ONBOARDING_RELAY_SECRET = RELAY_SECRET;
  process.env.WORKZONE_ALLOW_LOCAL_RELAY = 'true';
  process.env.WORKZONE_ALLOW_LOCAL_RESEND = 'true';
  process.env.RESEND_API_BASE_URL = peer.origin;
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.INVITATION_FROM = 'ACES Recruitment <noreply@acesintelligence.xyz>';
  process.env.CAREERS_RECRUITMENT_REPLY_TO = 'careers@acesintelligence.xyz';

  execFileSync('node', ['scripts/migrate.mjs'], {
    env: { NODE_ENV: 'test', PATH: process.env.PATH, TURSO_DATABASE_URL: `file:${dbPath}` },
  });
  execFileSync('node', ['scripts/enable-p5-triggers.mjs'], {
    env: { NODE_ENV: 'test', PATH: process.env.PATH, TURSO_DATABASE_URL: `file:${dbPath}` },
  });

  const { getClient } = await import('../lib/database');
  const { handle } = await import('../lib/api');
  const { hashPassword, checkPassword, sha, token } = await import('../lib/auth');
  const { TEMPLATE_HASH } = await import('../lib/contracts');
  const { ensureUnifiedSchema } = await import('../lib/unified-schema');
  await ensureUnifiedSchema();

  const client = getClient();
  try {
    const pw = await hashPassword('KeepCurrentPass!123');
    const now = Date.now();
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 23; i++) pdf.addPage([596, 842]);
    const pdfB64 = Buffer.from(await pdf.save()).toString('base64');

    await client.batch(
      [
        { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('admin-1','Admin One','admin@example.test',?,'ADMIN',1,?)`, args: [pw, now] },
        { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-ready','Elena Existing','elena@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
        { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-global-missing','Gabe MissingContract','gabe@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
        { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-offer-missing','Owen MissingOffer','owen@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
        { sql: `INSERT INTO user_onboarding VALUES('emp-ready',0),('emp-global-missing',0),('emp-offer-missing',0)`, args: [] },
        { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-prior','Prior Project','Existing','active',10,50000,'#0A3594','WORKING_HOUR','')`, args: [] },
        { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-direct','Atlas Direct Project','New','active',20,75000,'#1D4ED8','WORKING_HOUR','')`, args: [] },
        { sql: `INSERT INTO project_assignments(project_id,user_id) VALUES('proj-prior','emp-ready')`, args: [] },
        { sql: `INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES('proj-prior','emp-ready','Lead',1)`, args: [] },
        { sql: `INSERT INTO contract_templates VALUES('tpl-1','Independent Contractor Agreement',?,?,'admin-1',?)`, args: [pdfB64, TEMPLATE_HASH, now] },
        { sql: `INSERT INTO contract_assignments VALUES('ca-elena','tpl-1','emp-ready',?)`, args: [now] },
        { sql: `INSERT INTO contract_signatures VALUES('ca-elena','Elena Existing','elena@example.test','123 Main St','typed','consent',?,'doc-sha','pdf')`, args: [now] },
        { sql: `INSERT INTO contract_assignments VALUES('ca-owen','tpl-1','emp-offer-missing',?)`, args: [now] },
        { sql: `INSERT INTO contract_signatures VALUES('ca-owen','Owen MissingOffer','owen@example.test','456 Oak St','typed','consent',?,'doc-sha-2','pdf')`, args: [now] },
        { sql: `INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-elena','emp-ready','admin-1',0),('cand-gabe','emp-global-missing','admin-1',0),('cand-owen','emp-offer-missing','admin-1',0)`, args: [] },
        // Unsigned project-specific direct offer for Owen on proj-direct
        { sql: `INSERT INTO p5_assignments(id,person,project,role,current_offer,manager) VALUES('asgn-owen','cand-owen','proj-direct','Contributor',?,'admin-1')`, args: [owenOfferId] },
        { sql: `INSERT INTO p5_offers VALUES(?,'asgn-owen',1,1,'{}',?,'admin-1',?,?,'2026-01-01','2099-12-31',20,'')`, args: [owenOfferId, owenOfferDigest, now, now + 7 * 86_400_000] },
      ],
      'write',
    );

    peer.applicants.set('cand-new', makeApplicant({ applicantId: 'cand-new', fullName: 'Mia New', email: 'mia@example.test' }));
    peer.applicants.set('cand-fallback', makeApplicant({ applicantId: 'cand-fallback', fullName: 'Ben Fallback', email: 'ben@example.test' }));
    peer.applicants.set('cand-ambig', makeApplicant({ applicantId: 'cand-ambig', fullName: 'Ambig Candidate', email: 'ambig@example.test', ambiguousIdentity: true }));
    peer.applicants.set('cand-elena', makeApplicant({ applicantId: 'cand-elena', fullName: 'Elena Existing', email: 'elena@example.test', emailVerified: true }));
    peer.applicants.set('cand-gabe', makeApplicant({ applicantId: 'cand-gabe', fullName: 'Gabe MissingContract', email: 'gabe@example.test', emailVerified: true }));
    peer.applicants.set('cand-owen', makeApplicant({ applicantId: 'cand-owen', fullName: 'Owen MissingOffer', email: 'owen@example.test', emailVerified: true }));

    const cookieFor = async (userId: string) => {
      const raw = token();
      await client.execute({
        sql: 'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
        args: [await sha(raw), userId, Date.now(), Date.now() + 3600_000],
      });
      return `aces_session=${raw}`;
    };
    const adminCookie = await cookieFor('admin-1');
    const empCookie = await cookieFor('emp-ready');
    const owenCookie = await cookieFor('emp-offer-missing');

    const call = async (path: string, method: string, cookie: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
      const res = await handle(
        new Request(`${ORIGIN}/api/${path}`, {
          method,
          headers: {
            origin: ORIGIN,
            ...(cookie ? { cookie } : {}),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...extraHeaders,
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }),
      );
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };

    const rowCounts = async () => {
      const tables = [
        'users',
        'project_assignments',
        'wz_recruitment_onboardings',
        'wz_onboarding_tokens',
        'wz_onboarding_mail_outbox',
        'wz_onboarding_events_outbox',
      ];
      const out: Record<string, number> = {};
      for (const t of tables) {
        out[t] = Number((await client.execute(`SELECT count(*) AS n FROM ${t}`)).rows[0].n);
      }
      return out;
    };

    // 1. Unauthorized access blocked
    assert.equal((await call('recruitment/onboard/preview', 'POST', empCookie, { applicantIds: ['cand-new'] })).status, 403);
    assert.equal((await call('recruitment/onboard/preview', 'POST', '', { applicantIds: ['cand-new'] })).status, 401);
    assert.equal(
      (await call('v1/recruitment/onboard/preview', 'POST', '', { applicantIds: ['cand-new'] }, {
        'x-aces-service': 'careers',
        Authorization: 'Bearer bad-token',
      })).status,
      401,
    );

    // 2. Recipient/link override rejected (400)
    assert.equal(
      (await call('recruitment/onboard/preview', 'POST', adminCookie, {
        applicantIds: ['cand-new'],
        recipientOverride: 'evil@example.test',
      })).status,
      400,
    );

    // 3. Read-only preview invariant: ZERO DB mutations, ZERO tokens, ZERO mail calls, adminNote changes hash
    const countsBefore = await rowCounts();
    const mixedReq = {
      applicantIds: ['cand-new', 'cand-elena', 'cand-gabe', 'cand-owen', 'cand-ambig'],
      targetProjectId: 'proj-direct',
      targetProjectRole: 'Contributor',
      adminNote: 'Looking forward to collaborating on Atlas Direct!',
    };
    const mixedPreview = await call('recruitment/onboard/preview', 'POST', adminCookie, mixedReq);
    assert.equal(mixedPreview.status, 200);
    assert.equal(mixedPreview.data.deliveryChannel, 'careers_relay');
    assert.equal(mixedPreview.data.eligibleCount, 4);
    assert.equal(mixedPreview.data.blockedCount, 1);
    assert.equal(mixedPreview.data.skippedCount, 1);

    const byId = new Map<string, Record<string, unknown>>(
      mixedPreview.data.items.map((i: Record<string, unknown>) => [String(i.applicantId), i]),
    );
    const miaPreview = byId.get('cand-new')!.emailPreview as Record<string, unknown>;
    assert.equal(miaPreview.templateType, 'new_applicant_invitation');
    assert.equal(miaPreview.subject, 'Complete your ACES Workzone onboarding');
    assert.match(String(miaPreview.html), /Looking forward to collaborating/);
    assert.ok(!String(miaPreview.html).includes('50000') && !String(miaPreview.html).includes('75000'));
    assert.ok(!/[a-f0-9]{64}/.test(String(miaPreview.html)));

    const elenaPreview = byId.get('cand-elena')!.emailPreview as Record<string, unknown>;
    assert.equal(elenaPreview.templateType, 'existing_employee_assignment');
    assert.equal(elenaPreview.subject, 'ACES Workzone | Project Assignment Confirmation');
    assert.equal(byId.get('cand-elena')!.directAssignmentEligible, true);

    const gabePreview = byId.get('cand-gabe')!.emailPreview as Record<string, unknown>;
    assert.equal(gabePreview.templateType, 'existing_employee_agreement_required');
    assert.equal(byId.get('cand-gabe')!.directAssignmentEligible, false);

    const owenPreview = byId.get('cand-owen')!.emailPreview as Record<string, unknown>;
    assert.equal(owenPreview.templateType, 'existing_employee_agreement_required');
    assert.equal(byId.get('cand-owen')!.directAssignmentEligible, false);
    assert.match(String(owenPreview.html), /Project-specific agreement for Atlas Direct Project/);

    assert.equal(byId.get('cand-ambig')!.eligible, false);
    assert.equal(byId.get('cand-ambig')!.emailPreview, null);

    // Changing adminNote changes previewHash (stale hash must be rejected)
    const noteChanged = await call('recruitment/onboard/preview', 'POST', adminCookie, {
      ...mixedReq,
      adminNote: 'Different note',
    });
    assert.notEqual(noteChanged.data.previewHash, mixedPreview.data.previewHash);

    // Assert zero side effects from previews
    assert.deepEqual(await rowCounts(), countsBefore);
    assert.equal(peer.relayedMails.length, 0);
    assert.equal(peer.resendMails.length, 0);

    // 4. Confirm mixed batch via Careers relay
    const confirmMixed = await call('recruitment/onboard/confirm', 'POST', adminCookie, {
      ...mixedReq,
      previewHash: mixedPreview.data.previewHash,
      confirmed: true,
    });
    assert.equal(confirmMixed.status, 200);
    assert.equal(confirmMixed.data.invited, 1);
    assert.equal(confirmMixed.data.assignedExisting, 1);
    assert.equal(confirmMixed.data.agreementRequested, 2);
    assert.equal(confirmMixed.data.skipped, 1);
    assert.equal(confirmMixed.data.failed, 0);

    // Verify Elena was directly assigned with existing password/project/role/contract preserved!
    const elenaAssignments = (await client.execute(`SELECT project_id FROM project_assignments WHERE user_id='emp-ready' ORDER BY project_id`)).rows.map((r) => String(r.project_id));
    assert.deepEqual(elenaAssignments, ['proj-direct', 'proj-prior']);
    const elenaUser = (await client.execute(`SELECT password_hash FROM users WHERE id='emp-ready'`)).rows[0];
    assert.equal(await checkPassword('KeepCurrentPass!123', String(elenaUser.password_hash)), true);
    assert.equal((await client.execute(`SELECT role, can_approve FROM wz_roles WHERE project_id='proj-prior' AND user_id='emp-ready'`)).rows[0].role, 'Lead');

    // Verify Gabe and Owen are NOT assigned yet (missing global contract / unsigned project-specific offer)
    assert.equal((await client.execute(`SELECT 1 FROM project_assignments WHERE user_id='emp-global-missing'`)).rows.length, 0);
    assert.equal((await client.execute(`SELECT 1 FROM project_assignments WHERE user_id='emp-offer-missing'`)).rows.length, 0);

    // Verify Owen cannot be activated while project-specific offer is unsigned!
    const owenResult = confirmMixed.data.results.find((r: Record<string, unknown>) => r.applicantId === 'cand-owen');
    assert.equal((await call('recruitment/onboard/activate', 'POST', adminCookie, { onboardingId: owenResult.onboardingId })).status, 409);

    // Owen signs the direct project offer via p5.respond -> advances to ready_for_activation!
    const signOffer = await call('zone?action=p5.respond', 'POST', owenCookie, {
      offerId: owenOfferId,
      decision: 'sign',
      digest: owenOfferDigest,
      signature: 'Owen MissingOffer',
      agree: true,
    });
    assert.equal(signOffer.status, 200);
    const owenOb = (await client.execute({ sql: `SELECT status FROM wz_recruitment_onboardings WHERE id=?`, args: [owenResult.onboardingId] })).rows[0];
    assert.equal(owenOb.status, 'ready_for_activation');

    // Admin activates Owen -> grants access & sends post-activation confirmation email!
    const actOwen = await call('recruitment/onboard/activate', 'POST', adminCookie, { onboardingId: owenResult.onboardingId });
    assert.equal(actOwen.status, 200);
    assert.equal(actOwen.data.mailState, 'sent');
    assert.equal((await client.execute(`SELECT 1 FROM project_assignments WHERE project_id='proj-direct' AND user_id='emp-offer-missing'`)).rows.length, 1);
    assert.ok(peer.relayedMails.some((m) => m.applicantId === 'cand-owen' && m.templateType === 'existing_employee_assignment'));

    // 5. Sync retry on transient 503 for Mia's single-use onboarding link completion
    const miaKey = peer.relayTokens.get('cand-new')!;
    assert.ok(/^[a-f0-9]{64}$/.test(miaKey));
    peer.setFailEvents(2); // fail first 2 attempts, succeed on 3rd retry inside flush!
    const miaComplete = await call('recruitment/onboard/complete', 'POST', '', {
      key: miaKey,
      confirmEmailOwnership: true,
      password: 'MiaStrongPassword!123',
    });
    assert.equal(miaComplete.status, 200);
    assert.equal(miaComplete.data.careersVerificationSynced, true);
    assert.equal(peer.applicants.get('cand-new')!.emailVerified, true);

    // Reused link rejected
    assert.equal(
      (await call('recruitment/onboard/complete', 'POST', '', {
        key: miaKey,
        confirmEmailOwnership: true,
        password: 'MiaStrongPassword!123',
      })).status,
      409,
    );

    // 6. Test Workzone direct Resend fallback path (WORKZONE_ONBOARDING_RELAY_SECRET unset) + delivery failure handling
    delete process.env.WORKZONE_ONBOARDING_RELAY_SECRET;
    const fbPreview = await call('recruitment/onboard/preview', 'POST', adminCookie, {
      applicantIds: ['cand-fallback'],
      targetProjectId: 'proj-direct',
    });
    assert.equal(fbPreview.status, 200);
    assert.equal(fbPreview.data.deliveryChannel, 'workzone_resend');

    // First test delivery failure reporting (http_500)
    peer.setFailResendStatus(500);
    const fbFail = await call('recruitment/onboard/confirm', 'POST', adminCookie, {
      applicantIds: ['cand-fallback'],
      targetProjectId: 'proj-direct',
      previewHash: fbPreview.data.previewHash,
      confirmed: true,
    });
    assert.equal(fbFail.status, 200);
    assert.equal(fbFail.data.failed, 1);
    assert.equal(fbFail.data.results[0].mailState, 'failed');
    assert.equal(fbFail.data.results[0].mailError, 'http_500');

    // Now resend succeeds via direct Resend fallback with branded HTML + text + reply_to!
    peer.setFailResendStatus(null);
    const resendOk = await call('recruitment/onboard/resend', 'POST', adminCookie, {
      onboardingId: fbFail.data.results[0].onboardingId,
    });
    assert.equal(resendOk.status, 200);
    assert.equal(resendOk.data.mailState, 'sent');
    assert.equal(peer.resendMails.length, 1);
    assert.equal(peer.resendMails[0].subject, 'Complete your ACES Workzone onboarding');
    assert.equal(peer.resendMails[0].reply_to, 'careers@acesintelligence.xyz');
    assert.match(String(peer.resendMails[0].html), /Complete Onboarding/);
    assert.match(String(peer.resendMails[0].text), /\/onboard#[a-f0-9]{64}/);

    // 7. Permanent sync rejection (409 identity_email_mismatch) is recorded & audited without infinite retries
    peer.setRejectNextEvent({ status: 409, code: 'identity_email_mismatch' });
    await client.execute({
      sql: `INSERT INTO wz_onboarding_events_outbox(id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at)
            VALUES('evt_perm_reject',?, 'cand-fallback', 'workzone.onboarding.email_verified', 99, ?, 'pending', 0, NULL, ?, ?)`,
      args: [
        fbFail.data.results[0].onboardingId,
        JSON.stringify({ onboardingState: 'email_verified', emailVerifiedViaLink: true, verifiedEmail: 'wrong@example.test' }),
        now,
        now,
      ],
    });
    const rec1 = await call('recruitment/onboard/reconcile', 'POST', adminCookie, {});
    assert.equal(rec1.status, 200);
    assert.equal(rec1.data.sync.rejected, 1);
    const rejRow = (await client.execute(`SELECT state, last_error, attempts FROM wz_onboarding_events_outbox WHERE id='evt_perm_reject'`)).rows[0];
    assert.equal(rejRow.state, 'failed');
    assert.equal(rejRow.last_error, 'rejected_409_identity_email_mismatch');
    assert.equal(Number(rejRow.attempts), 1);

    // Subsequent reconcile does NOT keep retrying permanently rejected event
    await call('recruitment/onboard/reconcile', 'POST', adminCookie, {});
    const rejRowAfter = (await client.execute(`SELECT attempts FROM wz_onboarding_events_outbox WHERE id='evt_perm_reject'`)).rows[0];
    assert.equal(Number(rejRowAfter.attempts), 1);
    assert.equal((await client.execute(`SELECT 1 FROM audit_log WHERE action='sync_event_rejected'`)).rows.length, 1);
  } finally {
    client.close();
    await peer.close();
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
    rmSync(dir, { recursive: true, force: true });
  }
});
