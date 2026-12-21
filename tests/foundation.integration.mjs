import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { day, midnight, weekStart } from '../lib/core.mjs';

const root = resolve('.sites-runtime/p2');
const resume = process.argv.includes('--resume');
const run = resume ? readFileSync(root + '/latest', 'utf8') : randomUUID();
assert.match(run, /^[a-f0-9-]{36}$/);
const dir = root + '/' + run;
mkdirSync(dir, { recursive: true, mode: 0o700 });
for (const key of Object.keys(process.env)) {
  if (/^(VERCEL|TURSO|ADMIN_|RESEND|INVITATION|GOOGLE|WZ_|WORKZONE_|VERIFIED_OWNER)/.test(key))
    delete process.env[key];
}
const url = 'file:' + dir + '/workzone.p2.db';
process.env.TURSO_DATABASE_URL = url;
globalThis.fetch = async () => assert.fail('External call attempted');
const { handle } = await import('../lib/api.ts');
const { getClient } = await import('../lib/database.ts');
const { hashPassword, sha } = await import('../lib/auth.ts');
const { handoff, disconnected } = await import('../lib/wz-foundation-contract.ts');
const { context, transaction } = await import('../lib/wz-access.ts');
const { reconcile } = await import('../lib/wz-recovery.ts');
const db = getClient();
const leads = createClient({ url: url + '.leads.db' });
const sql = async (sql, ...args) => (await db.execute({ sql, args })).rows;
const fixture = async (sql, ...args) => leads.execute({ sql, args });
const uid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [S1, S2, S3, admin, recruiter, E1, E2, exited] = [1, 2, 3, 4, 5, 6, 7, 8].map(uid);
const [D1, D2, T1, C1, C2, clientRef, H1, H2] = [11, 12, 13, 14, 15, 16, 17, 18].map(uid);
const need = {
  role: 'Annotator',
  language: 'Filipino',
  skills: ['Transcription'],
  seats: 2,
  hours: 16,
  start: '2027-01-04',
  end: '2027-01-08',
  timeZone: 'Asia/Manila',
  qualificationTest: 'Audio v1',
};
const a = {
  opportunityId: D1,
  handoffId: H1,
  confirmed: true,
  clientRef,
  name: 'Audio A',
  deliverables: 'Synthetic clips',
  acceptanceRules: 'Private fixture rubric',
  unit: 'clip',
  volume: 300,
  deadline: '2027-01-08T10:00:00Z',
  timeZone: 'Asia/Manila',
  managerId: S3,
  staffing: [need],
};
const b = { ...a, handoffId: H2, name: 'Audio B', managerId: recruiter };
const digest = (body) => sha(JSON.stringify(handoff.parse(body)));
const cookies = new Map();
let checks = 0;
async function api(who, path, body, expected = 200) {
  const base = 'http://localhost';
  const response = await handle(
    new Request(base + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie: cookies.get(who) || '', origin: base, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
  const out = await response.json();
  assert.equal(response.status, expected, path + ' ' + (out.error || 'unexpected success'));
  if (path === 'auth/login') cookies.set(who, response.headers.get('set-cookie').split(';')[0]);
  checks++;
  return out;
}
const post = (who, action, body, expected, project = '') =>
  api(who, 'zone?action=' + action + '&project=' + project, body, expected);
const page = (who, project, view = 'team', expected) =>
  api(who, 'zone?project=' + project + '&view=' + view, null, expected);
async function signIn(user) {
  const password = randomUUID();
  const email = user.slice(-3) + '@example.test';
  if (!resume)
    await sql(
      'INSERT INTO users(id,email,name,role,active,created_at) VALUES(?,?,?,?,1,?)',
      user,
      email,
      'Fixture ' + user.slice(-3),
      user === admin ? 'ADMIN' : 'EMPLOYEE',
      Date.now(),
    );
  await sql('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(password), user);
  await api(user, 'auth/login', { email, password });
}
async function seed() {
  execFileSync(process.execPath, ['scripts/migrate.mjs']);
  await db.executeMultiple(readFileSync('tests/fixtures/workzone-foundation.sql', 'utf8'));
  await leads.executeMultiple(`
    CREATE TABLE deal_access(opportunity TEXT,actor TEXT,can_read INTEGER,partnerships INTEGER,PRIMARY KEY(opportunity,actor));
    CREATE TABLE approved_scopes(handoff TEXT PRIMARY KEY,opportunity TEXT,creator TEXT,approved_digest TEXT,approved_blockers TEXT);
    CREATE TABLE deals(id TEXT PRIMARY KEY,contact TEXT);
    CREATE TABLE threads(id TEXT PRIMARY KEY,opportunity TEXT);`);
  await fixture('INSERT INTO deals VALUES(?,?),(?,?)', D1, clientRef, D2, clientRef);
  await fixture('INSERT INTO threads VALUES(?,?)', T1, D1);
  for (const user of [admin, S1, S2, S3, recruiter, E1, E2]) await signIn(user);
  await sql(
    "INSERT INTO users(id,email,name,active,created_at) VALUES(?,'gone@example.test','Exit',0,?)",
    exited,
    Date.now(),
  );
  for (const deal of [D1, D2]) {
    await fixture('INSERT INTO deal_access VALUES(?,?,1,1),(?,?,1,0)', deal, S1, deal, S2);
  }
  await fixture("INSERT INTO approved_scopes VALUES(?,?,?,NULL,'[]')", H1, D1, S1);
}
async function checkCreation() {
  await post(S1, 'p2.create', a, 404);
  process.env.WZ_FOUNDATION_LOCAL = '1';
  await post(null, 'p2.create', a, 401);
  await post(S1, 'p2.create', a, 403);
  await post(admin, 'p2.appoint', a, 403);
  for (const key of Object.keys(a)) await post(S1, 'p2.create', { ...a, [key]: undefined }, 400);
  for (const patch of [
    { role: 'ADMIN' },
    { email: 'other@example.test' },
    { confirmed: false },
    { staffing: [] },
    { deadline: '2027-01-08' },
    { timeZone: 'Mars/Fake' },
    { staffing: [need, need] },
    { volume: 0 },
  ])
    await post(S1, 'p2.create', { ...a, ...patch }, 400);
  const approve = async (body) =>
    fixture('UPDATE approved_scopes SET approved_digest=? WHERE handoff=?', await digest(body), H1);
  for (const managerId of [exited, admin, uid(99)]) {
    const invalid = { ...a, managerId };
    await approve(invalid);
    await post(admin, 'p2.appoint', invalid, 403);
  }
  await approve(a);
  await post(S1, 'p2.create', a, 403);
  await post(S1, 'p2.appoint', a, 403);
  await post(admin, 'p2.appoint', a);
  await post(S2, 'p2.create', a, 403);
  await post(S1, 'p2.create', { ...a, managerId: E1 }, 403);
  await sql('UPDATE users SET active=0 WHERE id=?', S3);
  await post(S1, 'p2.create', a, 403);
  await sql('UPDATE users SET active=1 WHERE id=?', S3);
  await sql("UPDATE users SET role='EMPLOYEE' WHERE id=?", admin);
  await post(S1, 'p2.create', a, 403);
  await sql("UPDATE users SET role='ADMIN' WHERE id=?", admin);
  const replies = await Promise.all(Array.from({ length: 8 }, () => post(S1, 'p2.create', a)));
  assert.equal(new Set(replies.map((x) => x.projectId)).size, 1);
  assert.equal(replies.filter((x) => !x.replay).length, 1);
  const A = replies[0].projectId;
  await post(S1, 'p2.create', { ...a, volume: 301 }, 409);
  await fixture("INSERT INTO approved_scopes VALUES(?,?,?,?,'[]')", H2, D1, S1, await digest(b));
  await post(admin, 'p2.appoint', b);
  // Simulate losing the transport response after commit.
  await post(S1, 'p2.create', b);
  const second = await post(S1, 'p2.create', b);
  assert(second.replay);
  const B = second.projectId;
  assert.notEqual(A, B);
  assert.equal((await sql('SELECT * FROM projects')).length, 2);
  assert.equal((await sql('SELECT can_approve FROM wz_roles WHERE project_id=?', A))[0].can_approve, 0);
  const ids = { projectId: A, opportunityId: D1, handoffId: H1 };
  await fixture(
    'UPDATE approved_scopes SET approved_blockers=? WHERE handoff=?',
    '["client_review"]',
    H1,
  );
  const status = await post(S2, 'p2.status', ids);
  assert.deepEqual(status, {
    status: 'Draft',
    blockers: ['client_review'],
    nextMilestone: a.deadline,
    refreshedAt: status.refreshedAt,
  });
  assert(Number.isFinite(Date.parse(status.refreshedAt)));
  await post(S2, 'p2.status', { ...ids, opportunityId: D2 }, 403);
  await fixture('ALTER TABLE deal_access RENAME TO unavailable');
  await post(S1, 'p2.create', a, 503);
  await post(S2, 'p2.status', ids, 503);
  await fixture('ALTER TABLE unavailable RENAME TO deal_access');
  await post(S2, 'p2.status', { ...ids, projectId: B }, 403);
  await post(S3, 'p2.status', ids, 403);
  await fixture('UPDATE deal_access SET can_read=0 WHERE actor=? AND opportunity=?', S2, D1);
  await post(S2, 'p2.status', ids, 403);
  await page(S1, A, 'team', 403);
  await page(S3, B, 'team', 403);
  return { A, B };
}
const notice = {
  kind: 'Guideline',
  title: 'Fixture only',
  body: 'Test content',
  link: '',
  priority: 'High',
  pinned: false,
  required: true,
  publish: Date.now(),
  expires: null,
  event: null,
  note: '',
};
const team = {
  ids: [E1, E2],
  role: 'Contributor',
  lead: '',
  training: '',
  target: 0,
  remove: false,
  approve: false,
};
async function checkStaffing(A, B) {
  await post(S3, 'team', { ...team, role: 'Manager' }, 403, A);
  await post(S3, 'team', { ...team, role: 'QA', approve: true }, 403, A);
  await post(admin, 'team', team, 200, A);
  await post(S3, 'p2.staffing', { version: 1, staffing: [need] }, 403, B);
  await post(E1, 'p2.staffing', { version: 1, staffing: [need] }, 403, A);
  assert.equal((await page(E1, A)).staffing, undefined);
  await post(S3, 'p2.staffing', { version: 1, staffing: [need] }, 200, A);
  await post(S3, 'p2.staffing', { version: 1, staffing: [need] }, 409, A);
  for (const stage of ['pending', 'pending', 'signed']) {
    await sql(
      'INSERT INTO fixture_assignments VALUES(?,?,?,?,?,NULL)',
      A,
      need.role,
      stage === 'pending' ? C1 : C2,
      null,
      stage,
    );
  }
  assert.deepEqual((await page(S3, A)).staffing.coverage[0], {
    ...need,
    pending: 1,
    signed: 1,
    awaiting: 0,
    ready: 0,
    gap: 2,
  });
  await post(S3, 'publish', notice, 200, A);
  const doc = (await page(E1, A)).posts[0];
  await post(E1, 'read', { id: doc.id, ack: true }, 200, A);
  for (const [person, employee, stage] of [
    [C1, null, 'pending'],
    [C1, E1, 'signed'],
    [C1, E1, 'active'],
    [E1, E1, 'active'],
    [C2, E2, 'active'],
  ]) {
    await sql(
      'INSERT INTO fixture_assignments VALUES(?,?,?,?,?,?)',
      A,
      need.role,
      person,
      employee,
      stage,
      need.qualificationTest,
    );
  }
  const coverage = async () => (await page(S3, A)).staffing.coverage[0];
  assert.deepEqual(await coverage(), { ...need, pending: 0, signed: 0, awaiting: 1, ready: 1, gap: 1 });
  await post(E2, 'read', { id: doc.id, ack: true }, 200, A);
  assert.equal((await coverage()).gap, 0);
  await post(S3, 'p2.staffing', { version: 2, staffing: [{ ...need, seats: 1 }] }, 200, A);
  assert.equal((await coverage()).gap, 0);
  await post(S3, 'p2.staffing', { version: 3, staffing: [need] }, 200, A);
  await post(
    S3,
    'p2.staffing',
    { version: 4, staffing: [{ ...need, qualificationTest: 'Audio v2' }] },
    200,
    A,
  );
  assert.equal((await coverage()).awaiting, 2);
  await post(S3, 'p2.staffing', { version: 5, staffing: [need] }, 200, A);
  await post(S3, 'publish', { ...notice, family: doc.family }, 200, A);
  assert.equal((await coverage()).awaiting, 2);
  const version = (await page(E1, A)).posts[0];
  await post(E1, 'read', { id: version.id, ack: true }, 200, A);
  await sql('INSERT INTO user_onboarding VALUES(?,1)', E1);
  assert.equal((await coverage()).ready, 0);
  await sql('UPDATE user_onboarding SET require_password_change=0 WHERE user_id=?', E1);
  assert.equal((await coverage()).gap, 1);
}
async function checkFinance(A) {
  const account = randomUUID();
  await sql("INSERT INTO accounts(id,project_id,name) VALUES(?,?,'Fixture')", account, A);
  const clips = Array.from({ length: 300 }, () => randomUUID());
  await db.batch(
    clips.map((id, i) => ({
      sql: `INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,
      pay_basis,rate_cents,created_at,updated_at) VALUES(?,?,?,?,?,?,30,?,1000,?,?)`,
      args: [
        id,
        day(),
        A,
        account,
        E1,
        'clip-' + i,
        i % 2 ? 'TASK' : 'VIDEO_HOUR',
        Date.now(),
        Date.now(),
      ],
    })),
    'write',
  );
  const start = midnight(day()) - 10 * 86400000;
  await sql(
    `INSERT INTO time_entries(id,project_id,user_id,start_ms,end_ms,rate_cents,source,created_at)
    VALUES(?,?,?,?,?,12000,'manual',?)`,
    randomUUID(),
    A,
    E1,
    start,
    start + 3600000,
    Date.now(),
  );
  await sql(
    `INSERT INTO timesheets(id,user_id,week_start,start_ms,end_ms,status,updated_at)
    VALUES(?,?,?,?,?,'APPROVED',?)`,
    randomUUID(),
    E1,
    weekStart(day(start)),
    start,
    start + 86400000,
    Date.now(),
  );
  const snapshot = async () => ({
    payroll: await api(admin, 'payroll/preview', { filters: { project: A } }),
    hours: await sql('SELECT * FROM time_entries'),
    approvals: await sql('SELECT * FROM timesheets'),
    taskApprovals: await sql('SELECT * FROM task_hour_reviews'),
    invoices: await sql('SELECT * FROM payment_invoices'),
    units: await sql('SELECT accepted_audio_seconds,billable_units FROM wz_links WHERE project_id=?', A),
  });
  const before = await snapshot();
  assert.equal(before.payroll.total_cents, 12000);
  assert.equal(before.units[0].billable_units, null);
  assert.equal(before.units[0].accepted_audio_seconds, null);
  const review = {
    score: 99,
    feedback: 'Fixture',
    decision: 'Approve',
    version: 1,
    category: 'Accuracy',
  };
  await post(S3, 'review', { ...review, task: clips[0] }, 403, A);
  delete process.env.WZ_FOUNDATION_LOCAL;
  await post(admin, 'review', { ...review, task: clips[0] }, 409, A);
  assert.deepEqual(await snapshot(), before);
  process.env.WZ_FOUNDATION_LOCAL = '1';
  for (const task of clips) await post(admin, 'review', { ...review, task }, 200, A);
  await post(admin, 'review', { ...review, task: clips[0] }, 409, A);
  assert.deepEqual(await snapshot(), before);
  const metrics = (await page(S3, A, 'quality')).metrics;
  assert.deepEqual(metrics, { volume: 300, unit: 'clip', audioSeconds: null, qaApproved: 300 });
  await api(S3, 'payroll/preview', { filters: {} }, 403);
}
async function checkRecovery(A, B) {
  const review = { kind: 'mailbox', subjectId: E1, confirmed: true };
  await post(S3, 'p2.review', review, 403);
  await post(admin, 'p2.review', { ...review, subjectId: exited }, 403);
  await post(admin, 'p2.review', { ...review, kind: 'revoke' }, 403);
  assert.equal((await post(admin, 'p2.review', review)).result, 'disabled');
  await post(admin, 'p2.review', review);
  await post(admin, 'p2.review', { ...review, kind: 'revoke', subjectId: exited });
  await post(admin, 'publish', { ...notice, kind: 'Announcement' }, 200, A);
  const item = (await page(admin, A)).posts.find((x) => x.kind === 'Announcement');
  const alert = { kind: 'publication', subjectId: item.id, confirmed: true };
  await post(admin, 'p2.review', alert, 403, B);
  await post(admin, 'p2.review', alert, 403);
  await post(admin, 'p2.review', alert, 200, A);
  const queue = (await page(admin, '', 'Directory')).recovery;
  assert.equal(queue.length, 2);
  assert(queue.every((x) => x.result === 'disabled' && x.owner === admin && x.created && x.next));
  assert.equal((await page(S3, A)).recovery, undefined);
  assert.equal((await page(admin, A)).recovery.length, 1);
  process.env.WZ_MAILBOX_LOCAL = '1';
  assert.equal((await post(admin, 'p2.review', review)).result, 'adapter unavailable');
  delete process.env.WZ_MAILBOX_LOCAL;
  delete process.env.WZ_FOUNDATION_LOCAL;
  await post(admin, 'p2.review', review, 404);
  assert.equal((await page(admin, A)).staffing, undefined);
  assert.equal((await sql('SELECT * FROM wz_recovery')).length, 3);
  assert.equal((await sql('SELECT * FROM wz_links')).length, 2);
  assert.equal((await sql('SELECT * FROM wz_posts WHERE id=?', item.id)).length, 1);
  assert.equal((await sql('SELECT * FROM wz_invites')).length, 0);
  const audit = JSON.stringify(await sql("SELECT after_json FROM audit_log WHERE entity='workzone'"));
  for (const value of [notice.title, notice.body, a.acceptanceRules, a.deliverables])
    assert(!audit.includes(value));
  process.env.WZ_FOUNDATION_LOCAL = '1';
}
async function checkEvents(A) {
  const pinned = { source: 'careers', type: 'offer.changed', recordIds: [C1, A] };
  const event = { version: 1, id: randomUUID(), ...pinned, sequence: 1, time: new Date().toISOString() };
  let reads = 0;
  const apply = (changes, version) =>
    transaction(true, async (tx) =>
      reconcile(
        await context(tx, { id: admin, role: 'ADMIN', email: '' }, A),
        pinned,
        { ...event, ...changes },
        async () => {
          reads++;
          return version;
        },
      ),
    );
  assert.equal(await apply({}, 1), 'applied');
  assert.equal(await apply({}, 1), 'duplicate');
  assert.equal(await apply({ id: randomUUID() }, 1), 'stale');
  assert.equal(reads, 1);
  const gap = { id: randomUUID(), sequence: 4 };
  await assert.rejects(apply(gap, null), { status: 503 });
  assert.equal(await apply(gap, 5), 'refetched');
  assert.equal(await apply({ id: randomUUID(), sequence: 5 }, 5), 'stale');
  assert.equal(reads, 3);
  await assert.rejects(apply({ source: 'mail' }, 5), { status: 403 });
  await assert.rejects(apply({ content: 'forbidden' }, 5));
  assert.equal(await disconnected.membership(E1, A), false);
  assert.equal(await disconnected.activate(admin, C1, A), null);
}
try {
  if (resume) {
    process.env.WZ_FOUNDATION_LOCAL = '1';
    const { A, B } = JSON.parse(readFileSync(dir + '/mapping.json', 'utf8'));
    await signIn(S1);
    await signIn(S3);
    assert.deepEqual(await post(S1, 'p2.create', a), { projectId: A, replay: true });
    assert.deepEqual(await post(S1, 'p2.create', b), { projectId: B, replay: true });
    assert.equal((await page(S3, A)).staffing.coverage[0].gap, 1);
    assert.equal((await sql('SELECT * FROM wz_recovery')).length, 3);
    assert.equal((await sql('SELECT * FROM projects')).length, 2);
  } else {
    await seed();
    const { A, B } = await checkCreation();
    if (!process.argv.includes('--p5-seed')) {
      await checkStaffing(A, B);
      await checkFinance(A);
      await checkRecovery(A, B);
      await checkEvents(A);
    }
    writeFileSync(
      dir + '/mapping.json',
      JSON.stringify(
        { S1, S2, S3, D1, D2, T1, A, B, C1, C2, E1, E2, admin, recruiter, exited, clientRef, H1, H2 },
        null,
        2,
      ),
    );
    writeFileSync(root + (process.argv.includes('--p5-seed') ? '/latest-p5' : '/latest'), run);
  }
  console.log('PASS', checks, 'local responses', resume ? 'reopened' : 'fresh', run);
} finally {
  db.close();
  leads.close();
}
