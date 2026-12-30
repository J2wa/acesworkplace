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
  // Employee corrections are independent of client pricing. Existing rate and
  // approval snapshots remain identical, even for approved and locked weeks.
  const {EMPLOYEE_RATE_SCHEMA}=await import('../lib/employee-rates.ts');
  assert.deepEqual(EMPLOYEE_RATE_SCHEMA,readFileSync('drizzle/0034_employee_rates.sql','utf8').split('--> statement-breakpoint').map(s=>s.trim()));
  const adjust=async()=>Object.fromEntries((await sql('SELECT * FROM work_employee_rates')).map(r=>[r.work_id,r.rate_cents]));
  const employee={...preview,rate:0,scope:{mode:'future'},employeeScope:dated.scope,employeeRate:22000};
  const currentRates=await rates();
  const filters={project:'p',from:'2025-02-02',to:'2025-02-02'};
  const review=()=>call({filters},200,'owner','payroll/preview');
  const oldPayroll=await review();
  const pay=(signature,status)=>call({filters,signature,request_id:randomUUID()},status,'owner','payroll/pay');
  const confirm=(input,result)=>({scope:input.scope,employeeScope:input.employeeScope,revision:result.revision});
  await call({...project,client_rate_cents:0,rate_cents:22000},200,'owner','projects');
  assert.deepEqual(await adjust(),{});
  await call(employee,403,'admin');
  await call(employee,403,'worker');
  await call({...employee,employeeScope:{mode:'from',from:'2999-01-01'}},400);
  await call({...employee,employeeRate:-1},400);
  const trial=await call(employee);
  assert.equal(trial.summary.locked,6);
  assert.equal(trial.summary.before.pay_cents,45000);
  assert.equal(trial.summary.after.pay_cents,66000);
  assert.equal(trial.summary.after.profit_cents,-66000);
  assert.equal(trial.summary.clientCount,0);
  await call({...employee,action:'apply',revision:trial.revision},200);
  assert.deepEqual(await adjust(),{current:22000,tcurrent:22000});
  await call({...employee,action:'apply',revision:trial.revision},409);
  assert.deepEqual(await rates(),currentRates);
  assert.deepEqual(await snapshot(),frozen);
  const {snapshot:workspace,taskPage}=await import('../lib/workspace.ts');
  const actor={id:'owner',role:'ADMIN',email:'owner@example.test'};
  for (const data of [await workspace(actor),await taskPage(actor,new URLSearchParams())]) {
    const t=data.tasks.find(t=>t.id==='current');
    assert.equal(t.hours_status,'APPROVED');
    assert.equal(t.rate_cents,22000);
    assert.equal(data.times.find(t=>t.id==='tcurrent').rate_cents,22000);
    assert.equal(data.times.find(t=>t.id==='tinvoiceOnly').rate_cents,15000);
  }
  const currentWork=await workspace(actor);
  assert.equal(currentWork.profit_rows.find(l=>l.task_id==='current').profit_cents,-66000);
  await pay(oldPayroll.signature,409);
  const fresh=await review();
  assert.equal(fresh.items.find(i=>i.task_id==='current').lines[0].cents,66000);
  const together={...preview,rate:60000,employeeScope:dated.scope,employeeRate:25000};
  const combined=await call(together);
  assert.equal(combined.summary.employeeCount,2);
  assert.equal(combined.summary.clientCount,4);
  assert.equal(combined.summary.after.pay_cents,105000);
  assert.equal(combined.summary.after.profit_cents,195000);
  const combinedProject={...project,client_rate_cents:60000,rate_cents:25000,pricing:confirm(together,combined)};
  await call(combinedProject,403,'admin','projects');
  await call({...combinedProject,rate_cents:25001},409,'owner','projects');
  await call(combinedProject,200,'owner','projects');
  assert.deepEqual(await adjust(),{current:25000,tcurrent:25000});
  assert.deepEqual(await snapshot(),frozen);
  assert.equal((await call({action:'history',id:'p'})).history[0].employeeCount,2);
  // Invoice creation between preview and confirmation must invalidate the plan.
  const race={...employee,rate:60000,employeeRate:30000,employeeScope:preview.scope};
  const pendingChange=await call(race);
  const raceFilters={project:'p',from:'2025-02-01',to:'2025-02-01'};
  const priorInvoice=await call({filters:raceFilters},200,'owner','payroll/preview');
  await call({filters:raceFilters,signature:priorInvoice.signature,request_id:randomUUID()},200,'owner','payroll/pay');
  const afterInvoice=await snapshot();
  await call({...project,client_rate_cents:60000,rate_cents:30000,pricing:confirm(race,pendingChange)},409,'owner','projects');
  const afterRace=await call(race);
  assert.equal(afterRace.summary.locked,8);
  await call({...project,client_rate_cents:60000,rate_cents:30000,pricing:confirm(race,afterRace)},200,'owner','projects');
  assert.deepEqual(await snapshot(),afterInvoice);
  assert.deepEqual(await adjust(),{current:30000,tcurrent:30000});
  assert.equal((await call(race)).summary.employeeCount,0);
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
  // Finalize an adjusted task and check the stored rate and amount in its invoice.
  const perTask={...task,scope:{mode:'future'},employeeRate:21000,employeeScope:preview.scope};
  const taskPlan=await call(perTask);
  await call({...project,id:'q',pay_basis:'TASK',client_rate_cents:90000,rate_cents:21000,
    pricing:confirm(perTask,taskPlan)},200,'owner','projects');
  const qFilters={project:'q',pay_basis:'TASK'};
  const qPreview=await call({filters:qFilters},200,'owner','payroll/preview');
  assert.equal(qPreview.total_cents,21000);
  await call({filters:qFilters,signature:qPreview.signature,request_id:randomUUID()},200,'owner','payroll/pay');
  const invoiceLine=(await sql("SELECT * FROM payment_invoice_items WHERE task_id='TASK'"))[0];
  assert.equal(invoiceLine.rate_cents,21000);
  assert.equal(invoiceLine.amount_cents,21000);
  const protectedPlan=await call({...perTask,employeeRate:26000});
  assert.equal(protectedPlan.summary.employeeCount,0);
  assert.equal(protectedPlan.summary.locked,1);
  await sql("UPDATE projects SET pay_basis='VIDEO_HOUR' WHERE id='q'");
  const videoInput={...task,basis:'VIDEO_HOUR',rate:45000,employeeScope:preview.scope,employeeRate:24000};
  const video=await call(videoInput);
  assert.equal(video.summary.before.pending_cents,7500);
  assert.equal(video.summary.after.pending_cents,12000);
  assert.equal(video.summary.pending,1);
  assert.equal(video.summary.taskCount,1);
  assert.equal(video.summary.after.profit_cents,0);
  // A failure after repricing rolls back both the captured rate and its audit.
  await sql("CREATE TRIGGER fail_update BEFORE UPDATE ON projects BEGIN SELECT RAISE(ABORT,'simulated_failure'); END");
  await call({...project,id:'q',pay_basis:'VIDEO_HOUR',client_rate_cents:45000,
    rate_cents:24000,pricing:confirm(videoInput,video)},500,'owner','projects');
  assert.equal((await rates()).VIDEO_HOUR,90000);
  assert.equal((await adjust()).VIDEO_HOUR,undefined);
  assert.equal((await call({action:'history',id:'q'})).history.length,2);
  assert.deepEqual((await sql("SELECT * FROM payment_invoice_items WHERE task_id='TASK'"))[0],invoiceLine);
  // New hours inherit corrected task pay. Relinking and deletion discard the override.
  await sql(`INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,created_at)
    VALUES('extra','p','worker','current',1000,2000,15000,'manual',1)`);
  assert.equal((await adjust()).extra,30000);
  await sql("UPDATE time_entries SET task_id=NULL WHERE id='extra'");
  assert.equal((await adjust()).extra,undefined);
  await sql("UPDATE time_entries SET task_id='current' WHERE id='extra'");
  assert.equal((await adjust()).extra,30000);
  await sql("DELETE FROM time_entries WHERE id='extra'");
  assert.equal((await adjust()).extra,undefined);
  console.log('Project pricing integration passed');
} finally { db.close();rmSync(dir,{recursive:true,force:true}); }
