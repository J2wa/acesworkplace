// Isolated local libSQL integration tests. No production data is touched.
import {readFileSync,readdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {randomBytes} from 'node:crypto';import assert from 'node:assert/strict';
import {day,midnight,weekStart,addDays} from '../lib/core.mjs';
// Keep time-sensitive scenarios valid even when tests run just after Manila midnight.
const originalNow=Date.now, testNow=midnight(day().slice(0,7)+'-15')+12*3600000;
let clockTicks=0;
Date.now=()=>testNow+clockTicks++;
const testDir=mkdtempSync(join(tmpdir(),'workhub-test'));
const secret=randomBytes(32).toString('hex'),pass=randomBytes(24).toString('hex'),employeePass=randomBytes(24).toString('hex');
process.env.TURSO_DATABASE_URL='file:'+join(testDir,'test.db');
process.env.BOOTSTRAP_TOKEN=secret;
delete process.env.ADMIN_EMAIL;delete process.env.ADMIN_PASSWORD_HASH;
const {handle}=await import('../lib/api.ts');
const {database,getClient}=await import('../lib/database.ts');
const dispatch=(url,init)=>handle(new Request(url,init));
let checks=0;
try{const db=database;for(const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){for(const sql of readFileSync('drizzle/'+file,'utf8').split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();}
const base='http://workhub.test';async function req(path,body,cookie='',expected=200){const r=await dispatch(base+'/api/'+path,{method:body?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie},...(body?{body:JSON.stringify(body)}:{})});const text=await r.text();assert.equal(r.status,expected,`${path}: ${text.slice(0,400)}`);checks++;return {r,j:(r.headers.get('content-type')??'').includes('json')?JSON.parse(text):text};}
await req('workspace',null,'',401);const setup=await req('auth/setup',{name:'QA Admin',email:'admin@example.com',password:pass,bootstrap_token:secret}),admin=setup.r.headers.get('set-cookie').split(';')[0];await req('auth/setup',{name:'Other',email:'other@example.com',password:pass,bootstrap_token:secret},'',409);
// A hard refresh restores the same authenticated session without another login.
const {restoreWorkspace}=await import('../lib/workspace-session.mjs');
for(let refresh=0;refresh<3;refresh++) {
 const restored=await restoreWorkspace((path)=>dispatch(base+path,{headers:{Cookie:admin}}));
 assert.equal(restored.auth.user.id,setup.j.user.id);assert.equal(restored.data.user.id,setup.j.user.id);checks++;
}
await req('users',{name:'QA Employee',email:'employee@example.com',role:'EMPLOYEE',active:1,password:employeePass},admin);let snapshot=(await req('workspace',null,admin)).j;const employeeId=snapshot.users.find(u=>u.email==='employee@example.com').id;const p=(await req('projects',{name:'QA Project',time_tracking_enabled:1,description:'',status:'active',hourly_target:40,rate_cents:15000,color:'#647c45',employee_ids:[employeeId]},admin)).j.id;
await req('accounts',{project_id:p,name:'cococrunch',active:1,sheet_tab:'',employee_ids:[employeeId]},admin);snapshot=(await req('workspace',null,admin)).j;const account=snapshot.accounts[0].id;const er=await req('auth/login',{email:'employee@example.com',password:employeePass}),employee=er.r.headers.get('set-cookie').split(';')[0];
// Passive updates remain private and do not extend an idle session.
const beforePoll=await db.prepare('SELECT last_seen FROM sessions WHERE user_id=?').bind(employeeId).first();
const passive=(await req('workspace?background=1',null,employee)).j;
assert.equal(passive.users.length,1);assert.equal(passive.user.id,employeeId);
assert.equal((await db.prepare('SELECT last_seen FROM sessions WHERE user_id=?').bind(employeeId).first()).last_seen,beforePoll.last_seen);
await req('workspace?background=1',null,'',401);
const own=(await req('workspace',null,employee)).j;assert.equal(own.users.length,1);assert.equal(own.users[0].id,employeeId);await req('projects',{name:'forbidden'},employee,403);
// Presence is admin-only, tied to the caller's session, and does not extend idle expiry.
await req('admin/presence',null,'',401);await req('admin/presence',null,employee,403);
await req('presence',{},'',401);
await db.prepare('DROP TABLE session_presence').run();await db.prepare('DROP TABLE user_presence').run();
let presence=(await req('admin/presence',null,admin)).j;
assert.equal(presence.users.find(u=>u.id===employeeId).last_active_at,null);
const {sha:presenceSha}=await import('../lib/auth.ts');
const employeeHash=await presenceSha(employee.split('=')[1]);
const idleBefore=await db.prepare('SELECT last_seen FROM sessions WHERE token_hash=?').bind(employeeHash).first();
await req('presence',{user_id:setup.j.user.id},employee);
presence=(await req('admin/presence',null,admin)).j;
assert.equal(presence.users.find(u=>u.id===employeeId).online,1);
assert.equal(presence.users.find(u=>u.id===setup.j.user.id).online,0);
assert.deepEqual(await db.prepare('SELECT last_seen FROM sessions WHERE token_hash=?').bind(employeeHash).first(),idleBefore);
const lastActive=presence.users.find(u=>u.id===employeeId).last_active_at;
const presenceCsrf=await dispatch(base+'/api/presence',{method:'POST',headers:{Cookie:employee,Origin:'https://evil.test'}});assert.equal(presenceCsrf.status,403);
clockTicks+=121000;
assert.equal((await req('admin/presence',null,admin)).j.users.find(u=>u.id===employeeId).online,0);
await req('presence',{},employee);
const otherLogin=await req('auth/login',{email:'employee@example.com',password:employeePass});const otherCookie=otherLogin.r.headers.get('set-cookie').split(';')[0];
await req('presence',{},otherCookie);await req('auth/logout',{},otherCookie);
assert.equal((await req('admin/presence',null,admin)).j.users.find(u=>u.id===employeeId).online,1);
assert.equal((await db.prepare('SELECT count(*) AS n FROM session_presence WHERE token_hash=?').bind(await presenceSha(otherCookie.split('=')[1])).first()).n,0);
await db.prepare('UPDATE users SET active=0 WHERE id=?').bind(employeeId).run();
assert.equal((await req('admin/presence',null,admin)).j.users.find(u=>u.id===employeeId).online,0);
await db.prepare('UPDATE users SET active=1 WHERE id=?').bind(employeeId).run();
await db.prepare('UPDATE sessions SET last_seen=? WHERE token_hash=?').bind(Date.now()-1800001,employeeHash).run();
await req('presence',{},employee,401);
assert.equal((await req('admin/presence',null,admin)).j.users.find(u=>u.id===employeeId).online,0);
assert((await db.prepare('SELECT last_active_at FROM user_presence WHERE user_id=?').bind(employeeId).first()).last_active_at>=lastActive);
await db.prepare('UPDATE sessions SET last_seen=? WHERE token_hash=?').bind(Date.now(),employeeHash).run();
checks+=10;
const otherProject=(await req('projects',{name:'Unassigned project',description:'',status:'active',hourly_target:null,rate_cents:10000,color:'#647c45',employee_ids:[]},admin)).j.id;
await req('timer',{action:'start',project_id:otherProject},employee,403);
// Timer use requires an explicit administrator opt-in for each project.
const timerSettings={name:'Timer controls',description:'',status:'active',hourly_target:40,rate_cents:15000,color:'#647c45',employee_ids:[employeeId]};
const timerProject=(await req('projects',timerSettings,admin)).j.id;
assert.equal((await req('workspace',null,employee)).j.projects.find(p=>p.id===timerProject).time_tracking_enabled,0);
await req('timer',{action:'start',project_id:timerProject},employee,403);
await req('timer',{action:'start',project_id:timerProject},admin,403);
await req('projects',{...timerSettings,id:timerProject,time_tracking_enabled:1},employee,403);
await req('projects',{...timerSettings,id:timerProject,time_tracking_enabled:2},admin,400);
await req('projects',{...timerSettings,id:timerProject,time_tracking_enabled:1},admin);
// Older project clients that omit the flag must preserve the saved setting.
await req('projects',{...timerSettings,id:timerProject},admin);
assert.equal((await req('workspace',null,employee)).j.projects.find(p=>p.id===timerProject).time_tracking_enabled,1);
await req('timer',{action:'start',project_id:timerProject},employee);
await req('projects',{...timerSettings,id:timerProject,time_tracking_enabled:0},admin);
await req('timer',{action:'stop'},employee);
await req('timer',{action:'start',project_id:timerProject},employee,403);
const timerAudit=(await db.prepare("SELECT after_json FROM audit_log WHERE entity='projects' AND entity_id=? AND action='updated' ORDER BY created_at DESC LIMIT 1").bind(timerProject).first());
assert.equal(JSON.parse(timerAudit.after_json).time_tracking_enabled,0);
// Manual time remains separate from the work-timer permission.
await req('time',{project_id:timerProject,start_ms:midnight(addDays(day(),-50))+3600000,end_ms:midnight(addDays(day(),-50))+7200000},employee);
await db.prepare("INSERT INTO users(id,name,email,role,created_at) VALUES('other','Other employee','other@example.com','EMPLOYEE',0)").run();
await db.prepare("INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,created_at,updated_at) VALUES('private-task',?,?,?,?,?,60,0,0)").bind(day(),p,account,'other','PRIVATE-ID').run();
assert(!(await req('workspace',null,employee)).j.tasks.some(t=>t.id==='private-task'));
await req('audit?task=private-task',null,employee,403);
const date=day(),body={date,project_id:p,account_id:account,video_id:'000QA-ID',duration:'0:04:32',status:'PENDING',notes:'Synthetic test',minutes:0};await req('tasks',{...body,id:'private-task',version:1},employee,403);const task=(await req('tasks',body,employee)).j.id;assert(task);const dupe=(await req('tasks',body,employee,409)).j;assert.equal(dupe.existing_id,task);await req('tasks',{...body,video_id:'bad-status',status:'APPROVED'},employee,403);await req('tasks',{...body,video_id:'ignored-duration',duration:'0:99:00'},employee);
await req('tasks',{...body,id:task,version:1,status:'APPROVED'},admin);await req('tasks',{...body,id:task,version:1},employee,409);
const start=midnight(date)+3600000,end=start+3600000;await req('time',{project_id:p,task_id:task,start_ms:start,end_ms:end},employee);await req('time',{project_id:p,start_ms:start+60000,end_ms:end+60000},employee,409);
const minutesTask=(await req('tasks',{...body,date:addDays(date,-1),video_id:'MINUTES-ONLY',minutes:409},employee)).j.id;
const minutesWorkspace=(await req('workspace',null,employee)).j;
const allocated=minutesWorkspace.times.filter(t=>t.task_id===minutesTask);
assert.equal(allocated.reduce((sum,t)=>sum+t.end_ms-t.start_ms,0),409*60000);
assert(allocated.every(t=>day(t.start_ms)===addDays(date,-1)));
const reviewTask=minutesWorkspace.tasks.find(t=>t.id===minutesTask);
await req('task-hours',{task_id:minutesTask,signature:reviewTask.hours_signature,action:'approve'},employee,403);
await req('task-hours',{task_id:minutesTask,signature:'stale',action:'approve'},admin,409);
await req('task-hours',{task_id:minutesTask,signature:reviewTask.hours_signature,action:'approve'},admin);
assert.equal((await req('workspace',null,admin)).j.tasks.find(t=>t.id===minutesTask).hours_status,'APPROVED');
const changed=allocated[0];
await req('time',{id:changed.id,project_id:p,task_id:minutesTask,start_ms:changed.start_ms+60000,end_ms:changed.end_ms},employee);
const afterEdit=(await req('workspace',null,admin)).j.tasks.find(t=>t.id===minutesTask);
assert.equal(afterEdit.hours_status,'PENDING');
await req('task-hours',{task_id:minutesTask,signature:reviewTask.hours_signature,action:'approve'},admin,409);
await req('task-hours',{task_id:minutesTask,signature:afterEdit.hours_signature,action:'return'},admin);
assert.equal((await req('workspace',null,employee)).j.tasks.find(t=>t.id===minutesTask).hours_status,'RETURNED');
// Bulk hours approval checks current working-time signatures for every task.
const reviewSnapshot=(await req('workspace',null,admin)).j;
const reviewTargets=[minutesTask,task].map(taskId=>({task_id:taskId,signature:reviewSnapshot.tasks.find(t=>t.id===taskId).hours_signature}));
await req('task-hours/bulk',{tasks:reviewTargets},employee,403);
await req('task-hours/bulk',{tasks:[]},admin,400);
await req('task-hours/bulk',{tasks:[reviewTargets[0],reviewTargets[0]]},admin,400);
await req('task-hours/bulk',{tasks:[reviewTargets[0],{...reviewTargets[1],signature:'stale'}]},admin,409);
assert.equal((await req('workspace',null,admin)).j.tasks.find(t=>t.id===minutesTask).hours_status,'RETURNED');
const bulkReview=await req('task-hours/bulk',{tasks:reviewTargets},admin);
assert.equal(bulkReview.j.approved,2);
const reviewed=(await req('workspace',null,admin)).j;
assert(reviewTargets.every(target=>reviewed.tasks.find(t=>t.id===target.task_id).hours_status==='APPROVED'));
assert.equal(reviewed.tasks.find(t=>t.id===minutesTask).status,'PENDING');
const reviewAuditCount=(await db.prepare("SELECT COUNT(*) count FROM audit_log WHERE entity='task_hours' AND action='approve'").first()).count;
const repeatReview=await req('task-hours/bulk',{tasks:reviewTargets},admin);
assert.equal(repeatReview.j.approved,0);assert.equal(repeatReview.j.already_approved,2);
assert.equal((await db.prepare("SELECT COUNT(*) count FROM audit_log WHERE entity='task_hours' AND action='approve'").first()).count,reviewAuditCount);
// Edits after approval invalidate the review rather than approving changed time.
await req('time',{id:changed.id,project_id:p,task_id:minutesTask,start_ms:changed.start_ms+120000,end_ms:changed.end_ms},employee);
assert.equal((await req('workspace',null,admin)).j.tasks.find(t=>t.id===minutesTask).hours_status,'PENDING');
await req('task-hours/bulk',{tasks:reviewTargets},admin,409);
checks++;
// Change the project model, while earlier time keeps its working-hour basis.
await req('projects',{id:p,name:'QA Project',description:'',status:'active',hourly_target:40,rate_cents:5000,pay_basis:'TASK',color:'#647c45',employee_ids:[employeeId]},admin);
const perTask=(await req('tasks',{...body,video_id:'PER-TASK',minutes:0},employee)).j.id;
let payTask=(await req('workspace',null,admin)).j.tasks.find(t=>t.id===perTask);
assert.equal(payTask.pay_basis,'TASK');assert.equal(payTask.rate_cents,5000);
// Project opt-in permits only assigned employees' own per-task approvals.
const approvalProject={id:p,name:'QA Project',description:'',status:'active',hourly_target:40,rate_cents:5000,pay_basis:'TASK',color:'#647c45',employee_ids:[employeeId]};
const approveOwn={tasks:[{id:perTask,version:1}]};
assert.equal((await req('workspace',null,employee)).j.projects.find(x=>x.id===p).employee_approval_enabled,0);
await req('task-status',approveOwn,employee,403);
await req('projects',{...approvalProject,employee_approval_enabled:1},employee,403);
await req('projects',{...approvalProject,employee_approval_enabled:1},admin);
await req('projects',approvalProject,admin); // Omission preserves the existing option.
assert.equal((await req('workspace',null,employee)).j.projects.find(x=>x.id===p).employee_approval_enabled,1);
const adminTask=(await req('tasks',{...body,video_id:'ADMIN-OWN-TASK',minutes:0},admin)).j.id;
await req('task-status',{tasks:[...approveOwn.tasks,{id:adminTask,version:1}]},employee,403);
assert.equal((await db.prepare('SELECT status FROM task_entries WHERE id=?').bind(perTask).first()).status,'PENDING');
await req('task-status',{tasks:[{id:minutesTask,version:1}]},employee,403);
await db.prepare('DELETE FROM project_assignments WHERE project_id=? AND user_id=?').bind(p,employeeId).run();
await req('task-status',approveOwn,employee,403);
await req('projects',approvalProject,admin);
await req('task-status',approveOwn,employee);
assert.equal((await db.prepare('SELECT status FROM task_entries WHERE id=?').bind(perTask).first()).status,'APPROVED');
const employeeApprovalAudit=await db.prepare("SELECT actor_id FROM audit_log WHERE entity_id=? AND action='approved'").bind(perTask).first();
assert.equal(employeeApprovalAudit.actor_id,employeeId);
await req('projects',{...approvalProject,employee_approval_enabled:0},admin);
const disabledTask=(await req('tasks',{...body,video_id:'DISABLED-APPROVAL',minutes:0},employee)).j.id;
await req('task-status',{tasks:[{id:disabledTask,version:1}]},employee,403);
await req('task-status',{tasks:[{id:disabledTask,version:1}]},admin);
await req('projects',{id:p,name:'QA Project',description:'',status:'active',hourly_target:40,rate_cents:20000,pay_basis:'VIDEO_HOUR',color:'#647c45',employee_ids:[employeeId]},admin);
const perVideo=(await req('tasks',{...body,video_id:'PER-VIDEO',duration:'0:30:00',minutes:0},employee)).j.id;
await req('tasks',{...body,id:perVideo,version:1,video_id:'PER-VIDEO',duration:'0:30:00',status:'APPROVED'},admin);
payTask=(await req('workspace',null,admin)).j.tasks.find(t=>t.id===perTask);
assert.equal(payTask.pay_basis,'TASK');assert.equal(payTask.rate_cents,5000);
const payroll=(await req('export?kind=payroll',null,admin)).j;
assert(payroll.includes('Per video hour') && payroll.includes('Per task'));
await req('tasks',{...body,date:addDays(date,-1),id:minutesTask,version:1,video_id:'MINUTES-ONLY',minutes:1},employee,409);
// Bulk task entry validates every row before committing tasks and working time.
const bulkDate=addDays(date,-21), bulkBase={...body,date:bulkDate,minutes:30};
const bulkBefore=(await req('workspace',null,employee)).j.tasks.length;
const badBulk=await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'BULK-INVALID-A'},{...bulkBase,video_id:'BULK-INVALID-B',duration:'wrong'}]},employee,400);
assert.match(badBulk.j.error,/Row 2/);
assert.equal((await req('workspace',null,employee)).j.tasks.length,bulkBefore);
await req('tasks/bulk',{tasks:[]},employee,400);
await req('tasks/bulk',{tasks:Array.from({length:101},(_,i)=>({...bulkBase,video_id:'LIMIT-'+i}))},employee,400);
await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'BULK-ROLE',status:'APPROVED'}]},employee,403);
await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'BULK-OWNER',user_id:'other'}]},employee,403);
await req('tasks/bulk',{tasks:[{...bulkBase,project_id:otherProject,video_id:'BULK-UNASSIGNED'}]},employee,403);
await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'BULK-DUP'},{...bulkBase,video_id:'BULK-DUP'}]},employee,409);
await req('tasks/bulk',{tasks:[{...bulkBase,video_id:body.video_id}]},employee,409);
await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'BULK-TOO-MUCH-A',minutes:800},{...bulkBase,video_id:'BULK-TOO-MUCH-B',minutes:800}]},employee,400);
assert.equal((await req('workspace',null,employee)).j.tasks.length,bulkBefore);
const uploaded=await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'000BULK-A'},{...bulkBase,video_id:'000BULK-B',duration:'0:08:00',minutes:45}]},employee);
assert.equal(uploaded.j.count,2);
const bulkWorkspace=(await req('workspace',null,employee)).j;
const bulkTasks=bulkWorkspace.tasks.filter(t=>t.video_id.startsWith('000BULK-'));
assert.equal(bulkTasks.length,2);assert(bulkTasks.every(t=>t.user_id===employeeId&&t.status==='PENDING'&&t.pay_basis==='VIDEO_HOUR'&&t.rate_cents===20000));
const bulkTimes=bulkWorkspace.times.filter(t=>bulkTasks.some(task=>task.id===t.task_id)).sort((a,b)=>a.start_ms-b.start_ms);
assert.equal(bulkTimes.reduce((sum,t)=>sum+t.end_ms-t.start_ms,0),75*60000);assert.equal(bulkTimes[0].end_ms,bulkTimes[1].start_ms);
for(const task of bulkTasks){assert(await db.prepare("SELECT id FROM audit_log WHERE entity_id=? AND action='created'").bind(task.id).first());assert(await db.prepare('SELECT task_id FROM sync_jobs WHERE task_id=?').bind(task.id).first());checks++;}
await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'000BULK-A'}]},employee,409);
// Duplicate maps respect ownership and confirmed updates reuse IDs without adding time.
const mapped=(await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'000BULK-A',minutes:0},{...bulkBase,video_id:'000BULK-B',minutes:0}]},employee,409)).j;
assert.equal(mapped.duplicates.length,2);assert.deepEqual(mapped.duplicates.map(d=>d.row),[1,2]);
assert.equal(mapped.duplicates[0].existing.id,bulkTasks.find(t=>t.video_id==='000BULK-A').id);
const hidden=(await req('tasks',{...body,video_id:'PRIVATE-ID'},employee,409)).j;assert.equal(hidden.existing,null);assert.equal(hidden.existing_id,null);
const hiddenBulk=(await req('tasks/bulk',{tasks:[{...bulkBase,video_id:'PRIVATE-ID',minutes:0}]},employee,409)).j;assert.equal(hiddenBulk.duplicates[0].existing,null);
const adminDuplicate=(await req('tasks',{...body,video_id:'PRIVATE-ID'},admin,409)).j;assert.equal(adminDuplicate.existing.id,'private-task');
const existing=mapped.duplicates[0].existing;
await req('tasks',{...existing,duration:'0:05:00',notes:'Updated after duplicate review',minutes:0},employee);
const updated=(await req('workspace',null,employee)).j;
assert.equal(updated.tasks.filter(t=>t.video_id===existing.video_id).length,1);
assert.equal(updated.tasks.find(t=>t.id===existing.id).notes,'Updated after duplicate review');
assert.deepEqual(updated.times.filter(t=>t.task_id===existing.id),bulkWorkspace.times.filter(t=>t.task_id===existing.id));
await req('tasks',{...existing,duration:'0:05:00',minutes:0},employee,409);
checks+=8;
const maxUpload=await req('tasks/bulk',{tasks:Array.from({length:100},(_,i)=>({...bulkBase,video_id:`BULK-LIMIT-${String(i).padStart(3,'0')}`,minutes:0}))},employee);
assert.equal(maxUpload.j.count,100);checks++;
// Exercise a full 100-task approval batch, with a distinct linked minute for each task.
await req('tasks/bulk',{tasks:Array.from({length:100},(_,i)=>({...bulkBase,video_id:`HOURS-LIMIT-${String(i).padStart(3,'0')}`,minutes:1}))},employee);
const hoursLimitTasks=(await req('workspace',null,admin)).j.tasks.filter(t=>t.video_id.startsWith('HOURS-LIMIT-'));
const hoursLimitPayload={tasks:hoursLimitTasks.map(t=>({task_id:t.id,signature:t.hours_signature}))};
assert.equal(hoursLimitPayload.tasks.length,100);
await req('task-hours/bulk',{tasks:[...hoursLimitPayload.tasks,{task_id:'extra',signature:''}]},admin,400);
const hoursLimitReview=await req('task-hours/bulk',hoursLimitPayload,admin);assert.equal(hoursLimitReview.j.approved,100);
assert.equal((await req('workspace',null,employee)).j.tasks.filter(t=>t.video_id.startsWith('HOURS-LIMIT-')&&t.hours_status==='APPROVED').length,100);
await req('task-hours/bulk',{tasks:[{task_id:perTask,signature:(await req('workspace',null,admin)).j.tasks.find(t=>t.id===perTask).hours_signature}]},admin,400);
await req('task-hours/bulk',{tasks:[{task_id:'does-not-exist',signature:''}]},admin,404);
await req('task-hours/bulk',{tasks:hoursLimitPayload.tasks.slice(0,1)},'',401);
const hoursCsrf=await dispatch(base+'/api/task-hours/bulk',{method:'POST',headers:{Origin:'https://invalid.example','Content-Type':'application/json',Cookie:admin},body:JSON.stringify(hoursLimitPayload)});assert.equal(hoursCsrf.status,403);checks++;
await req('tasks/bulk',{tasks:[bulkBase]},'',401);
const badOriginBulk=await dispatch(base+'/api/tasks/bulk',{method:'POST',headers:{Origin:'https://other.example','Content-Type':'application/json',Cookie:employee},body:JSON.stringify({tasks:[bulkBase]})});assert.equal(badOriginBulk.status,403);checks++;
// Single and batch task-status approval preserve data and reject stale or unauthorized requests.
const approvalDate=addDays(date,-14);
const approvalA=(await req('tasks',{...body,date:approvalDate,video_id:'APPROVAL-A'},employee)).j.id;
const approvalB=(await req('tasks',{...body,date:approvalDate,video_id:'APPROVAL-B'},employee)).j.id;
const statusPayload={tasks:[{id:approvalA,version:1},{id:approvalB,version:1}]};
await req('task-status',statusPayload,employee,403);
await req('task-status',{tasks:[]},admin,400);
await req('task-status',{tasks:[statusPayload.tasks[0],statusPayload.tasks[0]]},admin,400);
await req('task-status',{tasks:[statusPayload.tasks[0],{id:approvalB,version:9}]},admin,409);
assert.equal((await db.prepare('SELECT status FROM task_entries WHERE id=?').bind(approvalA).first()).status,'PENDING');
await req('task-status',statusPayload,admin);
for(const selected of statusPayload.tasks){const row=await db.prepare('SELECT * FROM task_entries WHERE id=?').bind(selected.id).first();assert.equal(row.status,'APPROVED');assert.equal(row.version,2);assert.equal(row.notes,'Synthetic test');assert(await db.prepare("SELECT id FROM audit_log WHERE entity_id=? AND action='approved'").bind(selected.id).first());assert(await db.prepare('SELECT task_id FROM sync_jobs WHERE task_id=?').bind(selected.id).first());checks++;}
await req('task-status',statusPayload,admin,409);
const approvalC=(await req('tasks',{...body,date:approvalDate,video_id:'APPROVAL-C'},employee)).j.id;
await req('task-status',{tasks:[{id:approvalC,version:1}]},admin);
assert.equal((await req('workspace',null,employee)).j.tasks.find(t=>t.id===approvalC).status,'APPROVED');
await req('timer',{action:'start',project_id:p,task_id:perTask},employee);
const runningHoursTask=(await req('workspace',null,admin)).j.tasks.find(t=>t.id===perTask);
await req('task-hours/bulk',{tasks:[{task_id:perTask,signature:runningHoursTask.hours_signature}]},admin,400);
await req('timer',{action:'start',project_id:p},employee,409);await req('timesheets',{week_start:weekStart(date),action:'submit'},employee,400);await req('timer',{action:'stop'},employee);
await req('timesheets',{week_start:weekStart(date),action:'submit'},employee);await req('tasks/bulk',{tasks:[{...body,video_id:'BULK-LOCKED'}]},employee,409);await req('task-status',{tasks:[{id:task,version:2}]},admin,409);await req('time',{project_id:p,start_ms:start-3600000,end_ms:start},employee,409);await req('timesheets',{week_start:weekStart(date),user_id:employeeId,action:'approve'},admin);await req('timesheets',{week_start:weekStart(date),user_id:employeeId,action:'return',comment:'Check hours'},admin);await req('time',{project_id:p,start_ms:start-3600000,end_ms:start},employee);
const exp=await dispatch(base+'/api/export?format=xlsx',{headers:{Cookie:employee}});assert.equal(exp.status,200);assert.equal((new Uint8Array(await exp.arrayBuffer()))[0],80);checks++;const history=(await req('audit?task='+task,null,employee)).j;assert(history.length>=2);
const csrf=await dispatch(base+'/api/timer',{method:'POST',headers:{Origin:'https://invalid.example','Content-Type':'application/json',Cookie:employee},body:JSON.stringify({action:'start',project_id:p})});assert.equal(csrf.status,403);checks++;
// Admin-selected owners, project-specific fields, and deletion permissions.
const logDate=addDays(date,-7);
const logBody={date:logDate,project_id:p,account_id:account,status:'PENDING'};
await req('tasks',{...logBody,video_id:'NO-VIDEO-DURATION'},employee,400);
await req('tasks',{...logBody,video_id:'BAD-VIDEO-DURATION',duration:'bad'},employee,400);
await req('projects',{id:p,name:'QA Project',description:'',status:'active',hourly_target:40,rate_cents:5000,pay_basis:'TASK',color:'#647c45',employee_ids:[employeeId]},admin);
const adminForEmployee=(await req('tasks',{...logBody,video_id:'ADMIN-FOR-EMPLOYEE',user_id:employeeId,notes:'Optional note',duration:'bad',minutes:60},admin)).j.id;
let logWorkspace=(await req('workspace',null,admin)).j;
assert.equal(logWorkspace.tasks.find(t=>t.id===adminForEmployee).user_id,employeeId);
assert.equal(logWorkspace.tasks.find(t=>t.id===adminForEmployee).duration_seconds,0);
assert(!logWorkspace.times.some(t=>t.task_id===adminForEmployee));
await req('tasks',{...logBody,video_id:'FORGED-OWNER',user_id:'other'},employee,403);
await req('tasks',{...logBody,video_id:'MISSING-OWNER',user_id:'missing'},admin,400);
await db.prepare("UPDATE users SET active=0 WHERE id='other'").run();
await req('tasks',{...logBody,video_id:'INACTIVE-OWNER',user_id:'other'},admin,400);
await db.prepare("UPDATE users SET active=1 WHERE id='other'").run();
const otherTask=(await req('tasks',{...logBody,video_id:'OTHER-OWNER',user_id:'other'},admin)).j.id;
await req('tasks/delete',{id:otherTask,version:1},employee,403);
await req('tasks/delete',{id:otherTask,version:1},admin);
await req('tasks/delete',{id:adminForEmployee,version:99},employee,409);
await req('tasks/delete',{id:adminForEmployee,version:1},employee);
assert(await db.prepare("SELECT id FROM audit_log WHERE entity_id=? AND action='deleted'").bind(adminForEmployee).first());
await req('tasks/delete',{id:adminForEmployee,version:1},employee,404);
await req('projects',{id:p,name:'QA Project',description:'',status:'active',hourly_target:40,rate_cents:5000,pay_basis:'WORKING_HOUR',color:'#647c45',employee_ids:[employeeId]},admin);
const workTask=(await req('tasks',{...logBody,video_id:'WORKING-FOR-EMPLOYEE',user_id:employeeId,minutes:30},admin)).j.id;
logWorkspace=(await req('workspace',null,admin)).j;
let workTime=logWorkspace.times.find(t=>t.task_id===workTask);
assert.equal(workTime.user_id,employeeId);assert.equal(workTime.end_ms-workTime.start_ms,30*60000);
await req('task-hours',{task_id:workTask,signature:logWorkspace.tasks.find(t=>t.id===workTask).hours_signature,action:'approve'},admin);
await req('time/delete',{id:workTime.id},admin);
assert.notEqual((await req('workspace',null,admin)).j.tasks.find(t=>t.id===workTask).hours_status,'APPROVED');
await req('tasks/bulk',{tasks:[{...logBody,video_id:'BULK-EMPLOYEE',user_id:employeeId,minutes:15},{...logBody,video_id:'BULK-OTHER',user_id:'other',minutes:20}]},admin);
logWorkspace=(await req('workspace',null,admin)).j;
const employeeBulk=logWorkspace.tasks.find(t=>t.video_id==='BULK-EMPLOYEE'),otherBulk=logWorkspace.tasks.find(t=>t.video_id==='BULK-OTHER');
const employeeBulkTime=logWorkspace.times.find(t=>t.task_id===employeeBulk.id),otherBulkTime=logWorkspace.times.find(t=>t.task_id===otherBulk.id);
assert.equal(employeeBulkTime.user_id,employeeId);assert.equal(otherBulkTime.user_id,'other');
assert(employeeBulkTime.start_ms < otherBulkTime.end_ms && otherBulkTime.start_ms < employeeBulkTime.end_ms); // Separate owners may overlap.
await req('time/delete',{id:otherBulkTime.id},employee,403);
await req('time/delete',{id:employeeBulkTime.id},employee);
await req('tasks/delete',{id:otherBulk.id,version:1},admin);
assert.equal(await db.prepare('SELECT id FROM time_entries WHERE task_id=?').bind(otherBulk.id).first(),null);
assert.equal(await db.prepare('SELECT task_id FROM sync_jobs WHERE task_id=?').bind(otherBulk.id).first(),null);
const lockedTask=(await req('tasks',{...logBody,video_id:'DELETE-LOCKED',minutes:10},employee)).j.id;
await req('timesheets',{week_start:weekStart(logDate),action:'submit'},employee);
const lockedTime=(await req('workspace',null,employee)).j.times.find(t=>t.task_id===lockedTask);
await req('tasks/delete',{id:lockedTask,version:1},employee,409);
await req('time/delete',{id:lockedTime.id},admin,409);
await req('tasks/delete',{id:lockedTask,version:1},'',401);
const deleteCsrf=await dispatch(base+'/api/tasks/delete',{method:'POST',headers:{Origin:'https://invalid.example','Content-Type':'application/json',Cookie:admin},body:JSON.stringify({id:lockedTask,version:1})});assert.equal(deleteCsrf.status,403);checks++;
await req('timesheets',{week_start:weekStart(logDate),user_id:employeeId,action:'return',comment:'Correct log'},admin);
await req('tasks/delete',{id:lockedTask,version:1},employee);
const runningTask=(await req('tasks',{...logBody,date,video_id:'DELETE-RUNNING'},employee)).j.id;
await req('timer',{action:'start',project_id:p,task_id:runningTask},employee);
await req('tasks/delete',{id:runningTask,version:1},admin,409);
await req('timer',{action:'stop'},employee);
await req('tasks/delete',{id:runningTask,version:1},admin);
// Employee account edits and atomic deletion use an isolated current-month project.
const mutationProject=(await req('projects',{name:'Task mutation QA',status:'active',hourly_target:null,rate_cents:1000,pay_basis:'TASK',color:'#2563eb',employee_ids:[employeeId]},admin)).j.id;
const mutationAccount = async (name,employee_ids=[employeeId]) => { await req('accounts',{project_id:mutationProject,name,active:1,sheet_tab:name,employee_ids},admin); return (await db.prepare('SELECT id FROM accounts WHERE project_id=? AND name=?').bind(mutationProject,name).first()).id; };
const ma=await mutationAccount('Original'),mb=await mutationAccount('Destination'),mc=await mutationAccount('Unassigned',[]);
const mutationBody={date,project_id:mutationProject,account_id:ma,status:'PENDING',minutes:0,notes:'Mutation test'};
const createMutation=async(video_id,extra={})=>(await req('tasks',{...mutationBody,video_id,...extra},employee)).j.id;
const moving=await createMutation('MOVE');
await req('tasks',{...mutationBody,id:moving,version:1,video_id:'MOVE',account_id:mc},employee,403);
await req('tasks',{...mutationBody,id:moving,version:1,video_id:'MOVE',account_id:account},employee,400);
await createMutation('DUPLICATE',{account_id:mb});
await req('tasks',{...mutationBody,id:moving,version:1,video_id:'DUPLICATE',account_id:mb},employee,409);
assert.equal((await db.prepare('SELECT account_id FROM task_entries WHERE id=?').bind(moving).first()).account_id,ma);
await req('tasks',{...mutationBody,id:moving,version:1,video_id:'MOVE',account_id:mb},employee);
assert.equal((await db.prepare('SELECT account_id FROM task_entries WHERE id=?').bind(moving).first()).account_id,mb);
await req('tasks',{...mutationBody,id:moving,version:1,video_id:'STALE'},employee,409);
await req('tasks',{...mutationBody,id:moving,version:2,video_id:'MOVE',status:'APPROVED'},employee,403);
const foreign=(await req('tasks',{...mutationBody,video_id:'FOREIGN',user_id:'other'},admin)).j.id;
await req('tasks',{...mutationBody,id:foreign,version:1,video_id:'FOREIGN'},employee,403);
const eligible=await createMutation('ELIGIBLE'),approved=await createMutation('APPROVED');
// An approval after selection invalidates both stale versions and refreshed approved rows.
await req('task-status',{tasks:[{id:approved,version:1}]},admin);
await req('tasks',{...mutationBody,id:approved,version:2,video_id:'APPROVED'},employee,409);
await req('tasks/bulk-delete',{tasks:[{id:eligible,version:1},{id:approved,version:1}]},employee,409);
assert(await db.prepare('SELECT 1 FROM task_entries WHERE id=?').bind(eligible).first());
assert.equal(await db.prepare("SELECT 1 FROM audit_log WHERE entity_id=? AND action='deleted'").bind(eligible).first(),null);
await req('tasks/delete',{id:approved,version:2},employee,409);
await req('tasks/delete',{id:approved,version:2},admin,409);
const previousMonth=await createMutation('PREVIOUS-MONTH',{date:addDays(date.slice(0,7)+'-01',-1)});
await req('tasks/delete',{id:previousMonth,version:1},employee,409);
await req('tasks/bulk-delete',{tasks:[{id:eligible,version:1},{id:foreign,version:1}]},employee,403);
await req('tasks/bulk-delete',{tasks:[{id:eligible,version:1},{id:eligible,version:1}]},employee,400);
await req('tasks/bulk-delete',{tasks:[]},employee,400);
await req('tasks/bulk-delete',{tasks:Array.from({length:101},(_,i)=>({id:String(i),version:1}))},employee,400);
await req('tasks/bulk-delete',{tasks:[{id:eligible}]},employee,400);
const skipped=await createMutation('SKIPPED',{status:'SKIPPED (NO CHANGES)'});
const returned=await createMutation('RETURNED');
await db.prepare("UPDATE task_entries SET status='RETURNED',version=version+1 WHERE id=?").bind(returned).run();
const mutationReviewed=await createMutation('REVIEWED');
await db.prepare("INSERT INTO task_hour_reviews(task_id,signature,status,reviewed_by,reviewed_at) VALUES(?,'test','APPROVED',?,?)").bind(mutationReviewed,setup.j.user.id,Date.now()).run();
await req('tasks/delete',{id:mutationReviewed,version:1},employee,409);
await req('tasks',{...mutationBody,id:mutationReviewed,version:1,video_id:'REVIEWED'},employee,409);
// Destination cleanup is durable and a second move cannot overwrite its tombstone.
await db.prepare("UPDATE projects SET spreadsheet_id='fake-test-sheet' WHERE id=?").bind(mutationProject).run();
const syncMove=await createMutation('SYNC-MOVE');
await req('tasks',{...mutationBody,id:syncMove,version:1,video_id:'SYNC-MOVE',account_id:mb},employee);
const tombstone=await db.prepare('SELECT * FROM deleted_task_sync WHERE task_id=?').bind(syncMove).first();
assert.equal(tombstone.sheet_tab,'Original');assert.equal(tombstone.spreadsheet_id,'fake-test-sheet');
await req('tasks',{...mutationBody,id:syncMove,version:2,video_id:'SYNC-MOVE',account_id:ma},employee,409);
await req('tasks/delete',{id:syncMove,version:2},employee,409);
// Failure after the first deletion must roll back cleanup, audit and outbox writes.
await req('tasks/bulk-delete',{tasks:[{id:eligible,version:1},{id:approved,version:2}]},employee,409);
assert.equal(await db.prepare('SELECT 1 FROM deleted_task_sync WHERE task_id=?').bind(eligible).first(),null);
assert(await db.prepare('SELECT 1 FROM sync_jobs WHERE task_id=?').bind(eligible).first());
const deletedBatch=(await req('tasks/bulk-delete',{tasks:[{id:eligible,version:1},{id:skipped,version:1},{id:returned,version:2}]},employee)).j;
assert.equal(deletedBatch.deleted,3);
for (const target of [eligible,skipped,returned]) {
 assert.equal(await db.prepare('SELECT 1 FROM task_entries WHERE id=?').bind(target).first(),null);
 assert(await db.prepare('SELECT 1 FROM deleted_task_sync WHERE task_id=?').bind(target).first());
 assert(await db.prepare("SELECT 1 FROM audit_log WHERE entity_id=? AND action='deleted'").bind(target).first());
}
checks+=15;

// Failure archives a per-task entry for its owner and keeps it out of active work and pay.
const failTarget=await createMutation('FAIL-ARCHIVE');
await req('tasks/fail',{id:failTarget,version:1},employee,403);
await req('tasks/fail',{id:failTarget,version:2},admin,409);
await req('tasks/fail',{id:failTarget,version:1,reason:'Review did not pass'},admin);
await req('tasks/fail',{id:foreign,version:1},admin);
await req('tasks/return',{id:failTarget,version:2,reason:'Reopen'},admin,409);
await req('tasks/delete',{id:failTarget,version:2},admin,409);
await req('tasks/archive',null,admin,403);
const archivedTasks=(await req('tasks/archive',null,employee)).j;
assert.equal(archivedTasks.total,1);
assert.equal(archivedTasks.tasks[0].id,failTarget);
assert.match(archivedTasks.tasks[0].notes,/Review did not pass/);
assert.equal(archivedTasks.tasks[0].project,'Task mutation QA');
assert.equal((await req('tasks?search=FAIL-ARCHIVE',null,admin)).j.total,0);
assert.equal((await req('tasks?search=FAIL-ARCHIVE',null,employee)).j.total,0);
assert(!(await req('workspace',null,admin)).j.tasks.some(t=>t.id===failTarget));
assert(!(await req('export?kind=tasks&format=csv',null,admin)).j.includes('FAIL-ARCHIVE'));
assert(!(await req('export?kind=payroll&format=csv',null,admin)).j.includes('FAIL-ARCHIVE'));
assert(await db.prepare("SELECT 1 FROM audit_log WHERE entity_id=? AND action='failed'").bind(failTarget).first());

// Mass fail and mass return enforce admin access, validation, and atomic rollback.
const bulkFailA=await createMutation('BULK-FAIL-A');
const bulkFailB=await createMutation('BULK-FAIL-B');
await req('tasks/bulk-fail',{tasks:[{id:bulkFailA,version:1}],reason:'No'},employee,403);
await req('tasks/bulk-return',{tasks:[{id:bulkFailA,version:1}],reason:'No'},employee,403);
await req('tasks/bulk-fail',{tasks:[]},admin,400);
await req('tasks/bulk-fail',{tasks:[{id:bulkFailA,version:1},{id:bulkFailA,version:1}]},admin,400);
await req('tasks/bulk-return',{tasks:[{id:bulkFailA,version:1}],reason:''},admin,400);
// Atomic rollback on bulk-fail when any task is already FAILED or stale.
await req('tasks/bulk-fail',{tasks:[{id:bulkFailA,version:1},{id:failTarget,version:2}],reason:'Mixed batch'},admin,409);
assert.equal((await db.prepare('SELECT status,version FROM task_entries WHERE id=?').bind(bulkFailA).first()).status,'PENDING');
await req('tasks/bulk-fail',{tasks:[{id:bulkFailA,version:1},{id:bulkFailB,version:99}],reason:'Stale batch'},admin,409);
assert.equal((await db.prepare('SELECT status,version FROM task_entries WHERE id=?').bind(bulkFailA).first()).version,1);
// Atomic rollback on bulk-return when any task is already FAILED.
await req('tasks/bulk-return',{tasks:[{id:bulkFailA,version:1},{id:failTarget,version:2}],reason:'Mixed return'},admin,409);
assert.equal((await db.prepare('SELECT status,version FROM task_entries WHERE id=?').bind(bulkFailA).first()).status,'PENDING');
// Successful bulk-return updates both tasks and linked hour reviews.
const bulkReturnRes=await req('tasks/bulk-return',{tasks:[{id:bulkFailA,version:1},{id:bulkFailB,version:1}],reason:'Needs QC recheck'},admin);
assert.equal(bulkReturnRes.j.count,2);
for(const tid of [bulkFailA,bulkFailB]){
 const row=await db.prepare('SELECT status,notes,version FROM task_entries WHERE id=?').bind(tid).first();
 assert.equal(row.status,'RETURNED');
 assert.equal(row.version,2);
 assert.match(row.notes,/Needs QC recheck/);
 assert.equal((await db.prepare('SELECT status FROM task_hour_reviews WHERE task_id=?').bind(tid).first()).status,'RETURNED');
}
// Successful bulk-fail archives both returned tasks atomically.
const bulkFailRes=await req('tasks/bulk-fail',{tasks:[{id:bulkFailA,version:2},{id:bulkFailB,version:2}],reason:'Failed batch QA'},admin);
assert.equal(bulkFailRes.j.count,2);
for(const tid of [bulkFailA,bulkFailB]){
 const row=await db.prepare('SELECT status,notes,version FROM task_entries WHERE id=?').bind(tid).first();
 assert.equal(row.status,'FAILED');
 assert.equal(row.version,3);
 assert.match(row.notes,/Failed batch QA/);
}
// Admins can also bulk-fail VIDEO_HOUR and WORKING_HOUR entries; linked working time stays excluded.
const failBasisDate=addDays(date,-14);
const videoFailTask=(await req('tasks',{...body,date:failBasisDate,video_id:'FAIL-VIDEO-HOUR',duration:'0:20:00',minutes:0},employee)).j.id;
const workingFailProject=(await req('projects',{name:'Fail working QA',status:'active',hourly_target:10,rate_cents:10000,pay_basis:'WORKING_HOUR',color:'#2563eb',employee_ids:[employeeId]},admin)).j.id;
await req('accounts',{project_id:workingFailProject,name:'Working QA',active:1,sheet_tab:'Working QA',employee_ids:[employeeId]},admin);
const workingFailAccount=(await db.prepare('SELECT id FROM accounts WHERE project_id=? AND name=?').bind(workingFailProject,'Working QA').first()).id;
const workingFailTask=(await req('tasks',{date:failBasisDate,project_id:workingFailProject,account_id:workingFailAccount,video_id:'FAIL-WORKING-HOUR',status:'PENDING',minutes:25,notes:'Hourly fail test'},employee)).j.id;
assert((await req('workspace',null,admin)).j.times.some(t=>t.task_id===workingFailTask));
const basisFailRes=await req('tasks/bulk-fail',{tasks:[{id:videoFailTask,version:1},{id:workingFailTask,version:1}],reason:'Failed non-task batch'},admin);
assert.equal(basisFailRes.j.count,2);
const wsAfterBasisFail=(await req('workspace',null,admin)).j;
assert(!wsAfterBasisFail.tasks.some(t=>t.id===videoFailTask||t.id===workingFailTask));
assert(!wsAfterBasisFail.times.some(t=>t.task_id===workingFailTask));
const payrollAfterBasisFail=(await req('export?kind=payroll&format=csv',null,admin)).j;
assert(!payrollAfterBasisFail.includes('FAIL-VIDEO-HOUR')&&!payrollAfterBasisFail.includes('FAIL-WORKING-HOUR'));
const timesheetsAfterBasisFail=(await req(`export?kind=timesheets&format=csv&from=${failBasisDate}&to=${failBasisDate}`,null,admin)).j;
assert(!timesheetsAfterBasisFail.includes('Fail working QA'));
const updatedArchive=(await req('tasks/archive',null,employee)).j;
for(const tid of [bulkFailA,bulkFailB,videoFailTask,workingFailTask]) assert(updatedArchive.tasks.some(t=>t.id===tid));
checks+=14;

const targetProject={id:mutationProject,name:'Task mutation QA',status:'active',hourly_target:null,task_target:75,rate_cents:1000,pay_basis:'TASK',color:'#2563eb',employee_ids:[employeeId]};
await req('projects',targetProject,admin);
assert.equal((await req('workspace',null,employee)).j.projects.find(p=>p.id===mutationProject).task_target,75);

// Health is admin-only and incomplete metrics cannot report a healthy system.
await req('admin/database-health',null,employee,403);
await req('admin/database-health',null,'',401);
const health=(await req('admin/database-health',null,admin)).j;
assert.equal(health.database.connected,true);
assert(health.database.bytes>0);
assert.equal(health.status,'Unknown');
const initialFetch = globalThis.fetch;
const healthEnv = {
  TURSO_PLATFORM_API_TOKEN:'test-turso-token',TURSO_ORGANIZATION_SLUG:'test-org',
  VERCEL_USAGE_TOKEN:'test-vercel-token',VERCEL_USAGE_TEAM_ID:'team_test',VERCEL_FUNCTION_INVOCATION_BUDGET:'1000',
};
const initialHealthEnv = Object.fromEntries(Object.keys(healthEnv).map(key=>[key,process.env[key]]));
Object.assign(process.env,healthEnv);
try {
  let blocked=false;
  globalThis.fetch=async input=>{
    const url=new URL(input);
    if(url.host==='api.vercel.com'){
      assert.equal(url.searchParams.get('teamId'),'team_test');
      return new Response(JSON.stringify({ChargeCategory:'Usage',ServiceName:'Function Invocations',ConsumedQuantity:'825',ConsumedUnit:'Invocations'}));
    }
    assert.equal(url.host,'api.turso.tech');
    if(url.pathname.endsWith('/usage'))return Response.json({organization:{usage:{storage_bytes:250,rows_read:200,rows_written:100}}});
    if(url.pathname.endsWith('/plans'))return Response.json({plans:[{name:'starter',quotas:{storage:1000,rowsRead:1000,rowsWritten:1000}}]});
    return Response.json({organization:{plan_id:'starter',blocked_reads:false,blocked_writes:blocked}});
  };
  const risk=(await req('admin/database-health',null,admin)).j;
  assert.equal(risk.status,'At risk');
  assert.equal(risk.turso.storage.remaining,750);
  assert.equal(risk.vercel.invocations.remaining,175);
  assert(!JSON.stringify(risk).includes('test-vercel-token'));
  blocked=true;
  assert.equal((await req('admin/database-health',null,admin)).j.status,'Critical');
} finally {
  globalThis.fetch=initialFetch;
  for(const [key,value] of Object.entries(initialHealthEnv)) if(value===undefined)delete process.env[key];else process.env[key]=value;
}

// Project archive: role checks, explicit confirmation, stale selection and atomic deletion.
const archiveSettings={name:'Archive QA',description:'',status:'active',hourly_target:null,rate_cents:1000,pay_basis:'TASK',color:'#2563eb',employee_ids:[employeeId]};
const archiveId=(await req('projects',archiveSettings,admin)).j.id;
await req('accounts',{project_id:archiveId,name:'Archive account',active:1,sheet_tab:'Archive',employee_ids:[employeeId]},admin);
const archiveAccount=(await req('workspace',null,admin)).j.accounts.find(a=>a.project_id===archiveId).id;
const archiveTask=(await req('tasks',{project_id:archiveId,account_id:archiveAccount,date:logDate,video_id:'ARCHIVE-0001',duration:'0:00:00',minutes:0,status:'PENDING',notes:''},employee)).j.id;
await req('admin/project-archive',{action:'archive',ids:[archiveId]},employee,403);
await req('admin/project-archive',{action:'archive',ids:[archiveId]},'',401);
await req('admin/project-archive',{action:'empty',ids:[archiveId],confirmation:'EMPTY ARCHIVE'},admin,409);
await req('admin/project-archive',{action:'archive',ids:[archiveId]},admin);
assert.equal((await db.prepare('SELECT status FROM projects WHERE id=?').bind(archiveId).first()).status,'archived');
await req('admin/project-archive',{action:'restore',ids:[archiveId]},admin);
await req('admin/project-archive',{action:'archive',ids:[archiveId]},admin);
await req('admin/project-archive',{action:'empty',ids:[archiveId]},admin,400);
await req('admin/project-archive',{action:'empty',ids:[archiveId,p],confirmation:'EMPTY ARCHIVE'},admin,409);
assert(await db.prepare('SELECT id FROM task_entries WHERE id=?').bind(archiveTask).first());
await req('admin/project-archive',{action:'empty',ids:[archiveId],confirmation:'EMPTY ARCHIVE'},admin);
for(const table of ['projects','task_entries','accounts']) assert.equal(await db.prepare(`SELECT id FROM ${table} WHERE id=?`).bind(table==='projects'?archiveId:table==='accounts'?archiveAccount:archiveTask).first(),null);
assert(await db.prepare("SELECT id FROM audit_log WHERE entity_id=? AND action='permanently_deleted'").bind(archiveId).first());
assert.equal((await getClient().execute('PRAGMA foreign_key_check')).rows.length,0);
// Project workspace links: admin-controlled, validated, visible only to assigned employees.
const linkSettings={name:'Workspace links QA',description:'',status:'active',hourly_target:null,rate_cents:1000,pay_basis:'TASK',color:'#2563eb',employee_ids:[employeeId],work_enabled:1,work_url:'https://work.example.com/tasks',assistant_enabled:1,assistant_url:'https://assistant.example.com/'};
await req('projects',linkSettings,employee,403);
await req('projects',{...linkSettings,work_url:'javascript:alert(1)'},admin,400);
await req('projects',{...linkSettings,assistant_url:'https://user:password@example.com/'},admin,400);
await req('projects',{...linkSettings,work_url:''},admin,400);
const linkProject=(await req('projects',linkSettings,admin)).j.id;
let linkRow=(await req('workspace',null,employee)).j.projects.find(p=>p.id===linkProject);
assert.equal(linkRow.work_enabled,1);assert.equal(linkRow.work_url,linkSettings.work_url);assert.equal(linkRow.assistant_enabled,1);
await req('projects',{...linkSettings,id:linkProject,work_enabled:0,assistant_enabled:0},admin);
linkRow=(await req('workspace',null,employee)).j.projects.find(p=>p.id===linkProject);assert.equal(linkRow.work_enabled,0);assert.equal(linkRow.assistant_enabled,0);
await req('projects',{...linkSettings,id:linkProject,employee_ids:[]},admin);
assert(!(await req('workspace',null,employee)).j.projects.some(p=>p.id===linkProject));
process.env.GOOGLE_ONLY='true';
await req('auth/login',{email:'employee@example.com',password:employeePass});
assert.equal((await req('auth/me')).j.google_configured,false);
await req('auth/google',null,'',404);await req('auth/google/callback',null,'',404);
delete process.env.GOOGLE_ONLY;
// Work account deletion preserves history and assignment while blocking new work.
const waProject=(await req('projects',{...archiveSettings,name:'Work account deletion QA',time_tracking_enabled:1},admin)).j.id;
await req('accounts',{project_id:waProject,name:'Delete me',active:1,sheet_tab:'Tracker tab',employee_ids:[employeeId]},admin);
const wa=(await req('workspace',null,admin)).j.accounts.find(a=>a.project_id===waProject);
const waTaskBody={project_id:waProject,account_id:wa.id,date,video_id:'ACCOUNT-HISTORY',duration:'0:00:00',minutes:0,status:'PENDING',notes:''};
const waTask=(await req('tasks',waTaskBody,employee)).j.id;
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'delete'},employee,403);
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'delete'},'',401);
await req('timer',{action:'start',project_id:waProject,task_id:waTask},employee);
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'delete'},admin,409);
await req('timer',{action:'stop'},employee);
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'delete'},admin);
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'delete'},admin);
let deletedAccount=(await req('workspace',null,admin)).j.accounts.find(a=>a.id===wa.id);
assert(deletedAccount.deleted_at);assert.equal(deletedAccount.active,0);
assert(await db.prepare('SELECT id FROM task_entries WHERE id=?').bind(waTask).first());
assert(await db.prepare('SELECT user_id FROM account_assignments WHERE account_id=?').bind(wa.id).first());
await req('tasks',{...waTaskBody,video_id:'DISALLOWED-AFTER-DELETION'},employee,400);
await req('accounts',{...wa,active:1,employee_ids:[employeeId]},admin,409);
await assert.rejects(db.prepare('UPDATE accounts SET active=1 WHERE id=?').bind(wa.id).run(),/Restore the deleted work account/);
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'restore'},admin);
assert.equal((await req('workspace',null,employee)).j.accounts.find(a=>a.id===wa.id).active,1);
await req('tasks',{...waTaskBody,video_id:'RESTORED-ACCOUNT'},employee);
await req('accounts',{...wa,active:0,employee_ids:[employeeId]},admin);
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'delete'},admin);
await req('admin/deletion',{entity:'accounts',id:wa.id,action:'restore'},admin);
assert.equal((await db.prepare('SELECT active FROM accounts WHERE id=?').bind(wa.id).first()).active,0);
assert.equal((await db.prepare("SELECT count(*) n FROM audit_log WHERE entity='accounts' AND entity_id=? AND action IN ('deleted','restored')").bind(wa.id).first()).n,4);
await req('admin/deletion',{entity:'accounts',id:'missing',action:'delete'},admin,404);
await req('auth/password',{current_password:employeePass,password:randomBytes(24).toString('hex')},employee);await req('workspace',null,employee,401);
// Environment bootstrap creates only missing accounts; sign-out revokes the server session.
const {hashPassword}=await import('../lib/auth.ts');
const envPass=randomBytes(24).toString('hex');
process.env.ADMIN_EMAIL='env-admin@example.com';process.env.ADMIN_PASSWORD_HASH=await hashPassword(envPass);
await req('auth/me');
const envLogin=await req('auth/login',{email:process.env.ADMIN_EMAIL,password:envPass});
const envCookie=envLogin.r.headers.get('set-cookie').split(';')[0];
assert.equal(envLogin.j.user.role,'ADMIN');
await req('auth/logout',{},envCookie);await req('workspace',null,envCookie,401);
const signedOut=await restoreWorkspace((path)=>dispatch(base+path,{headers:{Cookie:envCookie}}));assert.equal(signedOut.auth.user,null);assert.equal(signedOut.data,null);checks++;
process.env.ADMIN_EMAIL='employee@example.com';
await req('auth/me');
assert.equal((await db.prepare('SELECT role FROM users WHERE email=?').bind(process.env.ADMIN_EMAIL).first()).role,'EMPLOYEE');
checks++;
console.log(`PASS: ${checks} Node/libSQL API checks including RBAC, bootstrap, assignment, hashing/login, duplicate conflict, stale edits, timer/overlap, timesheet workflow, XLSX, audit, CSRF and session revocation.`);
}finally{Date.now=originalNow;getClient().close();rmSync(testDir,{recursive:true,force:true});}
