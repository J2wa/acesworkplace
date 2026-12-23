import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('admin settings saves preserve memberships under workforce enforcement and reject new grants', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wz-projects-'));
  const dbUrl = 'file:' + join(dir, 'settings.p2.db');
  const saved = {...process.env};
  const origin = 'http://localhost:3000';
  const env: NodeJS.ProcessEnv = {PATH:process.env.PATH, NODE_ENV:'test', TURSO_DATABASE_URL:dbUrl};
  for (const script of ['scripts/migrate.mjs', 'scripts/enable-p5-triggers.mjs']) {
    execFileSync('node', [script], {env});
  }
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, {TURSO_DATABASE_URL:dbUrl, WZ_FOUNDATION_LOCAL:'1', P5_LOCAL:'1'});
  const {getClient} = await import('../lib/database');
  t.after(() => {getClient().close(); process.env=saved; rmSync(dir, {recursive:true,force:true});});
  const {handle} = await import('../lib/api');
  const {one, stmt, sha, token} = await import('../lib/auth');
  const {ensureContracts} = await import('../lib/contracts');
  await ensureContracts();
  const admin = token(), member = token();
  for (const [who, role, session] of [['admin','ADMIN',admin],['member','EMPLOYEE',member],['other','EMPLOYEE',token()]]) {
    await stmt('INSERT INTO users(id,name,email,role,active,created_at) VALUES(?,?,?,?,1,?)',
      who,who,who+'@example.test',role,Date.now()).run();
    await stmt('INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
      await sha(session),who,Date.now(),Date.now()+600000).run();
  }
  const send = (body:object, session=admin, path='projects') => handle(new Request(origin+'/api/'+path,{
    method:'POST', headers:{origin,cookie:'aces_session='+session,'content-type':'application/json'},body:JSON.stringify(body)
  }));
  const workspace = async () => {
    const result = await handle(new Request(origin+'/api/workspace',{headers:{cookie:'aces_session='+admin}}));
    assert.equal(result.status,200);
    return result.json();
  };
  const project = {name:'Audio',description:'New team',status:'active',pay_basis:'WORKING_HOUR',
    hourly_target:20,rate_cents:15000,client_rate_cents:25000};
  assert.equal((await workspace()).capabilities.workforceManagedProjects,true);
  assert.equal((await send(project,member)).status,403);
  assert.equal((await send({...project,employee_ids:['other']})).status,403);
  assert.equal(await one('SELECT 1 FROM projects'),null);
  const created = await send(project);
  assert.equal(created.status,200);
  const {id} = await created.json();
  assert.ok(id);
  assert.equal(await one('SELECT 1 FROM project_assignments'),null);
  // Membership predates workforce enrollment. Re-inserting it would trip the active P5 trigger.
  await stmt("INSERT INTO project_assignments(project_id,user_id) VALUES(?,'member')",id).run();
  await stmt("INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES(?,'member','Manager',1)",id).run();
  await stmt("INSERT INTO p5_people VALUES('person','member','admin',0)").run();
  const update = {...project,id,name:'Speech QA',description:'Updated',rate_cents:800,
    pay_basis:'TASK',client_rate_cents:1800,task_target:100,hourly_target:null,
    time_tracking_enabled:1,claiming_enabled:1,claim_deadline_hours:12,claim_max_active:2,
    work_enabled:1,work_url:'https://work.example.test/'};
  for (const body of [update,{...update,employee_ids:[]},{...update,employee_ids:['member']}]) {
    assert.equal((await send(body)).status,200);
    assert.ok(await one("SELECT 1 FROM project_assignments WHERE project_id=? AND user_id='member'",id));
    assert.ok(await one("SELECT 1 FROM wz_roles WHERE project_id=? AND user_id='member' AND role='Manager' AND can_approve=1",id));
  }
  assert.equal((await send({...update,name:'Rejected',employee_ids:['member','other']})).status,403);
  assert.equal((await send({id,employee_ids:['other']})).status,403);
  assert.equal((await send({...update,rate_cents:-1})).status,400);
  assert.equal((await send({...update,id:'missing'})).status,404);
  assert.equal((await send({},admin,'users')).status,403);
  assert.equal((await send({},admin,'users/bulk')).status,403);
  const snap = await workspace();
  assert.equal(snap.assignments.length,1);
  assert.equal(snap.projects.length,1);
  const row = snap.projects[0];
  assert.equal(row.name,'Speech QA');
  assert.equal(row.rate_cents,800);
  assert.equal(row.client_rate_cents,1800);
  assert.equal(row.task_target,100);
  assert.equal(row.time_tracking_enabled,1);
  assert.equal(row.claim_deadline_hours,12);
  assert.equal(row.work_url,'https://work.example.test/');
  assert.equal(await one("SELECT 1 FROM project_assignments WHERE user_id='other'"),null);
  assert.equal((await one("SELECT COUNT(*) AS n FROM audit_log WHERE entity='projects' AND entity_id=?",id))?.n,4);
  process.env.P5_LOCAL='0';
  assert.equal((await workspace()).capabilities.workforceManagedProjects,false);
  const legacy = await send({...project,name:'Legacy',employee_ids:['other']});
  assert.equal(legacy.status,200);
  assert.ok(await one("SELECT 1 FROM project_assignments WHERE user_id='other' AND project_id=?",(await legacy.json()).id));
});
