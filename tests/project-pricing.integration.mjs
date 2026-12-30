// Exercise the real routes, SQLite triggers, reviews, and payment locks in isolation.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { hoursSignature, midnight } from '../lib/core.mjs';
const dir=mkdtempSync(join(tmpdir(),'pricing-'));
process.env.TURSO_DATABASE_URL='file:'+join(dir,'test.db');
for (const key of ['VERCEL','VERCEL_ENV','TURSO_AUTH_TOKEN','ADMIN_EMAIL','ADMIN_PASSWORD_HASH']) delete process.env[key];
const {handle}=await import('../lib/api.ts');
const {getClient}=await import('../lib/database.ts');
const {sha}=await import('../lib/auth.ts');
const db=getClient();
const sql=async(sql,...args)=>(await db.execute({sql,args})).rows;
const cookies={};
async function call(body,status=200,who='owner',route='projects/pricing') {
  const origin='https://pricing.example.test';
  const response=await handle(new Request(origin+'/api/'+route,{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json',Cookie:'aces_session='+cookies[who]},
    body:JSON.stringify(body)}));
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
}
try {
  for (const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())
    await db.batch(readFileSync('drizzle/'+file,'utf8').split('--> statement-breakpoint').filter(s=>s.trim()),'write');
  for (const user of ['owner','admin','worker']) {
    cookies[user]=randomUUID();
    await sql('INSERT INTO users(id,name,email,role,password_hash,active,created_at) VALUES(?,?,?,?,?,1,?)',
      user,user,user+'@example.test',user==='worker'?'EMPLOYEE':'ADMIN',randomUUID(),Date.now());
    await sql('INSERT INTO sessions VALUES(?,?,?,?)',await sha(cookies[user]),user,Date.now(),Date.now()+3600000);
  }
  await sql("INSERT INTO wz_owner VALUES(1,'owner')");
  await sql("INSERT INTO projects(id,name,status,rate_cents) VALUES('p','Test','active',15000),('q','Other','active',15000)");
  await sql("INSERT INTO project_client_rates VALUES('p',90000),('q',90000)");
  await sql("INSERT INTO accounts(id,project_id,name) VALUES('a','p','Sample')");
  const create=async (id,date,start,hours)=>{
    await sql(`INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,created_at,updated_at,rate_cents)
      VALUES(?,?,'p','a','worker',?,0,'APPROVED',1,1,15000)`,id,date,id);
    await sql(`INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,created_at)
      VALUES(?,'p','worker',?,?,?,15000,'manual',1)`,'t'+id,id,midnight(date)+start*3600000,midnight(date)+(start+hours)*3600000);
    const signature=hoursSignature((await sql('SELECT * FROM task_entries WHERE id=?',id))[0],await sql('SELECT * FROM time_entries WHERE task_id=?',id));
    await sql("INSERT INTO task_hour_reviews VALUES(?,?,'APPROVED','owner',1)",id,signature);
  };
  await create('prior','2025-02-01',23,2);
  await create('current','2025-02-02',2,3);
  await create('invoiceOnly','2025-02-02',6,1);
  await create('paid','2025-02-02',8,1);
  await create('race','2025-02-02',10,1);
  await sql("INSERT INTO payment_batches VALUES('b','owner',1)");
  await sql("INSERT INTO payment_invoices VALUES('i','INV','b','worker','Employee','worker@example.test',1,15000,'','','owner')");
  await sql(`INSERT INTO payment_invoice_items VALUES('item','i','worker',NULL,'tinvoiceOnly','2025-02-02','p','Test','a','Sample','entry','APPROVED','WORKING_HOUR',1,15000,15000)`);
  await sql("INSERT INTO payment_tasks VALUES('paid','i')");
  const project={id:'p',name:'Test',status:'active',pay_basis:'WORKING_HOUR',rate_cents:15000,client_rate_cents:40000,hourly_target:null};
  const preview={id:'p',basis:'WORKING_HOUR',rate:40000,scope:{mode:'unpaid'},action:'preview'};
  const rates=async()=>Object.fromEntries((await sql('SELECT * FROM work_client_rates')).map(r=>[r.work_id,r.rate_cents]));
  const before=await rates();
  await call(project,200,'owner','projects');
  assert.deepEqual(await rates(),before);
  await call(preview,403,'admin');
  await call(preview,403,'worker');
  await call({...preview,basis:'TASK'},409);
  await call({...preview,scope:{mode:'from',from:'2999-01-01'}},400);
  const first=await call(preview);
  assert.equal(first.summary.locked,4);
  await sql("INSERT INTO payment_times VALUES('trace','i')");
  const snapshot=async()=>Promise.all(['payment_invoices','payment_invoice_items','payment_tasks','payment_times','task_hour_reviews','time_entries','task_entries'].map(t=>sql('SELECT * FROM '+t)));
  const frozen=await snapshot();
  await call({...preview,action:'apply',revision:first.revision},409);
  assert.deepEqual(await rates(),before);
  const dated={...preview,scope:{mode:'from',from:'2025-02-02'}};
  const result=await call(dated);
  assert.equal(result.summary.locked,6);
  assert.equal(result.summary.before.profit_cents,225000);
  assert.equal(result.summary.after.profit_cents,75000);
  assert.equal(result.summary.timeCount,1);
  await call({...dated,action:'apply',revision:result.revision});
  assert.deepEqual(await rates(),{...before,current:40000,tcurrent:40000});
  await call({...dated,action:'apply',revision:result.revision},409);
  const next=await call({...preview,rate:0});
  await call({...preview,rate:0,action:'apply',revision:next.revision},409);
  const change={...project,client_rate_cents:0,pricing:{scope:preview.scope,revision:next.revision}};
  await call(change,403,'admin','projects');
  await call(change,200,'owner','projects');
  assert.deepEqual(await rates(),{...before,current:0,tcurrent:0,prior:0,tprior:0});
  assert.deepEqual(await snapshot(),frozen);
  const {history}=await call({action:'history',id:'p'});
  assert.equal(history.length,3);
  assert.equal(history[0].rate,0);
  assert.equal(history[1].scope.from,'2025-02-02');
  assert.equal(history[2].scope.mode,'future');
  assert.equal((await sql("SELECT rate_cents FROM project_client_rates WHERE project_id='q'"))[0].rate_cents,90000);
  // A legacy task with no captured price and a pending video must never mix units.
  await sql("INSERT INTO accounts(id,project_id,name) VALUES('qa','q','Second')");
  for (const basis of ['TASK','VIDEO_HOUR']) {
    await sql(`INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,created_at,updated_at,rate_cents,pay_basis)
      VALUES(?,'2025-02-02','q','qa','worker',?,1800,?,1,1,15000,?)`,basis,basis,basis==='TASK'?'APPROVED':'PENDING',basis);
  }
  await sql("DELETE FROM work_client_rates WHERE work_id='TASK'");
  await sql("UPDATE projects SET pay_basis='TASK' WHERE id='q'");
  const task={...preview,id:'q',basis:'TASK',rate:90000};
  const legacy=await call(task);
  assert.equal(legacy.summary.before.unpriced,1);
  assert.equal(legacy.summary.after.profit_cents,75000);
  await call({...task,action:'apply',revision:legacy.revision});
  assert.equal((await rates()).TASK,90000);
  await sql("UPDATE projects SET pay_basis='VIDEO_HOUR' WHERE id='q'");
  const video=await call({...task,basis:'VIDEO_HOUR',rate:45000});
  assert.equal(video.summary.pending,1);
  assert.equal(video.summary.taskCount,1);
  assert.equal(video.summary.after.profit_cents,0);
  // A failure after repricing rolls back both the captured rate and its audit.
  await sql("CREATE TRIGGER fail_update BEFORE UPDATE ON projects BEGIN SELECT RAISE(ABORT,'simulated_failure'); END");
  await call({...project,id:'q',pay_basis:'VIDEO_HOUR',client_rate_cents:45000,
    pricing:{scope:preview.scope,revision:video.revision}},500,'owner','projects');
  assert.equal((await rates()).VIDEO_HOUR,90000);
  assert.equal((await call({action:'history',id:'q'})).history.length,1);
  console.log('Project pricing integration passed');
} finally { db.close();rmSync(dir,{recursive:true,force:true}); }
