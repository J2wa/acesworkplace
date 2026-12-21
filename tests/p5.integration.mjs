// Run after building both apps. All setup and migrations target a new private run directory.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID as id } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { once } from 'node:events';
import { createClient } from '@libsql/client';
import { hashPassword } from '../lib/auth.ts';
import { day, addDays, midnight, weekStart } from '../lib/core.mjs';

const W = process.cwd(),
  C = resolve(process.env.P5_CAREERS_DIR || '../j2work');
const allowDevCareers = process.env.P5_ALLOW_DEV_CAREERS === '1';
for (const cwd of [C, W]) {
  if (!(cwd === C && allowDevCareers)) {
    assert(existsSync(cwd + '/.next/BUILD_ID'));
  }
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local'])
    assert(!existsSync(cwd + '/' + name));
}
const wz = 'http://127.0.0.1:32735',
  ca = 'http://127.0.0.1:32736';
const secret = () => randomBytes(32).toString('hex');
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NEXT_TELEMETRY_DISABLED: '1',
  P5_LOCAL: '1',
  P5_WORKZONE: wz,
  P5_CAREERS: ca,
  P5_KEY_WORKZONE: secret(),
  P5_KEY_CAREERS: secret(),
};
const seed = execFileSync(
  process.execPath,
  ['--import', 'tsx', 'tests/foundation.integration.mjs', '--p5-seed'],
  { env: { ...env, P5_LOCAL: '0' }, encoding: 'utf8' },
);
const run = seed.trim().split(' ').at(-1);
assert.match(run, /^[a-f0-9-]{36}$/);
const dir = resolve('.sites-runtime/p2', run);
const mapping = JSON.parse(readFileSync(dir + '/mapping.json'));
const { A, B, E1, E2, admin, S3, recruiter } = mapping;
const wurl = 'file:' + dir + '/workzone.p2.db',
  curl = 'file:' + dir + '/pool.careers.db';
const cEnv = {
  ...env,
  TURSO_DATABASE_URL: curl,
  BETTER_AUTH_URL: ca,
  BETTER_AUTH_SECRET: secret(),
};
const wEnv = {
  ...env,
  TURSO_DATABASE_URL: wurl,
  WZ_FOUNDATION_LOCAL: '1',
  WZ_REVOKE_LOCAL: '1',
  WZ_NOTIFY_LOCAL: '1',
  WZ_MAILBOX_LOCAL: '1',
  P5_MAIL_FAILURE: '1',
};
execFileSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], { cwd: C, env: cEnv });
const w = createClient({ url: wurl }),
  c = createClient({ url: curl });
const sql =
  (db) =>
  async (sql, ...args) =>
    (await db.execute({ sql, args })).rows;
const work = sql(w),
  career = sql(c);
await w.executeMultiple(readFileSync('tests/fixtures/p5-workforce.sql', 'utf8'));
await c.executeMultiple(readFileSync(C + '/tests/fixtures/p5-careers.sql', 'utf8'));
const children = new Set();
async function startServer(cwd, url, env) {
  const mode = cwd === C && allowDevCareers && !existsSync(cwd + '/.next/BUILD_ID') ? 'dev' : 'start';
  const child = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', mode, '-p', new URL(url).port, '-H', '127.0.0.1'],
    { cwd, env, stdio: 'ignore' },
  );
  children.add(child);
  const attempts = mode === 'dev' ? 180 : 80;
  for (let i = 0; i < attempts; i++) {
    assert.equal(child.exitCode, null);
    try {
      const response = await fetch(url + '/api/p5-owner', { method: 'POST' });
      if (response.status === 403) return child;
    } catch {}
    await wait(mode === 'dev' ? 350 : 200);
  }
  assert.fail('Local server unavailable');
}
async function stop(child) {
  if (child.exitCode === null && !child.signalCode) {
    const closed = once(child, 'exit');
    child.kill();
    await closed;
  }
  children.delete(child);
}
const cookies = new Map();
let checks = 0;
async function request(url, who, path, body, status = 200) {
  const r = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      cookie: cookies.get(who) || '',
      origin: url === wz ? 'http://localhost:32735' : url,
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  assert.equal(
    r.status,
    status,
    path + ' ' + (body?.op || '') + ' received ' + r.status + ' expected ' + status,
  );
  if (path.startsWith('auth/'))
    cookies.set(
      who,
      r.headers
        .getSetCookie()
        .map((x) => x.split(';')[0])
        .join('; '),
    );
  checks++;
  return r.json();
}
const post = (who, action, body, status = 200, p = '') =>
  request(wz, who, 'zone?project=' + p + '&action=' + action, body, status);
const page = (who, p, status = 200) =>
  request(wz, who, 'zone?view=' + (p ? 'team' : 'Home') + '&project=' + p, null, status);
const pool = (who, body, status) => request(ca, who, 'workforce', body, status);
const today = day(),
  end = addDays(today, 7);
const need = {
  role: 'Annotator',
  skills: ['Transcription'],
  language: 'Filipino',
  qualificationTest: 'Audio v1',
  hours: 16,
  seats: 2,
  start: today,
  end,
  timeZone: 'Asia/Manila',
};
const postBody = {
  kind: 'Guideline',
  title: 'Fixture',
  body: 'Synthetic text',
  link: '',
  priority: 'High',
  pinned: false,
  required: true,
  publish: Date.now(),
  expires: null,
  event: null,
  note: '',
};
const publication = async (p, kind, family) => {
  await post(admin, 'publish', { ...postBody, kind, family }, 200, p);
  return (await page(admin, p)).posts
    .filter((x) => x.kind === kind)
    .sort((x, y) => y.revision - x.revision)[0];
};
try {
  console.log('Run', run);
  const server = await startServer(W, wz, wEnv);
  const careers = await startServer(C, ca, cEnv);
  for (const user of [E1, E2, admin, S3, recruiter]) {
    const password = secret();
    await work('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(password), user);
    await request(wz, user, 'auth/login', { email: user.slice(-3) + '@example.test', password });
  }
  const people = [];
  for (const who of ['C1', 'C2', 'R']) {
    const out = await request(ca, who, 'auth/sign-up/email', {
      name: 'Test ' + who,
      email: who + '@example.com',
      password: secret(),
      preferredWorkSetting: 'Part-Time',
      talentPoolOptIn: false,
      phone: '',
      referredBy: '',
    });
    people.push(out.user.id);
    await pool(who, { op: 'mine' }, 403);
    await career('UPDATE applicants SET email_verified=1 WHERE id=?', out.user.id);
  }
  const [C1, C2, R] = people;
  await career("UPDATE applicants SET role='admin' WHERE id=?", R);
  await career('INSERT INTO p5_recruiters VALUES(?,?)', R, recruiter);
  writeFileSync(dir + '/p5-mapping.json', JSON.stringify({ ...mapping, C1, C2, R }, null, 2));
  const profile = {
    op: 'confirm',
    skills: need.skills,
    languages: [need.language],
    zone: need.timeZone,
    hours: 40,
  };
  await pool('C1', profile);
  await pool('C2', profile);
  await pool('C1', { op: 'bench' }, 403);
  await pool('C2', { op: 'mine', actor: C1 }, 400);
  await pool('R', { op: 'vet', applicant: C1, vetting: 'passed' });
  const filters = {
    op: 'bench',
    skill: need.skills[0],
    language: need.language,
    zone: need.timeZone,
    hours: 32,
    since: Date.now() - 60000,
    vetting: 'passed',
  };
  assert.deepEqual(
    (await pool('R', filters)).matches.map((m) => m.id),
    [C1],
  );
  await career('UPDATE p5_profiles SET ambiguous=1 WHERE applicant=?', C2);
  await pool('C2', { op: 'mine' }, 403);
  await career('UPDATE p5_profiles SET ambiguous=0 WHERE applicant=?', C2);
  await pool('C2', profile);
  const p2 = (await career('SELECT ref,seq FROM p5_profiles WHERE applicant=?', C2))[0];
  assert.equal(p2.seq, 4);
  assert.equal(
    (
      await work(
        'SELECT sequence FROM wz_cursors WHERE stream=?',
        'careers:availability.changed:' + p2.ref,
      )
    )[0].sequence,
    4,
  );
  await career('UPDATE p5_events SET sent=0 WHERE ref=? AND sequence=1', p2.ref);
  await pool('C2', profile);
  assert.equal((await work("SELECT count(*) n FROM wz_inbox_ids WHERE source='careers'"))[0].n, 5);
  await career('DELETE FROM p5_recruiters WHERE actor=?', R);
  await pool('R', filters, 403);
  await career('INSERT INTO p5_recruiters VALUES(?,?)', R, recruiter);
  console.log('Bench and permission checks', checks);
  const mismatched = await post(E2, 'p5.linkCode', {});
  await pool('C2', { op: 'link', code: mismatched.code });
  await post(admin, 'p5.rejectLink', { applicant: C2, employeeId: E2, confirmed: true });
  const { code } = await post(E1, 'p5.linkCode', {});
  await pool('C1', { op: 'link', code });
  await pool('C2', { op: 'link', code }, 403);
  await post(admin, 'p5.verify', { applicant: C1, employeeId: E2, confirmed: true }, 403);
  await post(admin, 'p5.verify', { applicant: C1, employeeId: E1, confirmed: true });
  await page(E1, '', 403);
  for (const p of [A, B])
    await post(admin, 'p2.staffing', { version: 1, staffing: [need] }, 200, p);
  const offer = {
    applicant: C1,
    role: need.role,
    version: 2,
    previous: null,
    scope: 'Private test scope',
    rateCents: 15000,
    currency: 'PHP',
    unit: 'hour',
    start: today,
    end,
    expires: Date.now() + 3600000,
    approved: true,
  };
  const issue = (p, patch = {}, status = 200) =>
    post(admin, 'p5.issue', { ...offer, ...patch }, status, p);
  const activate = (who, p, o, status = 200) =>
    post(who, 'p5.activate', { offerId: o.offerId, projectId: p }, status, p);
  const qualify = (p, who) =>
    post(who, 'p5.qualify', { applicant: C1, test: need.qualificationTest, passed: true }, 200, p);
  await issue(A, { approved: false }, 400);
  await issue(A, { currency: undefined }, 400);
  await post(S3, 'p5.issue', offer, 403, A);
  const a = await issue(A),
    b = await issue(B);
  await qualify(A, S3);
  await activate(S3, A, a, 403);
  await post(
    admin,
    'team',
    {
      ids: [E1],
      role: 'Contributor',
      lead: '',
      training: '',
      target: 0,
      remove: false,
      approve: false,
    },
    403,
    A,
  );
  await post(
    admin,
    'import',
    { run: id(), mode: 'assign', rows: [['006@example.test', 'A']], fields: [], offset: 0 },
    403,
  );
  await request(wz, admin, 'projects', { id: A, employee_ids: [E1] }, 403);
  await assert.rejects(
    work('INSERT INTO project_assignments VALUES(?,?)', A, E1),
    /workforce_denied/,
  );
  const mailbox = { kind: 'mailbox', subjectId: E1, confirmed: true };
  await post(admin, 'p2.review', mailbox, 403);
  const mine = async () => (await pool('C1', { op: 'mine' })).offers;
  const sign = async (o) => {
    const row = (await mine()).find((r) => r.offerId === o.offerId);
    assert.equal(row.terms.scope, offer.scope);
    return {
      op: 'sign',
      offerId: o.offerId,
      digest: row.digest,
      signature: 'Test C1',
      agree: true,
    };
  };
  if (process.env.P5_CHROMIUM) {
    const { createRequire } = await import('node:module');
    const browser = await createRequire(import.meta.url)('playwright').chromium.launch({
      executablePath: process.env.P5_CHROMIUM,
      args: ['--no-sandbox'],
    });
    try {
      for (const [user, base, path, button, heading] of [
        ['C1', ca, '/talent', 'Review my offers', 'Current offers · 2'],
        ['R', ca, '/talent', 'Find available people', 'Available people · 2'],
        [S3, 'http://localhost:32735', '/projects/' + A + '/team', null, 'Project assignments'],
      ]) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
        );
        await context.addCookies(
          cookies
            .get(user)
            .split('; ')
            .map((part) => ({
              url: base,
              name: part.split('=')[0],
              value: part.slice(part.indexOf('=') + 1),
            })),
        );
        const tab = await context.newPage();
        await tab.goto(base + path);
        if (button) await tab.getByRole('button', { name: button }).click();
        await tab.getByText(heading, { exact: true }).first().waitFor({ timeout: 8000 });
        if (user === 'C1') assert.equal(await tab.getByText('Sign this version').count(), 2);
        await context.close();
      }
      console.log('PASS three mobile browser views');
    } finally {
      await browser.close();
    }
  }
  const signed = await sign(a);
  assert.deepEqual((await pool('C2', { op: 'mine' })).offers, []);
  await pool('C2', signed, 403);
  await pool('C1', { ...signed, digest: '0'.repeat(64) }, 409);
  const receipt = await pool('C1', signed);
  assert.deepEqual(await pool('C1', signed), receipt);
  await pool('C1', { op: 'decline', offerId: b.offerId });
  await activate(recruiter, B, b, 403);
  await activate(admin, A, a, 403);
  await activate(recruiter, A, a, 403);
  await page(E1, A, 403);
  console.log('Offer and identity checks', checks);
  // Synthetic general agreement independent of the private offers.
  const template = id();
  await work(
    'INSERT INTO contract_templates VALUES(?,?,?,?,?,?)',
    template,
    'Synthetic standard',
    'AA==',
    secret(),
    admin,
    Date.now(),
  );
  for (const u of [S3, recruiter, E1]) {
    const k = id();
    await work('INSERT INTO contract_assignments VALUES(?,?,?,?)', k, template, u, Date.now());
    if (u === E1) await activate(S3, A, a, 403);
    await work(
      'INSERT INTO contract_signatures VALUES(?,?,?,?,?,?,?,?,?)',
      k,
      'Test',
      'local@example.test',
      'Fixture',
      'typed',
      'Yes',
      Date.now(),
      secret(),
      'AA==',
    );
  }
  await activate(S3, A, a);
  await activate(S3, A, a);
  assert.equal((await page(S3, A)).staffing.coverage[0].ready, 1);
  assert.equal((await pool('R', filters)).matches.length, 0);
  await pool('R', { op: 'queue', applicant: C1, hours: 25 }, 403);
  const account = id();
  await work("INSERT INTO accounts(id,project_id,name) VALUES(?,?,'Test')", account, A);
  const grantAccount = () => work('INSERT INTO account_assignments VALUES(?,?)', account, E1);
  await grantAccount();
  const task = (label, status) =>
    request(
      wz,
      E1,
      'tasks',
      { date: today, project_id: A, account_id: account, video_id: label, status: 'PENDING' },
      status,
    );
  const original = await task('already-started');
  const guideline = await publication(A, 'Guideline');
  assert.equal((await page(S3, A)).staffing.coverage[0].awaiting, 1);
  await task('paused', 409);
  const job = { labels: ['job'], batch: '', owner: E1, due: end, priority: 'Normal' };
  await post(S3, 'jobs', job, 403, A);
  const read = (g) => post(E1, 'read', { id: g.id, ack: true }, 200, A);
  await read(guideline);
  const ack = () =>
    work('SELECT * FROM wz_receipts WHERE user_id=? AND post_id=?', E1, guideline.id);
  const first = await ack();
  await read(guideline);
  assert.deepEqual(await ack(), first);
  await task('after-reading');
  await post(S3, 'jobs', job, 200, A);
  const revised = await publication(A, 'Guideline', guideline.family);
  await task('paused-again', 409);
  assert.equal((await work('SELECT id FROM task_entries WHERE id=?', original.id)).length, 1);
  await read(revised);
  await task('resumed');
  const update = await issue(A, { previous: a.offerId, rateCents: 17000 });
  await page(E1, A, 403);
  await activate(S3, A, a, 403);
  await activate(S3, A, update, 403);
  assert.deepEqual(await pool('C1', signed), receipt);
  await pool('C1', await sign(update));
  await activate(S3, A, update);
  await grantAccount();
  const expired = await issue(B, { previous: b.offerId, expires: Date.now() + 1200 });
  await wait(1300);
  await pool('C1', await sign(expired), 409);
  await activate(recruiter, B, expired, 403);
  const pending = await issue(B, { previous: expired.offerId });
  const outdated = await sign(pending);
  const b2 = await issue(B, { previous: pending.offerId });
  await pool('C1', outdated, 409);
  await pool('C1', await sign(b2));
  await qualify(B, recruiter);
  await activate(recruiter, B, b2);
  await post(admin, 'p2.staffing', { version: 2, staffing: [] }, 200, B);
  await page(E1, B);
  await post(admin, 'p2.staffing', { version: 3, staffing: [need] }, 200, B);
  const other = id();
  await work("INSERT INTO accounts(id,project_id,name) VALUES(?,?,'Other')", other, B);
  await work('INSERT INTO account_assignments VALUES(?,?)', other, E1);
  const hour = id(),
    batch = id(),
    invoice = id(),
    start = midnight(today) - 10 * 86400000;
  await work(
    "INSERT INTO time_entries(id,project_id,user_id,start_ms,end_ms,rate_cents,source,created_at) VALUES(?,?,?,?,?,12000,'manual',?)",
    hour,
    A,
    E1,
    start,
    start + 3600000,
    Date.now(),
  );
  await work(
    "INSERT INTO timesheets(id,user_id,week_start,start_ms,end_ms,status,updated_at) VALUES(?,?,?,?,?,'APPROVED',?)",
    id(),
    E1,
    weekStart(day(start)),
    start,
    start + 86400000,
    Date.now(),
  );
  await work(
    'INSERT INTO payment_batches(id,created_by,created_at) VALUES(?,?,?)',
    batch,
    admin,
    Date.now(),
  );
  await work(
    'INSERT INTO payment_invoices(id,number,batch_id,user_id,employee_name,employee_email,paid_at,total_cents,created_by) VALUES(?,?,?,?,?,?,?,?,?)',
    invoice,
    'TEST-1',
    batch,
    E1,
    'Test',
    'local@example.test',
    Date.now(),
    12000,
    admin,
  );
  await work('INSERT INTO payment_times VALUES(?,?)', hour, invoice);
  await work(
    "INSERT INTO payment_invoice_items(id,invoice_id,user_id,time_entry_id,work_date,project_id,project_name,account_name,task_label,task_status,pay_basis,units,rate_cents,amount_cents) VALUES(?,?,?,?,?,?,'Audio A','Test','Hour','APPROVED','WORKING_HOUR',1,12000,12000)",
    id(),
    invoice,
    E1,
    hour,
    day(start),
    A,
  );
  const snapshot = async () => {
    const out = {};
    for (const table of [
      'contract_signatures',
      'p5_offers',
      'p5_decisions',
      'time_entries',
      'timesheets',
      'payment_invoices',
      'payment_invoice_items',
      'payment_times',
      'task_entries',
    ]) {
      out[table] = await work('SELECT * FROM ' + table + ' ORDER BY rowid');
    }
    assert.equal(out.payment_invoices[0].total_cents, 12000);
    assert.equal(out.time_entries[0].end_ms - out.time_entries[0].start_ms, 3600000);
    assert.equal(out.p5_decisions.length, 4);
    return out;
  };
  const before = await snapshot();
  await request(wz, E1, 'payroll/preview', { filters: {} }, 403);
  console.log('Reading, versions and pay fixtures', checks);
  const review = (p, o) =>
    post(admin, 'p2.review', { kind: 'publication', subjectId: o.id, confirmed: true }, 200, p);
  const dispatch = (p, r, status) =>
    post(admin, 'p5.dispatch', { retryKey: r.retryKey }, status, p);
  const approved = await post(admin, 'p2.review', mailbox);
  assert.equal((await dispatch('', approved)).simulated, 1);
  assert.equal((await dispatch('', approved)).simulated, 0);
  const home = await publication('', 'Announcement');
  const project = await publication(A, 'Announcement');
  assert((await page(E1, '')).posts.some((row) => row.id === home.id));
  assert((await page(E1, A)).posts.some((row) => row.id === project.id));
  assert(!(await page(E1, B)).posts.some((row) => row.id === project.id));
  assert.equal((await dispatch('', await review('', home))).simulated, 1);
  assert.equal((await dispatch(A, await review(A, project))).simulated, 1);
  assert.equal((await dispatch(A, await review(A, project))).simulated, 0);
  const queued = await review(A, await publication(A, 'Announcement', project.family));
  await post(
    admin,
    'p2.review',
    { kind: 'publication', subjectId: project.id, confirmed: true },
    403,
    A,
  );
  const outreach = await pool('R', { op: 'queue', applicant: C1, hours: 8 });
  await pool('C1', { op: 'withdraw' });
  assert.equal(
    (
      await work(
        'SELECT matching FROM p5_profile_status WHERE ref=?',
        (await career('SELECT ref FROM p5_profiles WHERE applicant=?', C1))[0].ref,
      )
    )[0].matching,
    0,
  );
  assert.equal((await pool('R', { op: 'bench', vetting: 'passed' })).matches.length, 0);
  assert.equal((await pool('R', { op: 'dispatch', id: outreach.id })).state, 'suppressed');
  await pool('R', { op: 'queue', applicant: C1, hours: 1 }, 403);
  await page(E1, A);
  await page(E1, B);
  await post(S3, 'p5.end', { assignment: a.assignment, confirmed: true }, 200, A);
  assert.equal((await dispatch(A, queued)).simulated, 0);
  assert.equal(
    (await work("SELECT state FROM p5_mail_mock WHERE json_extract(payload,'$.projectId')=?", A))[0]
      .state,
    'cancelled',
  );
  await page(E1, A, 403);
  await page(E1, B);
  assert.deepEqual(
    (await work('SELECT account_id FROM account_assignments WHERE user_id=?', E1)).map(
      (r) => r.account_id,
    ),
    [other],
  );
  assert.equal((await page(S3, A)).staffing.coverage[0].gap, 2);
  assert.equal((await page(recruiter, B)).staffing.coverage[0].ready, 1);
  assert.equal((await work('SELECT * FROM p5_exit')).length, 0);
  await assert.rejects(grantAccount(), /workforce_denied/);
  assert.deepEqual(await snapshot(), before);
  console.log('Mail simulation, withdrawal and project end', checks);
  await work(
    'INSERT INTO wz_invites VALUES(?,?,?,?)',
    E1,
    'local@example.test',
    secret(),
    Date.now() + 300000,
  );
  const exit = await post(admin, 'p5.exit', { employeeId: E1, confirmed: true });
  const state = (x, app) => x.checks.find((r) => r.app === app).state;
  assert.equal(state(exit, 'mail'), 'urgent');
  assert.equal(state(exit, 'careers'), 'confirmed');
  await page(E1, B, 401);
  for (const table of ['sessions', 'wz_invites', 'account_assignments', 'project_assignments'])
    assert.equal((await work('SELECT * FROM ' + table + ' WHERE user_id=?', E1)).length, 0);
  assert.equal((await mine()).length, 0);
  assert.equal((await career('SELECT id FROM applicants WHERE id=?', C1)).length, 1);
  const staffExit = await post(admin, 'p5.exit', { employeeId: recruiter, confirmed: true });
  assert.equal(state(staffExit, 'careers'), 'confirmed');
  await pool('R', { op: 'bench' }, 401);
  await stop(server);
  await startServer(W, wz, { ...wEnv, P5_MAIL_FAILURE: '0', WZ_MAILBOX_LOCAL: '0' });
  const retry = await post(admin, 'p5.retry', { exitId: exit.exitId });
  assert.equal(state(retry, 'mail'), 'simulated');
  assert.equal(state(retry, 'leads'), 'urgent');
  assert.deepEqual(await snapshot(), before);
  const mail = await work('SELECT operation,payload,state FROM p5_mail_mock');
  assert.equal(mail.filter((r) => r.operation === 'mail.notify').length, 2);
  assert.equal(mail.filter((r) => r.operation === 'mailbox.request').length, 1);
  assert.equal(mail.filter((r) => r.operation === 'mail.revoke').length, 2);
  assert(!JSON.stringify(mail).includes('@'));
  assert(!JSON.stringify(await work('SELECT * FROM audit_log')).includes(offer.scope));
  await stop(careers);
  await post(admin, 'p5.verify', { applicant: C2, employeeId: E2, confirmed: true }, 503);
  console.log('PASS', checks, 'local HTTP checks and database assertions');
} finally {
  for (const child of children) await stop(child);
  w.close();
  c.close();
}
