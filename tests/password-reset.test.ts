import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('password recovery preserves access, rejects stale links and signs out all sessions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wz-reset-'));
  const dbUrl = 'file:' + join(dir, 'fixture.db');
  const saved = {...process.env};
  const origin = 'https://workplace.acesintelligence.xyz';
  const secret = randomBytes(48).toString('hex');
  const email = 'member@example.test';
  const password = randomBytes(20).toString('hex');
  const old = randomBytes(20).toString('hex');
  execFileSync('node', ['scripts/migrate.mjs'], {env:{PATH:process.env.PATH,NODE_ENV:'test',TURSO_DATABASE_URL:dbUrl}});
  delete process.env.VERCEL;
  Object.assign(process.env, {
    TURSO_DATABASE_URL: dbUrl, VERCEL_ENV:'production', APP_URL:origin,
    CAREERS_ORIGIN:'https://careers.acesintelligence.xyz', CAREERS_WORKZONE_SERVICE_TOKEN:randomBytes(32).toString('hex'),
    WORKZONE_ONBOARDING_RELAY_SECRET:secret,
  });
  const {getClient} = await import('../lib/database');
  const {handle} = await import('../lib/api');
  const {one, stmt, sha, hashPassword} = await import('../lib/auth');
  const {ensureContracts} = await import('../lib/contracts');
  const {ensureDeletionSchema} = await import('../lib/admin-deletion');
  t.after(() => {getClient().close(); process.env=saved; rmSync(dir, {recursive:true,force:true});});
  await ensureContracts();
  await ensureDeletionSchema();
  const post = (path:string, body:object, source=origin) => handle(new Request(origin+'/api/auth/'+path,{
    method:'POST',headers:{origin:source,'content-type':'application/json'},body:JSON.stringify(body)
  }));
  const request = (address:string) => post('forgot-password',{email:address});
  const reset = (token:string, proposed=password) => post('reset-password',{token,password:proposed});
  const sign = (value:string) => createHmac('sha256',secret).update(value).digest('hex');
  const links:string[] = [];
  const kinds:string[] = [];
  t.mock.method(globalThis, 'fetch', async (url:string, init:RequestInit) => {
    const raw = String(init.body), b = JSON.parse(raw);
    assert.equal(url,'https://careers.acesintelligence.xyz/api/v1/workzone/password-reset');
    assert.equal(new Headers(init.headers).get('x-aces-mail-proof'),sign('reset-request/v1:'+raw));
    assert.equal(b.email,email);
    kinds.push(b.kind);
    if (b.kind === 'link') links.push(sign('reset-link/v1:'+b.mailId+':'+b.nonce));
    return Response.json({accepted:true});
  });
  const hash = await hashPassword(old);
  await stmt(`INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES
    ('a','Member',?,?,'EMPLOYEE',1,1),('b','Off','off@example.test',?,'EMPLOYEE',0,1),
    ('c','Pending','pending@example.test',NULL,'EMPLOYEE',1,1)`, email, hash, hash).run();
  await stmt("INSERT INTO user_onboarding VALUES('a',1)").run();
  await stmt("INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES('s','a',?,?)", Date.now(), Date.now()+60000).run();
  await stmt("INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('p','Project','Desc','active',10,20000,'#2563eb','WORKING_HOUR','')").run();
  await stmt("INSERT INTO project_assignments(project_id,user_id) VALUES('p','a')").run();
  assert.equal((await post('forgot-password',{email},'https://other.example.test')).status,403);
  for (const address of ['off@example.test','missing@example.test','pending@example.test']) {
    const res = await request(address);
    assert.equal(res.status,202);
    assert.deepEqual(await res.json(),{ok:true});
  }
  assert.equal(kinds.length,0);
  for (let i=0;i<4;i++) assert.deepEqual(await (await request(email.toUpperCase())).json(),{ok:true});
  assert.equal(links.length,3);
  assert.ok(await one('SELECT 1 FROM sessions WHERE token_hash=?','s'));
  assert.ok(await one('SELECT 1 FROM users WHERE id=? AND password_hash=?','a',hash));
  assert.equal(await one('SELECT 1 FROM wz_password_reset WHERE token_hash=?',links[0]),null);
  await stmt('UPDATE wz_password_reset SET expires_at=0 WHERE token_hash=?',await sha(links[0])).run();
  assert.equal((await reset(links[0])).status,400);
  await stmt("UPDATE users SET email='changed@example.test' WHERE id='a'").run();
  assert.equal((await reset(links[1])).status,400);
  await stmt("UPDATE users SET email=?,password_hash=? WHERE id='a'",email,await hashPassword(old)).run();
  assert.equal((await reset(links[1])).status,400);
  await stmt("UPDATE users SET password_hash=? WHERE id='a'",hash).run();
  assert.equal((await reset(links[1],'short')).status,400);
  assert.equal((await reset(links[1],old)).status,400);
  const result = await reset(links[1]);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('set-cookie'),null);
  assert.equal((await reset(links[1])).status,400);
  assert.equal((await reset(links[2])).status,400);
  assert.deepEqual(kinds,['link','link','link','changed']);
  assert.equal(await one('SELECT 1 FROM sessions'),null);
  assert.ok(await one("SELECT 1 FROM project_assignments WHERE project_id='p' AND user_id='a'"));
  assert.ok(await one("SELECT 1 FROM users WHERE id='a' AND role='EMPLOYEE' AND active=1"));
  assert.ok(await one("SELECT 1 FROM user_onboarding WHERE user_id='a' AND require_password_change=0"));
  assert.equal((await post('login',{email,password:old})).status,401);
  assert.equal((await post('login',{email,password})).status,200);
});
