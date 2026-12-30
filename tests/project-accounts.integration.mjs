// Isolated pre-upgrade fixture. No connection to an external work platform or production database.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'work-account-'));
const secret = () => randomBytes(24).toString('hex');
const initial = secret(),
  replacement = secret(),
  ownerPassword = secret(),
  login = secret();
process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db');
process.env.WORK_ACCOUNT_CREDENTIALS_KEY = randomBytes(32).toString('hex');
for (const k of [
  'VERCEL',
  'VERCEL_ENV',
  'TURSO_AUTH_TOKEN',
  'ADMIN_EMAIL',
  'ADMIN_PASSWORD_HASH',
  'APP_URL',
])
  delete process.env[k];
const { getClient } = await import('../lib/database.ts');
const { newAccountCredentialStatement } = await import('../lib/account-credentials.ts');
const { handle } = await import('../lib/api.ts');
const { sha, hashPassword } = await import('../lib/auth.ts');
const db = getClient();
const sql = async (sql, ...args) => (await db.execute({ sql, args })).rows;
const tokens = {};
const origin = 'https://workzone.example.test';
const accountPath = 'accounts/project';
let checks = 0;
function send(who, body, path = accountPath, source = origin) {
  return handle(
    new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Origin: source,
        'Content-Type': 'application/json',
        Cookie: 'aces_session=' + (tokens[who] || ''),
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
}
async function call(who, body, status = 200, path = accountPath) {
  const response = await send(who, body, path);
  const j = await response.json();
  assert.equal(response.status, status, body?.action + ' ' + path + ' ' + (j.error || ''));
  if (body?.action !== 'reveal' || status !== 200)
    for (const s of [initial, replacement, ownerPassword]) assert(!JSON.stringify(j).includes(s));
  if (path === 'accounts/credentials' && status === 200)
    assert.match(response.headers.get('Cache-Control'), /private, no-store/);
  checks++;
  return j;
}
const list = (who = 'admin') => call(who, { action: 'list', project_id: 'p' });
const settings = (enabled) => ({ action: 'configure', enabled, project_id: 'p' });
const select = async (account_id, action = 'claim') => {
  const { revision } = (await list()).items.find((a) => a.id === account_id);
  return { project_id: 'p', account_id, revision, action };
};
const credentials = (who, account_id, action = 'read', status = 200, fields = {}) =>
  call(who, { action, account_id, ...fields }, status, 'accounts/credentials');
const migrate = async (name) =>
  db.batch(
    readFileSync('drizzle/' + name, 'utf8')
      .split('--> statement-breakpoint')
      .filter((s) => s.trim()),
    'write',
  );
try {
  const files = readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const f of files.filter((f) => f < '0030')) await migrate(f);
  const pw = await hashPassword(login);
  for (const user of ['admin', 'owner', 'u', 'v', 'manual', 'new', 'off', 'outsider']) {
    await sql(
      'INSERT INTO users(id,name,email,role,password_hash,active,created_at) VALUES(?,?,?,?,?,?,?)',
      user,
      'Name ' + user,
      user + '@example.test',
      ['admin', 'owner'].includes(user) ? 'ADMIN' : 'EMPLOYEE',
      pw,
      +(user !== 'off'),
      Date.now(),
    );
    tokens[user] = secret();
    await sql(
      'INSERT INTO sessions VALUES(?,?,?,?)',
      await sha(tokens[user]),
      user,
      Date.now(),
      Date.now() + 3600000,
    );
  }
  await sql("INSERT INTO wz_owner VALUES(1,'owner')");
  await sql(
    "INSERT INTO projects(id,name,status) VALUES('p','Speech fixture','active'),('q','Other','active')",
  );
  for (const user of ['u', 'v', 'manual', 'new', 'off'])
    await sql("INSERT INTO project_assignments VALUES('p',?)", user);
  await sql("INSERT INTO project_assignments VALUES('q','outsider')");
  await sql("INSERT INTO project_links VALUES('p',1,'https://platform.example.test',0,'')");
  for (const id of ['01', '02', '03', '04', '05', 'other']) {
    await sql(
      'INSERT INTO accounts(id,project_id,name) VALUES(?,?,?)',
      id,
      id === 'other' ? 'q' : 'p',
      'QA-' + id,
    );
    await db.execute(
      newAccountCredentialStatement(id, { username: 'private-' + id, password: initial }),
    );
  }
  await sql("INSERT INTO account_assignments VALUES('01','manual'),('other','outsider')");
  const snapshot = () =>
    sql('SELECT account_id,ciphertext FROM work_account_credentials ORDER BY account_id');
  const before = await snapshot();
  const checkInventory = (...labels) =>
    execFileSync(process.execPath, ['scripts/check-project-accounts.mjs', 'Speech fixture', ...labels], {
      env: process.env,
      stdio: 'pipe',
    }).toString();
  assert.throws(() => checkInventory('QA-01'));
  assert.match(
    checkInventory('QA-01', 'QA-02', 'QA-03', 'QA-04', 'QA-05'),
    /Verified 5 existing accounts and 1 existing assignments/,
  );
  const { releaseProjectAccounts } = await import('../scripts/release-project-accounts.mjs');
  await sql(
    'CREATE TABLE workhub_migrations(name TEXT PRIMARY KEY,checksum TEXT NOT NULL,applied_at INTEGER NOT NULL)',
  );
  const config = JSON.stringify({
    project: 'Speech fixture',
    labels: ['QA-01', 'QA-02', 'QA-03', 'QA-04', 'QA-05'],
  });
  await assert.rejects(
    releaseProjectAccounts(db, config.replace('QA-02', 'QA-99')),
    /Inventory mismatch/,
  );
  assert.equal(
    (await sql("SELECT name FROM sqlite_master WHERE name='work_account_controls'")).length,
    0,
  );
  assert.match(await releaseProjectAccounts(db, config), /1 assigned, 4 available.*flag=1/);
  assert.equal((await sql('SELECT project_id FROM project_account_claiming')).length, 1);
  assert.deepEqual(await snapshot(), before);
  await call('admin', settings(false));
  assert.match(await releaseProjectAccounts(db, config), /preserved.*flag=0/);
  for (const f of files.filter((f) => f > '0033_review_shared_credentials.sql')) await migrate(f);
  const card = async (who, project = 'p') =>
    (await call(who, null, 200, 'workspace')).projects.find((p) => p.id === project);
  assert.equal((await card('admin')).work_action, undefined);
  assert.equal((await card('u')).work_action, 'support');
  assert.equal((await card('manual')).work_action, 'start');
  assert.equal(await card('outsider'), undefined);
  assert.equal((await card('outsider', 'q')).work_action, 'start');
  await call('u', await select('03'), 403);
  await call('u', settings(true), 403);
  await call('admin', settings(true));
  assert.deepEqual(await snapshot(), before);
  assert.equal((await list()).items.length, 5);
  assert.equal((await list('manual')).items.find((a) => a.mine).id, '01');
  assert.equal((await credentials('manual', '01')).username, 'private-01');
  await call('manual', await select('02'), 409);
  await call('outsider', { action: 'list', project_id: 'p' }, 403);
  await call('off', await select('03'), 401);
  await call('u', { ...(await select('03')), account_id: 'other' }, 403);
  await credentials('u', 'other', 'reveal', 403);
  assert.equal((await card('u')).work_action, 'claim');
  const candidate = await select('03');
  assert.equal((await send('u', candidate, accountPath, 'https://foreign.example.test')).status, 403);
  const race = await Promise.all(['u', 'v'].map((who) => send(who, candidate)));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const owner = race[0].ok ? 'u' : 'v',
    loser = owner === 'u' ? 'v' : 'u';
  assert.equal((await card(owner)).work_action, 'start');
  assert.equal((await card(loser)).work_action, 'claim');
  await call(loser, candidate, 409);
  await call(owner, await select('04'), 409);
  await call(owner, await select('03', 'release'), 403);
  await call(owner, { ...(await select('02', 'assign')), user_id: loser }, 403);
  await assert.rejects(
    sql("INSERT OR IGNORE INTO account_assignments VALUES('03',?)", loser),
    /dedicated_taken/,
  );
  await assert.rejects(sql("INSERT INTO account_assignments VALUES('04',?)", owner), /dedicated_taken/);
  await assert.rejects(
    sql("UPDATE account_assignments SET user_id=? WHERE account_id='03'", loser),
    /dedicated_taken/,
  );
  const edit = { id: '03', project_id: 'p', name: 'QA-03', active: 1, employee_ids: [owner] };
  await call('admin', edit, 200, 'accounts');
  await call('admin', { ...edit, employee_ids: [loser] }, 409, 'accounts');
  await call('admin', { ...edit, employee_ids: [] }, 409, 'accounts');
  const profile = await credentials(owner, '03');
  assert.equal(profile.login_url, 'https://platform.example.test/');
  assert(!('password' in profile));
  assert.equal((await credentials(owner, '03', 'reveal')).password, initial);
  await credentials(loser, '03', 'reveal', 403);
  const visible = JSON.stringify(await list(loser));
  for (const privateValue of ['private-', 'Name ', 'ciphertext', 'password', 'login_url', 'owner"'])
    assert(!visible.includes(privateValue));
  assert(!JSON.stringify(await list()).includes('private-'));
  assert(!JSON.stringify(await call(owner, null, 200, 'workspace')).includes('private-'));
  // Two successive batch claims across different dates use the same dedicated assignment.
  await sql("INSERT OR REPLACE INTO project_task_claiming VALUES('p',1,24,1)");
  const realNow = Date.now;
  try {
    for (const offset of [0, 86400000]) {
      Date.now = () => realNow() + offset;
      await sql('UPDATE sessions SET last_seen=?,expires_at=?', Date.now(), Date.now() + 3600000);
      const video_id = 'batch-' + offset;
      await call(
        'admin',
        {
          action: 'add',
          project_id: 'p',
          account_id: '03',
          items: [{ video_id, duration_seconds: 60 }],
        },
        200,
        'claims/pool',
      );
      const [task] = await sql('SELECT id,version FROM task_pool WHERE video_id=?', video_id);
      await call(loser, task, 403, 'claims/claim');
      await call(owner, task, 200, 'claims/claim');
      await call(owner, { id: task.id, version: 2 }, 200, 'claims/complete');
      assert.equal((await list(owner)).items.find((a) => a.mine).id, '03');
    }
  } finally {
    Date.now = realNow;
    await sql('UPDATE sessions SET last_seen=?,expires_at=?', Date.now(), Date.now() + 3600000);
  }
  await call('admin', settings(false));
  await call(loser, await select('02'), 403);
  await call(owner, {}, 200, 'auth/logout');
  await credentials(owner, '03', 'reveal', 401);
  const signedIn = await send(owner, { email: owner + '@example.test', password: login }, 'auth/login');
  assert.equal(signedIn.status, 200);
  tokens[owner] = signedIn.headers.get('set-cookie').split(';')[0].split('=')[1];
  assert.equal((await card(owner)).work_action, 'start');
  assert.equal((await list(owner)).items[0].id, '03');
  assert.equal((await credentials(owner, '03', 'reveal')).password, initial);
  const change = { password: ownerPassword, revision: profile.revision };
  assert.equal(profile.can_update_password, true);
  assert.equal((await credentials('manual', '01')).can_update_password, undefined);
  await credentials('manual', '01', 'update_password', 403, change);
  await credentials(loser, '03', 'update_password', 403, change);
  await credentials('outsider', '03', 'update_password', 403, change);
  await credentials(owner, '03', 'save', 403, { ...change, username: 'other' });
  for (const fields of [{ username: 'other' }, { login_url: 'https://example.test' },
    { rotated: true }, { password: '' }, { revision: undefined }])
    await credentials(owner, '03', 'update_password', 400, { ...change, ...fields });
  await credentials(owner, '03', 'update_password', 409, { ...change, password: initial });
  const saved = await credentials(owner, '03', 'update_password', 200, change);
  assert.equal(saved.revision, profile.revision + 1);
  assert.deepEqual(Object.keys(saved).sort(), ['revision', 'saved']);
  await credentials(owner, '03', 'update_password', 409, { ...change, password: replacement });
  const refreshed = await credentials(owner, '03');
  assert.equal(refreshed.can_update_password, true);
  assert.equal(refreshed.revision, saved.revision);
  assert.equal(refreshed.username, profile.username);
  assert.equal(refreshed.login_url, profile.login_url);
  assert.equal((await credentials('admin', '03')).login_url, '');
  assert.equal((await credentials(owner, '03', 'reveal')).password, ownerPassword);
  assert.equal((await credentials('admin', '03', 'reveal')).password, ownerPassword);
  assert(!JSON.stringify(await snapshot()).includes(ownerPassword));
  assert.equal((await sql("SELECT password_hash FROM users WHERE id=?", owner))[0].password_hash, pw);
  await call('admin', settings(true));
  const secondRace = await Promise.all(
    [await select('04'), await select('05')].map((b) => send(loser, b)),
  );
  assert.deepEqual(secondRace.map((r) => r.status).sort(), [200, 409]);
  await call('admin', await select('02', 'reserve'));
  await call('new', await select('02'), 403);
  await call('admin', await select('02', 'unreserve'));
  await call('admin', await select('02', 'disable'));
  await call('new', await select('02'), 409);
  await call('admin', await select('02', 'enable'));
  const stale = await credentials('admin', '03');
  await call('admin', await select('03', 'release'));
  await credentials(owner, '03', 'reveal', 403);
  await credentials(owner, '03', 'update_password', 403, { ...change, revision: saved.revision });
  const assign = async (status) =>
    call('admin', { ...(await select('03', 'assign')), user_id: 'new' }, status);
  await assign(409);
  await call('admin', await select('03', 'unreserve'), 409);
  await assert.rejects(
    sql("INSERT INTO account_assignments VALUES('03','new')"),
    /dedicated_unavailable/,
  );
  const rotation = {
    username: 'private-03',
    password: replacement,
    rotated: true,
    revision: (await credentials('admin', '03')).revision,
  };
  for (const fields of [{ revision: stale.revision }, { password: ownerPassword }, { rotated: false }])
    await credentials('admin', '03', 'save', 409, { ...rotation, ...fields });
  await credentials('admin', '03', 'save', 400, {
    ...rotation,
    login_url: 'https://user:pass@example.test',
  });
  await credentials('admin', '03', 'save', 200, rotation);
  await call('new', await select('03'), 403);
  await assign(200);
  assert.equal((await card(owner)).work_action, 'claim');
  assert.equal((await card('new')).work_action, 'start');
  await credentials(owner, '03', 'reveal', 403);
  assert.equal((await credentials('new', '03', 'reveal')).password, replacement);
  assert.equal((await credentials('new', '03')).can_update_password, undefined);
  await credentials('new', '03', 'update_password', 403, change);
  const httpUrl = 'http://192.168.1.7:8080/login';
  await sql("UPDATE project_links SET work_url=? WHERE project_id='p'", httpUrl);
  assert.equal((await list()).unsafe, false);
  assert.equal((await list()).http, true);
  assert.equal((await credentials('new', '03')).login_url, httpUrl);
  await sql("UPDATE project_links SET work_url='javascript:alert(1)' WHERE project_id='p'");
  assert.equal((await list()).unsafe, true);
  assert.equal((await card('new')).work_url, '');
  assert.equal((await credentials('new', '03')).login_url, '');
  const editLogin = {
    username: 'private-03',
    password: replacement,
    revision: (await credentials('admin', '03')).revision,
  };
  for (const login_url of ['//example.test', 'http://name:pass@example.test', 'javascript:alert(1)', 'ftp://example.test', 'http:///example.test'])
    await credentials('admin', '03', 'save', 400, { ...editLogin, login_url });
  await credentials('admin', '03', 'save', 200, { ...editLogin, login_url: httpUrl });
  assert.equal((await credentials('new', '03')).login_url, httpUrl);
  await credentials(owner, '03', 'read', 403);
  await sql("DELETE FROM project_assignments WHERE project_id='p' AND user_id='new'");
  assert.equal(await card('new'), undefined);
  await credentials('new', '03', 'read', 403);
  await credentials('new', '03', 'reveal', 403);
  await sql("INSERT INTO project_assignments VALUES('p','new')");
  await credentials('new', '03', 'reveal', 403);
  assert.equal((await list()).items.find((a) => a.id === '03').locked, 1);
  const history = (await list()).history.filter((h) => h.id === '03');
  for (const action of ['claim', 'password updated', 'released', 'rotated', 'reassigned'])
    assert(history.some((h) => h.action === action));
  // Only the verified owner can add logins. Try both a claimed and an assigned first login.
  const extra = async (id, user_id = loser) => ({ ...(await select(id, 'assign')), user_id });
  const primary = (await list(loser)).items.find((a) => a.mine).id;
  const spare = primary === '04' ? '05' : '04';
  const superList = await list('owner');
  assert.equal(superList.canAssignAdditional, true);
  assert.equal(superList.members.find((m) => m.id === loser).account_count, 1);
  assert.equal((await list()).canAssignAdditional, false);
  assert(!(await list()).members.some((m) => m.id === loser));
  assert(!('members' in (await list(loser))));
  await call('admin', await extra('02'), 403);
  await call('owner', await extra('02', 'outsider'), 403);
  await call('owner', await extra('02', 'off'), 403);
  await call('owner', await extra('01'), 409);
  await call('owner', await extra('03'), 409);
  await assert.rejects(
    sql("INSERT INTO additional_work_accounts VALUES('02',?,'admin')", loser),
    /dedicated_unavailable/,
  );
  await call('owner', await select('02', 'reserve'));
  const grant = await extra('02');
  const previousLogins = await snapshot();
  await call('owner', grant);
  await call('owner', grant, 409);
  assert.deepEqual(await snapshot(), previousLogins);
  await call(loser, await select(spare), 409);
  await call('admin', await extra(spare), 403);
  await call('owner', await extra(spare));
  assert.equal((await list('owner')).members.find((m) => m.id === loser).account_count, 3);
  await sql("UPDATE project_links SET work_url=? WHERE project_id='p'", httpUrl);
  assert.match(checkInventory('QA-01', 'QA-02', 'QA-03', 'QA-04', 'QA-05'), /4 existing assignments/);
  await call('admin', settings(false));
  assert.equal((await list(loser)).items.length, 3);
  await call('admin', settings(true));
  assert.equal((await credentials(loser, primary)).can_update_password, true);
  assert.equal((await credentials(loser, '02')).can_update_password, undefined);
  assert.equal((await credentials(loser, '02', 'reveal')).password, initial);
  await credentials('manual', '02', 'reveal', 403);
  await call('admin', await select(spare, 'disable'));
  assert.equal((await card(loser)).work_action, 'start');
  await call('admin', await select(spare, 'enable'));
  assert.match(await releaseProjectAccounts(db, config), /preserved.*flag=1/);
  await call('admin', await select('02', 'release'));
  await credentials(loser, '02', 'reveal', 403);
  assert.equal((await credentials(loser, primary, 'reveal')).password, initial);
  assert.equal((await sql("SELECT * FROM additional_work_accounts WHERE account_id='02'")).length, 0);
  assert.equal((await list()).items.find((a) => a.id === '02').locked, 1);
  await sql("DELETE FROM project_assignments WHERE project_id='p' AND user_id=?", loser);
  assert.deepEqual(await sql('SELECT * FROM additional_work_accounts'), []);
  await credentials(loser, primary, 'read', 403);
  await credentials(loser, spare, 'read', 403);
  const logs = JSON.stringify(await sql('SELECT * FROM audit_log'));
  for (const s of [initial, replacement, ownerPassword, 'private-']) assert(!logs.includes(s));
  assert.deepEqual(
    (await snapshot()).filter((r) => r.account_id !== '03'),
    before.filter((r) => r.account_id !== '03'),
  );
  const editExtra = async (account_id) => credentials('admin', account_id, 'save', 200, {
    username: 'private-' + account_id, password: replacement, rotated: true,
    revision: (await credentials('admin', account_id)).revision,
  });
  await editExtra('02');
  await call('owner', await extra('02', 'manual'));
  await editExtra('01');
  await editExtra('02');
  assert.equal((await credentials('manual', '02', 'reveal')).password, replacement);
  assert.equal((await credentials('manual', '01', 'reveal')).password, replacement);
  await call('admin', await select('01', 'release'));
  assert.equal((await card('manual')).work_action, 'start');
  await credentials('manual', '01', 'read', 403);
  await credentials('manual', '02', 'read');
  // One admin action can grant project membership and a first work account.
  await sql("INSERT INTO projects(id,name,status) VALUES('music','Music','active')");
  await sql("INSERT INTO accounts(id,project_id,name) VALUES('song','music','Song'),('track','music','Track')");
  await db.execute(newAccountCredentialStatement('song', { username: 'private-song', password: initial }));
  const music = () => call('admin', { action: 'list', project_id: 'music' });
  const song = (await music()).items.find(a => a.id === 'song');
  const give = { action: 'assign', project_id: 'music', account_id: 'song', user_id: 'outsider', revision: song.revision };
  const join = { ...give, add_member: true };
  const noNewMember = async () => {
    assert.deepEqual(await sql("SELECT * FROM project_assignments WHERE project_id='music'"), []);
    assert.deepEqual(await sql("SELECT * FROM wz_roles WHERE project_id='music'"), []);
    assert.deepEqual(await sql("SELECT * FROM account_assignments WHERE account_id='song'"), []);
  };
  await call('outsider', join, 403);
  await call('admin', give, 403);
  await call('admin', { ...join, tracking_only: true }, 409);
  await call('admin', { ...join, user_id: 'off' }, 409);
  await sql("INSERT INTO user_onboarding(user_id,require_password_change) VALUES('outsider',1)");
  await call('admin', join, 409);
  await noNewMember();
  await sql("DELETE FROM user_onboarding WHERE user_id='outsider'");
  await sql("CREATE TRIGGER fail_grant BEFORE INSERT ON account_assignments WHEN NEW.account_id='song' BEGIN SELECT RAISE(ABORT,'dedicated_taken'); END");
  await call('admin', join, 409);
  await noNewMember();
  await sql('DROP TRIGGER fail_grant');
  const unchanged = await snapshot();
  await call('admin', join);
  await call('admin', join, 409);
  assert.deepEqual(await snapshot(), unchanged);
  assert.deepEqual((await sql("SELECT project_id FROM project_assignments WHERE user_id='outsider' ORDER BY project_id")).map(r => r.project_id), ['music','q']);
  assert.deepEqual((await sql("SELECT account_id FROM account_assignments WHERE user_id='outsider' ORDER BY account_id")).map(r => r.account_id), ['other','song']);
  assert.equal((await credentials('outsider', 'other', 'reveal')).password, initial);
  assert.equal((await credentials('outsider', 'song', 'reveal')).password, initial);

  // Tracking-only assignment is explicit, admin-only, and cannot bypass dedicated account rules.
  const track = (await music()).items.find(a => a.id === 'track');
  assert.equal(track.tracking_only, 1);
  const log = { ...give, account_id: 'track', revision: track.revision };
  await call('owner', { ...log, tracking_only: true }, 409);
  await sql("INSERT INTO project_assignments VALUES('music','manual')");
  assert.equal((await music()).members.find(m => m.id === 'manual').email, 'manual@example.test');
  const manual = { ...log, user_id: 'manual' };
  await call('admin', manual, 409);
  await call('manual', { ...manual, tracking_only: true }, 403);
  await call('admin', { ...manual, tracking_only: true });
  assert.equal((await music()).items.find(a => a.id === 'track').owners, 1);
  await sql("INSERT INTO accounts(id,project_id,name) VALUES('managed','p','Managed')");
  assert.equal((await list()).items.find(a => a.id === 'managed').tracking_only, 0);
  await call('owner', { ...(await extra('managed', 'manual')), tracking_only: true }, 409);
  // Only explicit Super Admin grants can share logins, even with claiming enabled.
  const songAction = async (action, fields = {}) => ({
    project_id: 'music', account_id: 'song', action,
    revision: (await music()).items.find(a => a.id === 'song').revision,
    ...fields,
  });
  const shareSong = (user_id, fields) => songAction('assign', { user_id, share: true, ...fields });
  const membersOfSong = async () => (await sql(
    "SELECT user_id FROM account_assignments WHERE account_id='song' ORDER BY user_id",
  )).map(m => m.user_id);
  await call('admin', await shareSong('manual'), 403);
  await call('manual', await shareSong('manual'), 403);
  await call('owner', await songAction('assign', { user_id: 'manual' }), 409);
  await call('owner', await shareSong('outsider'), 409);
  await call('owner', await shareSong('new'), 403);
  await call('owner', await shareSong('off', {add_member:true}), 409);
  await assert.rejects(sql("INSERT INTO shared_work_accounts VALUES('song','manual','admin')"), /dedicated_unavailable/);
  await assert.rejects(sql("INSERT INTO account_assignments VALUES('song','manual')"), /dedicated_taken/);
  assert.deepEqual(await membersOfSong(), ['outsider']);
  const priorAccess = await snapshot();
  const firstShare = await shareSong('manual');
  await call('owner', firstShare);
  await call('owner', firstShare, 409);
  await call('owner', await shareSong('manual'), 409);
  await call('owner', await shareSong('new', { add_member: true }));
  assert.deepEqual(await membersOfSong(), ['manual','new','outsider']);
  assert.deepEqual(await snapshot(), priorAccess);
  assert.match(await releaseProjectAccounts(db,config), /0033 verified/);
  for (const who of ['manual','new','outsider']) {
    assert.equal((await credentials(who,'song','reveal')).password, initial);
    assert.equal((await credentials(who,'song')).can_update_password, undefined);
    await credentials(who,'song','update_password',403,change);
    const mine = (await call(who,{action:'list',project_id:'music'})).items.find(a => a.id === 'song');
    assert(mine.mine && mine.shared && !mine.assignees && !mine.owner);
    assert.equal((await card(who,'music')).work_action, 'start');
  }
  await credentials('u','song','reveal',403);
  await call('admin', {action:'configure',project_id:'music',enabled:true});
  await sql("INSERT INTO project_assignments VALUES('music','u')");
  await call('u',await songAction('claim'),409);
  await credentials('u','song','reveal',403);
  await call('admin',await songAction('release'),409);
  await call('owner',await songAction('release'),409);
  const remove = await songAction('remove_member',{user_id:'manual'});
  await call('admin',remove,403);
  await call('owner',remove);
  assert.deepEqual(await membersOfSong(), ['new','outsider']);
  await credentials('manual','song','reveal',403);
  await credentials('outsider','song','reveal',403);
  await call('owner',await shareSong('u'),409);
  await editExtra('song');
  for (const who of ['new','outsider'])
    assert.equal((await credentials(who,'song','reveal')).password, replacement);
  await credentials('manual','song','reveal',403);
  await sql("DELETE FROM project_assignments WHERE project_id='music' AND user_id='new'");
  assert.deepEqual(await membersOfSong(), ['outsider']);
  assert.deepEqual(await sql("SELECT * FROM shared_work_accounts WHERE account_id='song'"), []);
  await credentials('new','song','reveal',403);
  await credentials('outsider','song','reveal',403);
  await credentials('admin','song','save',200,{
    username:'private-song',password:initial,rotated:true,
    revision:(await credentials('admin','song')).revision,
  });
  assert.equal((await credentials('outsider','song','reveal')).password, initial);
  assert.equal((await credentials('outsider','other','reveal')).password, initial);
  const grants = await sql("SELECT actor_id FROM audit_log WHERE action='shared' AND entity_id='song'");
  assert.deepEqual(grants.map(g=>g.actor_id),['owner','owner']);
  // Three older assignments and one recent share, with one recipient already
  // assigned a different login in this project. Never recreate assignment rows.
  await sql("INSERT INTO projects(id,name,status) VALUES('mixed','Mixed','active')");
  const recipients = ['manual','u','v','new'];
  for (const who of [...recipients,'outsider']) {
    await sql("INSERT INTO project_assignments VALUES('mixed',?)",who);
  }
  await sql("INSERT INTO accounts(id,project_id,name) VALUES('legacy','mixed','Tracker'),('existing','mixed','Other')");
  await db.execute(newAccountCredentialStatement('existing',{username:'private-existing',password:initial}));
  await sql("INSERT INTO account_assignments VALUES('existing','manual'),('legacy','manual'),('legacy','u'),('legacy','v')");
  const legacy = async who => (await call(who,{action:'list',project_id:'mixed'})).items.find(a => a.id==='legacy');
  const firstReview = await credentials('owner','legacy');
  assert.equal(firstReview.recipients.length,3);
  await call('owner',{action:'assign',project_id:'mixed',account_id:'legacy',revision:firstReview.revision,
    share:true,tracking_only:true,user_id:'new'});
  const membership = () => sql('SELECT rowid,* FROM account_assignments ORDER BY rowid');
  const peopleBefore = await membership();
  const beforeConversion = await snapshot();
  const tracker = await legacy('new');
  assert(tracker.tracking_only && !tracker.shared);
  assert.equal((await credentials('new','legacy')).configured,false);
  await credentials('u','legacy','reveal',409);
  await credentials('outsider','legacy','read',403);
  const review = await credentials('owner','legacy');
  assert.equal(review.shared_setup,true);
  assert.deepEqual(review.recipients.map(m=>m.id).sort(),[...recipients].sort());
  assert(!('recipients' in (await credentials('admin','legacy'))));
  const saveShared = {username:'private-shared',password:replacement,revision:review.revision,reviewed_member_ids:recipients};
  await credentials('admin','legacy','save',403,saveShared);
  await credentials('manual','legacy','save',403,saveShared);
  for (const fields of [{reviewed_member_ids:undefined},{revision:undefined},{revision:firstReview.revision},
    {reviewed_member_ids:recipients.slice(0,3)},{reviewed_member_ids:['u','v','new','outsider']},
    {reviewed_member_ids:['u','v','new','new']}]) {
    await credentials('owner','legacy','save',409,{...saveShared,...fields});
  }
  await sql("UPDATE users SET active=0 WHERE id='v'");
  await credentials('owner','legacy','save',409,saveShared);
  await sql("UPDATE users SET active=1 WHERE id='v'");
  await assert.rejects(db.execute(newAccountCredentialStatement('legacy',{username:'test',password:initial})),/dedicated_taken/);
  await assert.rejects(sql("INSERT INTO shared_work_accounts VALUES('legacy','u','admin')"),/dedicated_unavailable/);
  // Fail after grant creation and prove the transaction rolls back, including its audit.
  await sql("CREATE TRIGGER fail_shared BEFORE INSERT ON work_account_credentials WHEN NEW.account_id='legacy' BEGIN SELECT RAISE(ABORT,'dedicated_taken'); END");
  await credentials('owner','legacy','save',409,saveShared);
  await sql("DROP TRIGGER fail_shared");
  assert.deepEqual(await snapshot(),beforeConversion);
  assert.equal((await sql("SELECT * FROM shared_work_accounts WHERE account_id='legacy'")).length,1);
  await credentials('owner','legacy','save',200,saveShared);
  await credentials('owner','legacy','save',409,saveShared);
  assert.deepEqual(await membership(),peopleBefore);
  assert.deepEqual((await snapshot()).filter(row=>row.account_id!=='legacy'),beforeConversion);
  assert.equal((await sql("SELECT * FROM shared_work_accounts WHERE account_id='legacy'")).length,4);
  assert.equal((await sql("SELECT * FROM audit_log WHERE entity_id='legacy' AND action='shared login approved'")).length,1);
  for (const who of recipients) {
    const item = await legacy(who);
    assert(item.mine && item.shared && !item.tracking_only && !item.assignees);
    const details = await credentials(who,'legacy');
    assert(details.configured && !details.recipients && !details.can_update_password);
    assert.equal(details.username,saveShared.username);
    assert.equal((await credentials(who,'legacy','reveal')).password,replacement);
    assert.equal((await card(who,'mixed')).work_action,'start');
  }
  await credentials('outsider','legacy','reveal',403);
  assert.equal((await credentials('manual','existing','reveal')).password,initial);
  assert.match(await releaseProjectAccounts(db,config),/0033 verified/);
  await call('owner',{action:'remove_member',project_id:'mixed',account_id:'legacy',user_id:'v',revision:(await legacy('owner')).revision});
  await credentials('v','legacy','reveal',403);
  await credentials('new','legacy','reveal',403);
  await credentials('owner','legacy','save',200,{username:'private-shared',password:initial,rotated:true,
    revision:(await credentials('owner','legacy')).revision});
  await credentials('v','legacy','reveal',403);
  for (const who of ['manual','new','u']) assert.equal((await credentials(who,'legacy','reveal')).password,initial);
  const events = JSON.stringify(await sql("SELECT * FROM audit_log WHERE entity_id='legacy'"));
  for (const secret of [replacement,initial,'private-shared']) assert(!events.includes(secret));
  // An existing project contributor may be a workspace administrator.
  // Their assignment must survive setup without giving them approval rights.
  await sql("INSERT INTO project_assignments VALUES('mixed','admin')");
  await sql("INSERT INTO accounts(id,project_id,name) VALUES('mixed-tracker','mixed','Mixed tracker')");
  await sql("INSERT INTO account_assignments VALUES('mixed-tracker','admin'),('mixed-tracker','manual'),('mixed-tracker','u')");
  await sql("INSERT INTO shared_work_accounts VALUES('mixed-tracker','new','owner')");
  const mixedBefore = await membership();
  const mixedReview = await credentials('owner', 'mixed-tracker');
  const approvedMembers = ['admin', 'manual', 'u', 'new'];
  assert.equal(mixedReview.recipients.length, 4);
  assert(mixedReview.recipients.every(m => m.eligible));
  const sharedLogin = {
    username: 'private-mixed',
    password: replacement,
    revision: mixedReview.revision,
    reviewed_member_ids: approvedMembers,
  };
  await credentials('admin', 'mixed-tracker', 'save', 403, sharedLogin);
  await sql("UPDATE users SET active=0 WHERE id='admin'");
  await credentials('owner', 'mixed-tracker', 'save', 409, sharedLogin);
  await sql("UPDATE users SET active=1 WHERE id='admin'");
  await credentials('owner', 'mixed-tracker', 'save', 200, sharedLogin);
  assert.deepEqual(await membership(), mixedBefore);
  for (const who of approvedMembers) {
    assert.equal((await credentials(who, 'mixed-tracker')).username, sharedLogin.username);
    assert.equal((await credentials(who, 'mixed-tracker', 'reveal')).password, replacement);
  }
  await credentials('outsider', 'mixed-tracker', 'reveal', 403);
  assert.deepEqual(await sql('PRAGMA foreign_key_check'), []);
  console.log(
    'PASS',
    checks,
    'project account API checks, upgrade preservation, competing claims, logout, privacy, rotation and revocation',
  );
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
