import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

async function setupDb(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'wz-direct-offers-'));
  const dbUrl = 'file:' + join(dir, 'offers.p2.db');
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
  delete process.env.P5_CAREERS;
  delete process.env.P5_KEY_WORKZONE;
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
  await db.stmt(
    'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
    await db.sha(adminSession),
    'admin-1',
    now,
    now + 600_000,
  ).run();
  await db.stmt(
    'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
    await db.sha(empSession),
    'emp-viewer',
    now,
    now + 600_000,
  ).run();
  await db.stmt(
    'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
    await db.sha(previewSession),
    'admin-1',
    now,
    now + 600_000,
  ).run();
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

  return { send, empSession, previewSession, db, pwHash };
}

test('direct Workzone projects support creation, staffing, internal offers, qualification checks, and preserve Leads-linked separation of duties', async (t) => {
  const { send, empSession, previewSession, db, pwHash } = await setupDb(t);
  const { day, addDays } = await import('../lib/core.mjs');
  const today = day();
  const endDate = addDays(today, 30);
  const now = Date.now();

  // Seed regular ADMIN (non-Super Admin / non-wz_owner) to confirm both Admins and Super Admins can manage direct projects
  const regularAdminSession = db.token();
  await db.stmt(
    `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES(?,?,?,?, 'ADMIN', 1, ?)`,
    'admin-2',
    'Regular Admin',
    'admin2@example.test',
    pwHash,
    now,
  ).run();
  await db.stmt(
    'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
    await db.sha(regularAdminSession),
    'admin-2',
    now,
    now + 600_000,
  ).run();

  // Seed contract template & employees
  await db.stmt(
    `INSERT INTO contract_templates(id,title,pdf_base64,sha256,created_by,created_at)
     VALUES('tpl-direct','Master Services Agreement','JVBERi0xLjQK','sha-direct','admin-1',?)`,
    now,
  ).run();

  const emp1Id = '11111111-1111-4111-8111-111111111101';
  const emp2Id = '11111111-1111-4111-8111-111111111102';
  const empPmId = '11111111-1111-4111-8111-111111111103';
  const empUnsignedId = '11111111-1111-4111-8111-111111111104';
  const empInactiveId = '11111111-1111-4111-8111-111111111105';
  const empSessions = new Map<string, string>();

  async function seedUser(
    uid: string,
    name: string,
    opts: { active?: number; signed?: boolean } = {},
  ) {
    await db.stmt(
      `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES(?,?,?,?, 'EMPLOYEE', ?, ?)`,
      uid,
      name,
      `${uid.slice(-4)}@example.test`,
      pwHash,
      opts.active ?? 1,
      now,
    ).run();
    if (opts.signed !== false) {
      const caId = `ca-${uid}`;
      await db.stmt(
        'INSERT INTO contract_assignments(id,template_id,user_id,assigned_at) VALUES(?,?,?,?)',
        caId,
        'tpl-direct',
        uid,
        now,
      ).run();
      await db.stmt(
        `INSERT INTO contract_signatures(assignment_id,signer_name,signer_email,address,method,consent,signed_at,document_sha256,pdf_base64)
         VALUES(?,?,?,'Manila, PH','typed','I agree',?,?,'JVBERi0=')`,
        caId,
        name,
        `${uid.slice(-4)}@example.test`,
        now,
        `sig-${uid}`,
      ).run();
    }
    const s = db.token();
    await db.stmt(
      'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
      await db.sha(s),
      uid,
      now,
      now + 600_000,
    ).run();
    empSessions.set(uid, s);
  }

  await seedUser(emp1Id, 'Direct One');
  await seedUser(emp2Id, 'Direct Two');
  await seedUser(empPmId, 'Project Manager');
  await seedUser(empUnsignedId, 'Unsigned User', { signed: false });
  await seedUser(empInactiveId, 'Inactive User', { active: 0 });

  // 1. Direct project creation WITHOUT wz_links (by regular Admin!)
  const createRes = await send('projects', {
    session: regularAdminSession,
    body: {
      name: 'Direct Internal Ops',
      description: 'Created without ACES Leads handoff',
      status: 'active',
      pay_basis: 'WORKING_HOUR',
      hourly_target: 40,
      rate_cents: 15000,
      client_rate_cents: 25000,
    },
  });
  assert.equal(createRes.status, 200);
  const directProjId = String(createRes.data.id);
  assert.ok(directProjId);
  assert.equal(await db.one('SELECT 1 FROM wz_links WHERE project_id=?', directProjId), null);

  // Also seed an unrelated existing project for emp1 so we verify preservation
  const otherProjRes = await send('projects', {
    body: {
      name: 'Existing Alpha',
      description: 'Pre-existing project',
      status: 'active',
      pay_basis: 'WORKING_HOUR',
      hourly_target: 10,
      rate_cents: 12000,
      client_rate_cents: 20000,
    },
  });
  const otherProjId = String(otherProjRes.data.id);
  assert.equal(
    (await send('projects/direct-assignment', {
      body: { projectId: otherProjId, employeeIds: [emp1Id], projectRole: 'Lead' },
    })).status,
    200,
  );

  // 2. Configure staffing & qualification requirements on direct project (NO wz_links, NO P5_CAREERS!)
  const need = {
    role: 'Contributor',
    language: 'English',
    skills: ['QA'],
    seats: 5,
    hours: 20,
    start: today,
    end: endDate,
    timeZone: 'Asia/Manila',
    qualificationTest: 'direct-qa-v1',
  };
  // RBAC: employee and preview cannot manage staffing or issue offers
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p2.staffing`, {
      session: empSession,
      body: { version: 0, staffing: [need] },
    })).status,
    403,
  );
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p2.staffing`, {
      session: previewSession,
      body: { version: 0, staffing: [need] },
    })).status,
    403,
  );
  const staffRes = await send(`zone?project=${directProjId}&action=p2.staffing`, {
    session: regularAdminSession,
    body: { version: 0, staffing: [need] },
  });
  assert.equal(staffRes.status, 200);
  assert.equal(staffRes.data.version, 1);

  // 3. Direct project with qualification requirement blocks unqualified onboarded employee,
  //    then allows direct assignment immediately after p5.qualify pass (no Leads handoff needed!)
  const beforeQualPreview = await send(`projects/direct-assignment?project_id=${directProjId}&role=Contributor`);
  assert.equal(beforeQualPreview.status, 200);
  assert.equal((beforeQualPreview.data.project as { isLeadsLinked: boolean }).isLeadsLinked, false);
  const beforeCand = (beforeQualPreview.data.candidates as Array<{ id: string; status: string; missingQualifications: string[] }>)
    .find((c) => c.id === emp2Id);
  assert.equal(beforeCand?.status, 'blocked_ineligible');
  assert.deepEqual(beforeCand?.missingQualifications, ['direct-qa-v1']);

  const blockedDirect = await send('projects/direct-assignment', {
    session: regularAdminSession,
    body: { projectId: directProjId, employeeIds: [emp2Id], projectRole: 'Contributor' },
  });
  assert.equal(blockedDirect.status, 200);
  assert.equal((blockedDirect.data.summary as Record<string, number>).blockedIneligible, 1);
  assert.equal(await db.one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', directProjId, emp2Id), null);

  // Raw SQL insert into staffed direct project is also blocked by p5_membership trigger
  await assert.rejects(
    db.stmt('INSERT INTO project_assignments(project_id,user_id) VALUES(?,?)', directProjId, emp2Id).run(),
    /workforce_denied/,
  );

  // Record qualification pass for emp2 (and confirm non-admin/inactive checks)
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.qualify`, {
      session: empSession,
      body: { applicant: emp2Id, test: 'direct-qa-v1', passed: true },
    })).status,
    403,
  );
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.qualify`, {
      session: regularAdminSession,
      body: { applicant: emp2Id, test: 'direct-qa-v1', passed: true },
    })).status,
    200,
  );
  // Inactive user cannot even be qualified via p5.qualify when not in p5_current
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.qualify`, {
      session: regularAdminSession,
      body: { applicant: empInactiveId, test: 'direct-qa-v1', passed: true },
    })).status,
    403,
  );
  // Even if a p5_tests row exists directly for unsigned/inactive users, direct assignment MUST block them
  await db.stmt("INSERT INTO p5_tests VALUES(?,?,?,'admin-1',1)", empUnsignedId, directProjId, 'direct-qa-v1').run();
  await db.stmt("INSERT INTO p5_tests VALUES(?,?,?,'admin-1',1)", empInactiveId, directProjId, 'direct-qa-v1').run();

  const afterQualBatch = await send('projects/direct-assignment', {
    session: regularAdminSession,
    body: { projectId: directProjId, employeeIds: [emp2Id, empUnsignedId, empInactiveId], projectRole: 'Contributor' },
  });
  assert.equal(afterQualBatch.status, 200);
  const afterQualSummary = afterQualBatch.data.summary as Record<string, number>;
  assert.equal(afterQualSummary.assigned, 1);
  assert.equal(afterQualSummary.blockedContracts, 1);
  assert.equal(afterQualSummary.blockedInactive, 1);
  assert.ok(await db.one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', directProjId, emp2Id));

  // Duplicate prevention on direct staffed project
  const dupRes = await send('projects/direct-assignment', {
    session: regularAdminSession,
    body: { projectId: directProjId, employeeIds: [emp2Id], projectRole: 'QA' },
  });
  assert.equal(dupRes.status, 200);
  assert.equal((dupRes.data.summary as Record<string, number>).skippedDuplicate, 1);

  // Confirmed removal works on direct staffed project
  const remDirect = await send('projects/direct-assignment/remove', {
    session: regularAdminSession,
    body: { projectId: directProjId, userId: emp2Id, confirmed: true },
  });
  assert.equal(remDirect.status, 200);
  assert.equal(await db.one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', directProjId, emp2Id), null);

  // 4. Direct internal project offer end-to-end (NO wz_links, NO P5_CAREERS!)
  const offerPayload = {
    applicant: emp1Id,
    role: 'Contributor',
    version: 1,
    previous: null,
    scope: 'Direct internal QA scope',
    rateCents: 18000,
    currency: 'PHP',
    unit: 'hour',
    start: today,
    end: endDate,
    expires: Date.now() + 86_400_000,
    approved: true,
  };
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.issue`, {
      session: empSession,
      body: offerPayload,
    })).status,
    403,
  );
  // Inactive employee blocked from receiving direct offer
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.issue`, {
      session: regularAdminSession,
      body: { ...offerPayload, applicant: empInactiveId },
    })).status,
    403,
  );
  const issueRes = await send(`zone?project=${directProjId}&action=p5.issue`, {
    session: regularAdminSession,
    body: offerPayload,
  });
  assert.equal(issueRes.status, 200);
  const offerId = String(issueRes.data.offerId);
  assert.ok(offerId);

  // Employee Home lists direct offer with digest
  const homeRes = await send('zone?view=Home', { session: empSessions.get(emp1Id)! });
  assert.equal(homeRes.status, 200);
  const myOffers = homeRes.data.myDirectOffers as Array<{ offerId: string; digest: string; stage: string; projectId: string }>;
  const myOffer = myOffers.find((o) => o.offerId === offerId);
  assert.ok(myOffer);
  assert.equal(myOffer.stage, 'pending');
  assert.equal(myOffer.projectId, directProjId);

  // Another employee cannot sign emp1's offer
  assert.equal(
    (await send('zone?action=p5.respond', {
      session: empSessions.get(emp2Id)!,
      body: { decision: 'sign', offerId, digest: myOffer.digest, signature: 'Wrong Person', agree: true },
    })).status,
    403,
  );
  // Bad digest rejected
  assert.equal(
    (await send('zone?action=p5.respond', {
      session: empSessions.get(emp1Id)!,
      body: { decision: 'sign', offerId, digest: '0'.repeat(64), signature: 'Direct One', agree: true },
    })).status,
    409,
  );
  // Valid signature succeeds and is idempotent
  const signRes = await send('zone?action=p5.respond', {
    session: empSessions.get(emp1Id)!,
    body: { decision: 'sign', offerId, digest: myOffer.digest, signature: 'Direct One', agree: true },
  });
  assert.equal(signRes.status, 200);
  const signReplay = await send('zone?action=p5.respond', {
    session: empSessions.get(emp1Id)!,
    body: { decision: 'sign', offerId, digest: myOffer.digest, signature: 'Direct One', agree: true },
  });
  assert.equal(signReplay.status, 200);
  assert.equal(signReplay.data.receiptId, signRes.data.receiptId);

  // Activation fails BEFORE qualification test pass
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.activate`, {
      session: regularAdminSession,
      body: { offerId, projectId: directProjId },
    })).status,
    403,
  );
  // Record qualification pass, then Admin activates contributor on direct project!
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.qualify`, {
      session: regularAdminSession,
      body: { applicant: emp1Id, test: 'direct-qa-v1', passed: true },
    })).status,
    200,
  );
  // Non-admin employee cannot activate
  assert.equal(
    (await send(`zone?project=${directProjId}&action=p5.activate`, {
      session: empSessions.get(emp2Id)!,
      body: { offerId, projectId: directProjId },
    })).status,
    403,
  );
  // Admin activation succeeds on direct project (and preserves emp1's Existing Alpha project & Lead role!)
  const activateRes = await send(`zone?project=${directProjId}&action=p5.activate`, {
    session: regularAdminSession,
    body: { offerId, projectId: directProjId },
  });
  assert.equal(activateRes.status, 200);
  assert.ok(await db.one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', directProjId, emp1Id));
  assert.ok(await db.one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', otherProjId, emp1Id));
  assert.ok(await db.one("SELECT 1 FROM wz_roles WHERE project_id=? AND user_id=? AND role='Lead'", otherProjId, emp1Id));
  assert.equal((await db.one('SELECT password_hash FROM users WHERE id=?', emp1Id))?.password_hash, pwHash);

  // 5. Original Leads-linked project preserves strict separation of duties, blocks p5.respond,
  //    and still allows non-admin Project Manager activation with Careers eligibility verification
  const linkedRes = await send('projects', {
    body: {
      name: 'Leads Linked Project',
      description: 'Optional Leads handoff',
      status: 'active',
      pay_basis: 'WORKING_HOUR',
      hourly_target: 20,
      rate_cents: 15000,
      client_rate_cents: 25000,
    },
  });
  const linkedProjId = String(linkedRes.data.id);
  // Mirror lib/wz-handoff.ts createLinked order: seed initial Project Manager BEFORE inserting wz_links
  await db.stmt('INSERT INTO project_assignments(project_id,user_id) VALUES(?,?)', linkedProjId, empPmId).run();
  await db.stmt("INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES(?,?,'Manager',0)", linkedProjId, empPmId).run();
  await db.stmt(
    `INSERT INTO wz_links(handoff,opportunity,project_id,creator,digest,terms,created)
     VALUES('h-sod','opp-sod',?,'admin-1','dig-sod','{}',?)`,
    linkedProjId,
    now,
  ).run();
  await db.stmt('INSERT INTO wz_staffing(project_id,version,needs) VALUES(?,1,?)', linkedProjId, JSON.stringify([need])).run();
  await db.stmt("INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-emp1',?,'admin-1',0)", emp1Id).run();

  const linkedAssignId = '22222222-2222-4222-8222-222222222201';
  const linkedOfferId = '22222222-2222-4222-8222-222222222202';
  await db.stmt('INSERT INTO p5_assignments VALUES(?,?,?,?,?,NULL,NULL)', linkedAssignId, 'cand-emp1', linkedProjId, 'Contributor', linkedOfferId).run();
  await db.stmt(
    "INSERT INTO p5_offers VALUES(?,?,1,1,'{}','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','admin-1',?,?,?,?,20,'direct-qa-v1')",
    linkedOfferId,
    linkedAssignId,
    now,
    now + 86_400_000,
    today,
    endDate,
  ).run();
  // p5.respond MUST reject Leads-linked project offer with 403!
  assert.equal(
    (await send('zone?action=p5.respond', {
      session: empSessions.get(emp1Id)!,
      body: {
        decision: 'sign',
        offerId: linkedOfferId,
        digest: 'a'.repeat(64),
        signature: 'Direct One',
        agree: true,
      },
    })).status,
    403,
  );
  // Sign + qualify on linked project, then verify ADMIN and SUPER ADMIN CANNOT activate (separation of duties!)
  await db.stmt(
    "INSERT INTO p5_decisions VALUES(?,'rcpt-sod','cand-emp1',?,'sign',NULL,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',?,?,1)",
    linkedOfferId,
    now,
    linkedProjId,
    linkedAssignId,
  ).run();
  await db.stmt("INSERT INTO p5_tests VALUES('cand-emp1',?,'direct-qa-v1','admin-1',1)", linkedProjId).run();
  assert.equal(
    (await send(`zone?project=${linkedProjId}&action=p5.activate`, {
      session: regularAdminSession,
      body: { offerId: linkedOfferId, projectId: linkedProjId },
    })).status,
    403,
  );
  assert.equal(
    (await send(`zone?project=${linkedProjId}&action=p5.activate`, {
      body: { offerId: linkedOfferId, projectId: linkedProjId },
    })).status,
    403,
  );
  // Non-admin Project Manager CAN activate once Careers peer confirms eligibility
  process.env.P5_CAREERS = 'http://127.0.0.1:49999';
  process.env.P5_KEY_WORKZONE = 'k'.repeat(64);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'http://127.0.0.1:49999/api/p5-owner');
    return Response.json({ personId: 'cand-emp1', available: 40, passed: true });
  };
  try {
    const pmActivate = await send(`zone?project=${linkedProjId}&action=p5.activate`, {
      session: empSessions.get(empPmId)!,
      body: { offerId: linkedOfferId, projectId: linkedProjId },
    });
    assert.equal(pmActivate.status, 200);
    assert.ok(await db.one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', linkedProjId, emp1Id));
  } finally {
    globalThis.fetch = origFetch;
  }
});
