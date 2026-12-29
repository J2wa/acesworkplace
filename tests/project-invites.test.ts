import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('project invites preserve onboarding and assignment gates, quotas, and recipient privacy', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wz-invite-'));
  const saved = { ...process.env };
  const origin = 'http://localhost:3000',
    url = 'file:' + join(dir, 'invite.p2.db');
  for (const script of ['migrate', 'enable-p5-triggers'])
    execFileSync(process.execPath, ['scripts/' + script + '.mjs'], {
      env: { PATH: process.env.PATH, NODE_ENV: 'test', TURSO_DATABASE_URL: url },
    });
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, {
    APP_URL: origin,
    TURSO_DATABASE_URL: url,
    P5_LOCAL: '1',
    WZ_FOUNDATION_LOCAL: '1',
    RESEND_API_KEY: 'test-only',
  });
  const { handle } = await import('../lib/api');
  const { getClient } = await import('../lib/database');
  const { stmt, one, sha, token, hashPassword } = await import('../lib/auth');
  const { ensureContracts } = await import('../lib/contracts');
  const real = global.fetch;
  t.after(() => {
    global.fetch = real;
    process.env = saved;
    getClient().close();
    rmSync(dir, { recursive: true, force: true });
  });
  const outbox: { to: string[]; text: string }[] = [];
  let reject = false;
  global.fetch = async (input, init) => {
    assert.match(String(input), /^https:\/\/api\.resend\.com\/emails(\/batch)?$/);
    if (reject) return Response.json({ error: 'failed' }, { status: 400 });
    const body = JSON.parse(String(init?.body));
    outbox.push(...[body].flat());
    return Response.json(
      Array.isArray(body) ? { data: body.map(() => ({ id: token() })) } : { id: token() },
    );
  };
  const now = Date.now();
  const pwd = 'Testpassword1234!';
  const hash = await hashPassword(pwd);
  async function create(id: string, role = 'EMPLOYEE') {
    const key = token();
    await stmt(
      'INSERT INTO users(id,name,email,role,password_hash,active,created_at) VALUES(?,?,?,?,?,1,?)',
      id,
      id,
      id + '@example.test',
      role,
      hash,
      now,
    ).run();
    await stmt('INSERT INTO sessions VALUES(?,?,?,?)', await sha(key), id, now, now + 600000).run();
    return key;
  }
  const admin = await create('boss', 'ADMIN'),
    a = await create('one'),
    b = await create('two'),
    c = await create('three');
  for (const project of ['audio', 'closed', 'other']) {
    await stmt(
      "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES(?,?, '', ?, 20, 15000, '#2563eb','WORKING_HOUR','')",
      project,
      project,
      project === 'closed' ? 'archived' : 'active',
    ).run();
  }
  async function post(route: string, session: string, body: object, status = 200) {
    const res = await handle(
      new Request(origin + '/api/project-invites/' + route, {
        method: 'POST',
        headers: { origin, cookie: 'aces_session=' + session, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    const data = await res.json();
    assert.equal(res.status, status, route + ' ' + JSON.stringify(data));
    return { data, cookie: res.headers.get('set-cookie')?.split(';')[0].split('=')[1] || '' };
  }
  const manage = async (body: object, status = 200) =>
    (await post('manage', admin, { projectId: 'audio', days: 7, ...body }, status)).data;
  const share = async (limit = 1) => (await manage({ action: 'share', limit })).url.split('#')[1];
  const secret = (index: number) => outbox[index].text.match(/join#([a-f0-9]{64})/)![1];
  const accept = (session: string, token: string, status = 200) =>
    post('accept', session, { token }, status);
  const guest = (body: object, status = 200) => post('guest', '', body, status);
  await post('manage', a, { action: 'list', projectId: 'audio' }, 403);
  await manage({ action: 'share', projectId: 'closed', limit: 2 }, 409);
  await manage({ action: 'share', limit: 0 }, 400);
  await manage({ action: 'email', emails: ['bad'] }, 400);
  assert.equal(
    (
      await manage({
        action: 'email',
        emails: ['one@example.test', 'ONE@example.test', 'two@example.test'],
      })
    ).sent,
    2,
  );
  assert.deepEqual(
    outbox.map((x) => x.to),
    [['one@example.test'], ['two@example.test']],
  );
  assert.notEqual(secret(0), secret(1));
  assert.ok(!JSON.stringify(await manage({ action: 'list' })).includes(secret(0)));
  const inspect = async (token: string, session = '', email?: string) =>
    (await post('guest', session, { action: 'inspect', token, email })).data;
  const returning = await inspect(secret(0), '', 'unrelated@example.test');
  assert.equal(returning.next, 'signin');
  assert.equal(JSON.stringify(returning).includes('example.test'), false);
  assert.equal((await inspect(secret(0), b)).match, false);
  assert.equal((await inspect(secret(0), a)).match, true);
  await guest(
    {
      action: 'register',
      token: secret(0),
      email: 'one@example.test',
      name: 'Different',
      password: 'another-password',
    },
    409,
  );
  assert.equal((await one("SELECT password_hash FROM users WHERE id='one'"))?.password_hash, hash);
  assert.equal(await one("SELECT 1 FROM wz_invite_claims WHERE employee='one'"), null);
  await accept(b, secret(0), 403);
  await accept(a, secret(0));
  await accept(a, secret(0), 409);
  assert.ok(await one("SELECT 1 FROM project_assignments WHERE user_id='one' AND project_id='audio'"));
  const limited = await share();
  await accept(a, limited);
  await accept(b, limited);
  await accept(c, limited, 409);
  const registration = {
    action: 'register',
    name: 'New Employee',
    email: 'new@example.test',
    password: pwd,
  };
  const publicKey = await share(3);
  assert.equal((await inspect(publicKey, '', 'one@example.test')).next, null);
  await guest({ ...registration, token: publicKey }, 403);
  await guest({ action: 'verify', token: publicKey, email: registration.email });
  const revocable = (await manage({ action: 'list' })).items.find(
    (row: { capacity: number }) => row.capacity === 3,
  );
  await manage({ action: 'revoke', id: revocable.id, projectId: 'other' }, 404);
  await manage({ action: 'revoke', id: revocable.id });
  await guest({ ...registration, token: secret(2) }, 410);
  await accept(c, publicKey, 410);
  const expired = await share();
  await stmt('UPDATE wz_project_invites SET expires=0 WHERE digest=?', await sha(expired)).run();
  await accept(c, expired, 410);
  reject = true;
  await manage({ action: 'email', emails: ['failed@example.test'] }, 502);
  assert.ok(await one("SELECT 1 FROM wz_project_invites WHERE state='failed'"));
  reject = false;
  await ensureContracts();
  await stmt("INSERT INTO contract_templates VALUES('doc','Agreement','x','hash','boss',?)", now).run();
  await manage({ action: 'email', emails: ['new@example.test'] });
  await guest({ ...registration, email: 'wrong@example.test', token: secret(3) }, 403);
  assert.equal((await inspect(secret(3), '', 'one@example.test')).next, 'register');
  const newUser = await guest({ ...registration, token: secret(3) });
  assert.ok(newUser.cookie);
  await accept(newUser.cookie, secret(3), 403);
  assert.equal(
    await one('SELECT 1 FROM project_assignments WHERE user_id=?', newUser.data.user.id),
    null,
  );
  await guest({ ...registration, token: secret(3) }, 409);
  await stmt("DELETE FROM contract_templates WHERE id='doc'").run();
  await accept(newUser.cookie, secret(3));
  await accept(newUser.cookie, secret(3), 409);
  const shared = await share(2);
  await guest({ action: 'verify', token: shared, email: 'last@example.test' });
  const last = await guest({ ...registration, email: 'last@example.test', token: secret(4) });
  await accept(last.cookie, shared);
  await accept(c, shared);
  const history = await manage({ action: 'list' });
  assert.ok(
    history.items.some(
      (row: { capacity: number; joined: number }) => row.capacity === 2 && row.joined === 2,
    ),
  );

  // A returning reviewer keeps their original role, work account, credentials and signed document.
  const returningSession = await create('reviewer');
  await stmt("INSERT INTO project_assignments(project_id,user_id) VALUES('other','reviewer')").run();
  await stmt(
    "INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES('other','reviewer','QA',1)",
  ).run();
  await stmt(
    "INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('old-account','other','Old',1,'')",
  ).run();
  await stmt(
    "INSERT INTO account_assignments(account_id,user_id) VALUES('old-account','reviewer')",
  ).run();
  await stmt(
    "INSERT INTO contract_templates VALUES('signed-doc','Agreement','x','doc-hash','boss',?)",
    now,
  ).run();
  await stmt(
    "INSERT INTO contract_assignments(id,template_id,user_id,assigned_at) VALUES('signed-a','signed-doc','reviewer',?)",
    now,
  ).run();
  await stmt(
    `INSERT INTO contract_signatures(assignment_id,signer_name,signer_email,address,method,consent,signed_at,document_sha256,pdf_base64)
    VALUES('signed-a','Reviewer','reviewer@example.test','Manila','typed','I agree',?,'preserved','JVBERi0=')`,
    now,
  ).run();
  const reviewerState = () =>
    one(`SELECT u.id,u.password_hash,r.role,r.can_approve,a.account_id,s.document_sha256,s.signed_at
    FROM users u JOIN project_assignments m ON m.user_id=u.id JOIN wz_roles r ON r.user_id=u.id AND r.project_id=m.project_id
    JOIN account_assignments a ON a.user_id=u.id JOIN contract_assignments c ON c.user_id=u.id
    JOIN contract_signatures s ON c.id=s.assignment_id WHERE u.id='reviewer' AND m.project_id='other'`);
  const before = await reviewerState();
  assert.equal(before?.role, 'QA');
  await manage({ action: 'email', emails: ['REVIEWER@example.test'] });
  assert.equal((await inspect(secret(5))).next, 'signin');
  assert.equal(
    await one("SELECT 1 FROM project_assignments WHERE user_id='reviewer' AND project_id='audio'"),
    null,
  );
  await accept(returningSession, secret(5));
  assert.deepEqual(await reviewerState(), before);
  assert.equal(
    (await one("SELECT count(*) AS total FROM project_assignments WHERE user_id='reviewer'"))?.total,
    2,
  );
  assert.equal(
    (await one("SELECT role FROM wz_roles WHERE user_id='reviewer' AND project_id='audio'"))?.role,
    'Contributor',
  );
  await create('waiting');
  await stmt("UPDATE users SET password_hash=NULL WHERE id='waiting'").run();
  await stmt(
    `INSERT INTO wz_recruitment_onboardings(id,applicant_id,workzone_user_id,identity_resolution,status,applicant_email,applicant_name,invited_by,created_at,updated_at)
       VALUES('pending','candidate','waiting','new_pending_account','onboarding_invited','waiting@example.test','Waiting','boss',?,?)`,
    now,
    now,
  ).run();
  await create('inactive');
  await stmt("UPDATE users SET active=0 WHERE id='inactive'").run();
  await manage({
    action: 'email',
    emails: ['waiting@example.test', 'inactive@example.test', 'boss@example.test'],
  });
  assert.equal((await inspect(secret(6))).next, 'onboarding');
  assert.equal((await inspect(secret(7))).next, 'unavailable');
  assert.equal((await inspect(secret(8))).next, 'unavailable');
  const publicLink = await share(4);
  await guest({ action: 'verify', token: publicLink, email: 'reviewer@example.test' });
  assert.equal((await inspect(secret(9))).next, 'signin');
  assert.equal((await inspect(publicLink)).next, null);
});
