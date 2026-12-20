// Isolated database: payment records here never touch production or transfer funds.
import {readFileSync,readdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
import {midnight,payrollRows} from '../lib/core.mjs';import {earningsTotals} from '../lib/payroll-core.mjs';
const originalNow=Date.now;let ticks=0;Date.now=()=>midnight('2026-11-01')+43200000+ticks++;
const dir=mkdtempSync(join(tmpdir(),'workhub-payroll-'));process.env.TURSO_DATABASE_URL='file:'+join(dir,'test.db');process.env.BOOTSTRAP_TOKEN=randomBytes(24).toString('hex');delete process.env.ADMIN_EMAIL;delete process.env.ADMIN_PASSWORD_HASH;
const {database:db,getClient}=await import('../lib/database.ts');const {handle}=await import('../lib/api.ts');
let checks=0;const origin='http://workhub.test';
async function req(path,body,cookie='',status=200){const r=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},...(body?{body:JSON.stringify(body)}:{})}));const text=await r.text();assert.equal(r.status,status,`${path}: ${text.slice(0,500)}`);checks++;return{r,j:r.headers.get('content-type')?.includes('json')?JSON.parse(text):text};}
const cookie=r=>r.headers.get('set-cookie').split(';')[0];
try{
// Start with the prior deployed schema; the authenticated request must add payment tables safely.
for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')&&!f.startsWith('0002')&&!f.startsWith('0005')&&!f.startsWith('0006')&&!f.startsWith('0007')&&!f.startsWith('0015')&&!f.startsWith('0018')).sort())for(const sql of readFileSync('drizzle/'+f,'utf8').split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
const admin=cookie((await req('auth/setup',{name:'Coordinator',email:'admin@example.com',password:randomBytes(24).toString('hex'),bootstrap_token:process.env.BOOTSTRAP_TOKEN})).r);
await req('workspace',null,admin);assert(await db.prepare('SELECT version FROM payroll_schema_version WHERE version=1').first());
const passA=randomBytes(24).toString('hex'),passB=randomBytes(24).toString('hex');
await req('users',{name:'Alice',email:'alice@example.com',role:'EMPLOYEE',active:1,password:passA},admin);await req('users',{name:'Bob',email:'bob@example.com',role:'EMPLOYEE',active:1,password:passB},admin);
let workspace=(await req('workspace',null,admin)).j;const alice=workspace.users.find(u=>u.email==='alice@example.com').id,bob=workspace.users.find(u=>u.email==='bob@example.com').id;
const a=cookie((await req('auth/login',{email:'alice@example.com',password:passA})).r),b=cookie((await req('auth/login',{email:'bob@example.com',password:passB})).r);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=','base64');
const image=new File([png],'test.png',{type:'image/png'});
async function upload(path,fields,session,status=200){
 const form=new FormData();for(const [key,value] of Object.entries(fields))form.set(key,value);
 const response=await handle(new Request(origin+'/api/'+path,{method:'POST',headers:{Origin:origin,Cookie:session},body:form}));
 assert.equal(response.status,status,path+' '+(response.ok?'':await response.text()));checks++;
}
const payout={bank_name:'Test Bank',account_name:'Alice Example'};
await req('profile/payout',null,'',401);
await upload('profile/payout',payout,a,400);
await upload('profile/payout',{...payout,qr:image},a);
await upload('profile/payout',{...payout,bank_name:'Updated Bank'},a);
const savedPayout=(await req('profile/payout?user='+alice,null,admin)).j;
assert.equal(savedPayout.bank_name,'Updated Bank');assert.equal(savedPayout.qr_image,'data:image/png;base64,'+png.toString('base64'));
await req('profile/payout?user='+alice,null,b,403);
await upload('profile/payout?user='+alice,payout,b,403);
await upload('profile/payout',{...payout,qr:new File(['text'],'fake.png',{type:'image/png'})},a,400);
assert.equal((await req('profile/payout',null,b)).j,null);
const project=(await req('projects',{name:'Hourly project',time_tracking_enabled:1,description:'',status:'active',hourly_target:40,rate_cents:6000,client_rate_cents:10000,pay_basis:'WORKING_HOUR',color:'#2563eb',employee_ids:[alice,bob]},admin)).j.id;
await req('accounts',{project_id:project,name:'Hourly account',active:1,sheet_tab:'',employee_ids:[alice,bob]},admin);workspace=(await req('workspace',null,admin)).j;const account=workspace.accounts.find(x=>x.project_id===project).id;
const taskBody={date:'2026-10-31',project_id:project,account_id:account,duration:'0:03:00',status:'PENDING',minutes:60,notes:'Original work'};
const taskA=(await req('tasks',{...taskBody,video_id:'000-ALICE'},a)).j.id,taskB=(await req('tasks',{...taskBody,date:'2026-11-01',minutes:30,video_id:'000-BOB'},b)).j.id;
const pending=(await req('tasks',{...taskBody,date:'2026-11-01',minutes:30,video_id:'UNAPPROVED'},a)).j.id;
workspace=(await req('workspace',null,admin)).j;
await req('task-hours/bulk',{tasks:[taskA,taskB].map(task_id=>({task_id,signature:workspace.tasks.find(t=>t.id===task_id).hours_signature}))},admin);
const taskProject=(await req('projects',{name:'Task project',description:'',status:'active',hourly_target:40,rate_cents:12345,client_rate_cents:20000,pay_basis:'TASK',color:'#2563eb',employee_ids:[alice,bob]},admin)).j.id;
await req('accounts',{project_id:taskProject,name:'Task account',active:1,sheet_tab:'',employee_ids:[alice,bob]},admin);workspace=(await req('workspace',null,admin)).j;const taskAccount=workspace.accounts.find(x=>x.project_id===taskProject).id;
const pieceBody={...taskBody,project_id:taskProject,account_id:taskAccount,date:'2026-11-01',minutes:0,video_id:'PAID-PIECE'};
const piece=(await req('tasks',pieceBody,a)).j.id;await req('tasks',{...pieceBody,id:piece,version:1,status:'APPROVED'},admin);
const running=(await req('tasks',{...taskBody,date:'2026-11-01',minutes:0,video_id:'RUNNING'},a)).j.id;await req('timer',{action:'start',project_id:project,task_id:running},a);
// Standalone approved project time is also paid and locked, with its own invoice line.
await req('time',{project_id:project,start_ms:midnight('2026-10-22')+14400000,end_ms:midnight('2026-10-22')+18000000},a);
await req('timesheets',{week_start:'2026-10-19',action:'submit'},a);await req('timesheets',{week_start:'2026-10-19',user_id:alice,action:'approve'},admin);
const filters={from:'2026-10-01',to:'2026-11-30',employee:'',project:'',account:'',status:''};
await req('payroll/preview',{filters},a,403);await req('payroll/preview',{filters},'',401);
const scoped=(await req('payroll/preview',{filters:{account:taskAccount}},admin)).j;
assert.deepEqual(scoped.people.map(p=>p.user_id),[alice]);assert.equal(scoped.total_cents,12345);
assert(scoped.items.every(item=>item.lines.every(line=>line.account_id===taskAccount)));
let preview=(await req('payroll/preview',{filters},admin)).j;
assert.equal(preview.total_cents,27345);assert.equal(preview.people.length,2);assert.equal(preview.task_count,3);assert.equal(preview.time_count,1);
const payload={filters,signature:preview.signature,request_id:randomUUID(),reference:'PAY-REFERENCE-001',notes:'Recorded payment'};
await req('payroll/pay',payload,a,403);
// Approved hours must be returned before an employee edits this task.
await req('tasks',{...taskBody,id:taskA,version:1,video_id:'000-ALICE',notes:'Checked work',minutes:0},a,409);
const editHoursSignature=workspace.tasks.find(t=>t.id===taskA).hours_signature;
await req('task-hours',{task_id:taskA,signature:editHoursSignature,action:'return'},admin);
await req('tasks',{...taskBody,id:taskA,version:1,video_id:'000-ALICE',notes:'Checked work',minutes:0},a);
await req('task-hours',{task_id:taskA,signature:editHoursSignature,action:'approve'},admin);
await req('payroll/pay',payload,admin,409);assert.equal((await db.prepare('SELECT COUNT(*) count FROM payment_invoices').first()).count,0);
preview=(await req('payroll/preview',{filters},admin)).j;payload.signature=preview.signature;
// A late database error rolls back invoices, locks and audit records together.
await db.prepare("CREATE TRIGGER test_payment_failure BEFORE INSERT ON payment_invoice_items WHEN NEW.task_label='PAID-PIECE' BEGIN SELECT RAISE(ABORT,'test_payment_failure'); END").run();
await req('payroll/pay',payload,admin,500);
for(const table of ['payment_batches','payment_invoices','payment_invoice_items','payment_tasks','payment_times'])assert.equal((await db.prepare(`SELECT COUNT(*) count FROM ${table}`).first()).count,0);
await db.prepare('DROP TRIGGER test_payment_failure').run();
const paid=(await req('payroll/pay',payload,admin)).j;assert.equal(paid.invoices.length,2);
const aliceInvoice=paid.invoices.find(invoice=>invoice.user_id===alice),bobInvoice=paid.invoices.find(invoice=>invoice.user_id===bob);
const proofPath='invoices/'+aliceInvoice.id+'/proof';
assert.equal((await req(proofPath,null,a)).j,null);
await upload(proofPath,{proof:image},a,403);
await upload(proofPath,{proof:image},admin);
await req(proofPath,null,b,404);await req(proofPath,null,'',401);
const proof=await req(proofPath,null,a);
assert.equal(proof.j.image,savedPayout.qr_image);assert.equal(proof.r.headers.get('cache-control'),'private, no-store');
assert.equal((await req('invoices/'+bobInvoice.id+'/proof',null,admin)).j,null);
assert.equal(aliceInvoice.total_cents,24345);assert.equal(bobInvoice.total_cents,3000);
const repeat=(await req('payroll/pay',payload,admin)).j;assert.equal(repeat.already_recorded,true);assert.equal((await db.prepare('SELECT COUNT(*) count FROM payment_invoices').first()).count,2);
await req('payroll/pay',{...payload,request_id:randomUUID()},admin,409);
workspace=(await req('workspace',null,a)).j;assert.equal(workspace.invoices.length,1);assert(workspace.invoice_items.every(line=>line.user_id===alice));assert(workspace.tasks.find(t=>t.id===taskA).paid_invoice_id);assert(!workspace.tasks.find(t=>t.id===pending).paid_invoice_id);assert(!workspace.tasks.find(t=>t.id===running).paid_invoice_id);
const invoice=(await req('invoices/'+aliceInvoice.id,null,a)).j;assert.equal(invoice.items.reduce((sum,line)=>sum+line.amount_cents,0),invoice.total_cents);assert(invoice.items.some(line=>line.task_label==='000-ALICE'));assert(invoice.items.some(line=>line.task_label==='Project time'));assert.equal(invoice.reference,payload.reference);assert.equal(invoice.notes,payload.notes);
await req('invoices/'+aliceInvoice.id,null,b,404);await req('invoices/'+aliceInvoice.id+'?format=csv',null,b,404);const csv=(await req('invoices/'+aliceInvoice.id+'?format=csv',null,a)).j;assert(csv.includes('000-ALICE')&&csv.includes('243.45'));
await req('invoices/'+aliceInvoice.id+'?format=pdf',null,b,404);
await req('invoices/'+aliceInvoice.id+'?format=pdf',null,'',401);
const pdf=(await req('invoices/'+aliceInvoice.id+'?format=pdf',null,a));assert(pdf.j.startsWith('%PDF-'));assert.equal(pdf.r.headers.get('content-type'),'application/pdf');assert(pdf.r.headers.get('content-disposition').includes(aliceInvoice.number+'.pdf'));assert.equal(pdf.r.headers.get('cache-control'),'private, no-store');
const ownExport=(await req('export?kind=payroll',null,a)).j;assert(!ownExport.includes('Bob'));
await req('tasks',{...taskBody,id:taskA,version:2,video_id:'000-ALICE',notes:'Forbidden edit',minutes:0},a,409);
await req('tasks',{...taskBody,id:taskA,version:2,video_id:'000-ALICE',notes:'Forbidden edit',minutes:0},admin,409);
await req('task-status',{tasks:[{id:taskA,version:2}]},admin,409);
const linked=workspace.times.find(time=>time.task_id===taskA);
await req('time',{id:linked.id,project_id:project,task_id:taskA,start_ms:linked.start_ms+60000,end_ms:linked.end_ms},a,409);
await req('time',{project_id:project,task_id:taskA,start_ms:midnight('2026-10-30')+3600000,end_ms:midnight('2026-10-30')+7200000},a,409);
await req('task-hours',{task_id:taskA,signature:workspace.tasks.find(t=>t.id===taskA).hours_signature,action:'return'},admin,409);
await req('timer',{action:'stop'},a);await req('timer',{action:'start',project_id:project,task_id:taskA},a,409);
await req('timesheets',{week_start:'2026-10-19',user_id:alice,action:'return',comment:'Paid work remains locked'},admin);
const paidTime=workspace.times.find(time=>!time.task_id&&time.paid_invoice_id);
await req('time',{id:paidTime.id,project_id:project,start_ms:paidTime.start_ms+60000,end_ms:paidTime.end_ms},a,409);
await req('tasks/delete',{id:taskA,version:2},admin,409);
await req('time/delete',{id:linked.id},a,409);
await req('time/delete',{id:paidTime.id},admin,409);
for(const sql of ["DELETE FROM task_entries WHERE id='"+taskA+"'","DELETE FROM time_entries WHERE id='"+linked.id+"'","UPDATE payment_invoices SET total_cents=1","DELETE FROM payment_tasks","DELETE FROM payment_times","DELETE FROM payment_invoice_items"]){await assert.rejects(db.prepare(sql).run(),/paid_work_locked|invoice_immutable/);checks++;}
workspace=(await req('workspace',null,a)).j;const lifetime=earningsTotals(workspace,'2026-10');assert.equal(lifetime.paid_cents,24345);assert.equal(lifetime.monthly_cents,12000);assert.equal(earningsTotals(workspace,'2026-11').monthly_cents,12345);
// Paid totals survive project/rate and employee-name changes; invoice details remain snapshots.
await db.prepare("UPDATE projects SET name='Renamed project',rate_cents=99999 WHERE id=?").bind(taskProject).run();await db.prepare("UPDATE users SET name='Renamed employee' WHERE id=?").bind(alice).run();const history=(await req('invoices/'+aliceInvoice.id,null,a)).j;assert.equal(history.employee_name,'Alice');assert(history.items.some(line=>line.project_name==='Task project'&&line.rate_cents===12345));
const empty=(await req('payroll/preview',{filters:{...filters,project:taskProject}},admin)).j;assert.equal(empty.total_cents,0);
// Concurrent payment attempts cannot create two invoices for the same work.
const nextPiece=(await req('tasks',{...pieceBody,video_id:'CONCURRENT-PAYMENT'},a)).j.id;
await req('tasks',{...pieceBody,id:nextPiece,version:1,video_id:'CONCURRENT-PAYMENT',status:'APPROVED'},admin);
const concurrentFilters={...filters,project:taskProject};
const concurrentPreview=(await req('payroll/preview',{filters:concurrentFilters},admin)).j;
const sendPayment=()=>handle(new Request(origin+'/api/payroll/pay',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:admin},body:JSON.stringify({filters:concurrentFilters,signature:concurrentPreview.signature,request_id:randomUUID(),reference:'Concurrent check',notes:''})}));
const concurrent=await Promise.all([sendPayment(),sendPayment()]);assert.deepEqual(concurrent.map(response=>response.status).sort(),[200,409]);assert.equal((await db.prepare('SELECT COUNT(*) count FROM payment_invoices').first()).count,3);checks+=2;
// Recoverable admin deletion preserves references, payroll, and locks.
const deletion = (entity,id,action='delete') => ({entity,id,action});
const beforeDeletion=(await req('workspace',null,admin)).j;
const beforeEarnings=earningsTotals(beforeDeletion,'2026-11');
await req('admin/deletion',deletion('invoices',aliceInvoice.id),'',401);
await req('admin/deletion',deletion('invoices',aliceInvoice.id),a,403);
await req('admin/deletion',deletion('users',beforeDeletion.user.id),admin,409);
await req('admin/deletion',deletion('projects','missing'),admin,404);
await req('admin/deletion',deletion('invoices',aliceInvoice.id),admin);
await req('admin/deletion',deletion('invoices',aliceInvoice.id),admin);
let deletedSnapshot=(await req('workspace',null,admin)).j;
assert(deletedSnapshot.invoices.find(i=>i.id===aliceInvoice.id).deleted_at);
const deletedEarnings=earningsTotals(deletedSnapshot,'2026-11');
const novRemoved=deletedSnapshot.invoice_items.filter(item=>item.invoice_id===aliceInvoice.id&&item.work_date.startsWith('2026-11')).reduce((sum,item)=>sum+item.amount_cents,0);
assert.equal(deletedEarnings.paid_cents,beforeEarnings.paid_cents-aliceInvoice.total_cents);
assert.equal(deletedEarnings.lifetime_cents,beforeEarnings.lifetime_cents-aliceInvoice.total_cents);
assert.equal(deletedEarnings.monthly_cents,beforeEarnings.monthly_cents-novRemoved);
assert.equal(deletedEarnings.unpaid_cents,beforeEarnings.unpaid_cents);
assert.equal(payrollRows(deletedSnapshot).some(row=>row.paid_invoice_id===aliceInvoice.id),false);
assert.equal(deletedSnapshot.tasks.find(t=>t.id===taskA).paid_invoice_id,aliceInvoice.id);
assert.equal((await db.prepare("SELECT COUNT(*) count FROM audit_log WHERE entity_id=? AND action='deleted'").bind(aliceInvoice.id).first()).count,1);
await req('tasks/delete',{id:taskA,version:2},admin,409);
await req('admin/deletion',deletion('invoices',aliceInvoice.id,'restore'),admin);
assert.deepEqual(earningsTotals((await req('workspace',null,admin)).j,'2026-11'),beforeEarnings);
await req('admin/deletion',deletion('projects',taskProject),admin);
deletedSnapshot=(await req('workspace',null,admin)).j;
assert(deletedSnapshot.projects.find(p=>p.id===taskProject).deleted_at);
assert.equal(deletedSnapshot.projects.find(p=>p.id===taskProject).status,'archived');
await req('tasks',{...pieceBody,video_id:'DELETED-PROJECT'},a,400);
await assert.rejects(db.prepare("UPDATE projects SET status='active' WHERE id=?").bind(taskProject).run(),/Restore the deleted project/);
await req('admin/deletion',deletion('projects',taskProject,'restore'),admin);
assert.equal((await db.prepare('SELECT status FROM projects WHERE id=?').bind(taskProject).first()).status,'active');
// Active timers block deletion, avoiding orphaned running sessions.
await req('timer',{action:'start',project_id:project},b);
await req('admin/deletion',deletion('projects',project),admin,409);
await req('admin/deletion',deletion('users',bob),admin,409);
await req('timer',{action:'stop'},b);
// Audit failure must roll back both visibility and access changes.
await db.prepare("CREATE TRIGGER deletion_audit_failure BEFORE INSERT ON audit_log WHEN NEW.action='deleted' BEGIN SELECT RAISE(ABORT,'test_delete_failure'); END").run();
await req('admin/deletion',deletion('users',bob),admin,500);
assert.equal((await db.prepare('SELECT active FROM users WHERE id=?').bind(bob).first()).active,1);
assert.equal(await db.prepare("SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=?").bind(bob).first(),null);
await db.prepare('DROP TRIGGER deletion_audit_failure').run();
await req('admin/deletion',deletion('users',bob),admin);
await req('workspace',null,b,401);
await req('auth/login',{email:'bob@example.com',password:passB},'',401);
await req('users',{id:bob,name:'Bob',email:'bob@example.com',role:'EMPLOYEE',active:1},admin,409);
await assert.rejects(db.prepare('UPDATE users SET active=1 WHERE id=?').bind(bob).run(),/Restore the deleted employee/);
assert.equal((await db.prepare('SELECT COUNT(*) count FROM task_entries WHERE user_id=?').bind(bob).first()).count,beforeDeletion.tasks.filter(t=>t.user_id===bob).length);
await req('admin/deletion',deletion('users',bob,'restore'),admin);
await req('auth/login',{email:'bob@example.com',password:passB});
assert.deepEqual(earningsTotals((await req('workspace',null,admin)).j,'2026-11'),beforeEarnings);
checks+=12;
// Company profit is admin-only, based on captured rates rather than current project rates.
const profitWorkspace=(await req('workspace',null,admin)).j;
assert.equal(profitWorkspace.projects.find(p=>p.id===project).client_rate_cents,10000);
const hourlyProfit=profitWorkspace.profit_rows.filter(r=>r.task_id===taskA);
assert.equal(hourlyProfit.reduce((sum,r)=>sum+r.revenue_cents,0),10000);
assert.equal(hourlyProfit.reduce((sum,r)=>sum+r.profit_cents,0),4000);
const pieceProfit=profitWorkspace.profit_rows.find(r=>r.task_id===piece);
assert.equal(pieceProfit.client_rate_cents,20000);assert.equal(pieceProfit.profit_cents,7655);
const privateWorkspace=(await req('workspace',null,a)).j;
assert(!('profit_rows' in privateWorkspace));assert(privateWorkspace.projects.every(p=>!('client_rate_cents' in p)));
const updateProject={id:taskProject,name:'Task project',description:'',status:'active',hourly_target:40,rate_cents:12345,client_rate_cents:25000,pay_basis:'TASK',color:'#2563eb',employee_ids:[alice,bob]};
await req('projects',updateProject,a,403);
await req('projects',{...updateProject,client_rate_cents:-1},admin,400);
await req('projects',updateProject,admin);
assert.equal((await req('workspace',null,admin)).j.profit_rows.find(r=>r.task_id===piece).client_rate_cents,20000);
const newPriced=(await req('tasks',{...pieceBody,video_id:'NEW-CLIENT-RATE'},a)).j.id;
assert.equal((await db.prepare("SELECT rate_cents FROM work_client_rates WHERE kind='task' AND work_id=?").bind(newPriced).first()).rate_cents,25000);
await req('projects',{...updateProject,client_rate_cents:0},admin);
const freePriced=(await req('tasks',{...pieceBody,video_id:'ZERO-CLIENT-RATE'},a)).j.id;
assert.equal((await db.prepare("SELECT rate_cents FROM work_client_rates WHERE kind='task' AND work_id=?").bind(freePriced).first()).rate_cents,0);
await req('tasks/bulk-delete',{tasks:[{id:freePriced,version:1},{id:taskA,version:2}]},admin,409);
assert(await db.prepare('SELECT 1 FROM task_entries WHERE id=?').bind(freePriced).first());
await req('tasks/delete',{id:freePriced,version:1},admin);
assert.equal(await db.prepare("SELECT rate_cents FROM work_client_rates WHERE kind='task' AND work_id=?").bind(freePriced).first(),null);
// Empty archive must never bypass immutable invoice history.
await req('admin/project-archive',{action:'archive',ids:[taskProject]},admin);
await req('admin/project-archive',{action:'empty',ids:[taskProject],confirmation:'EMPTY ARCHIVE'},admin,409);
assert(await db.prepare('SELECT id FROM projects WHERE id=?').bind(taskProject).first());
assert(await db.prepare('SELECT id FROM task_entries WHERE id=?').bind(piece).first());
// PDF receipts are admin-only, expiring, single-use and bound to the exact database snapshot.
await req('admin/project-archive/export',{ids:[taskProject]},a,403);
await req('admin/project-archive/export',{ids:[taskProject]},'',401);
let backup=await req('admin/project-archive/export',{ids:[taskProject]},admin);
assert(backup.j.startsWith('%PDF-'));assert.equal(backup.r.headers.get('content-type'),'application/pdf');
let receipt=backup.r.headers.get('X-Archive-Receipt');assert(receipt);
await db.prepare("UPDATE projects SET description='Changed after export' WHERE id=?").bind(taskProject).run();
await req('admin/project-archive',{action:'empty',ids:[taskProject],confirmation:'EMPTY ARCHIVE',receipt},admin,409);
backup=await req('admin/project-archive/export',{ids:[taskProject]},admin);receipt=backup.r.headers.get('X-Archive-Receipt');
await db.prepare('UPDATE archive_export_receipts SET expires_at=0').run();
await req('admin/project-archive',{action:'empty',ids:[taskProject],confirmation:'EMPTY ARCHIVE',receipt},admin,409);
// Simulate a locked week containing paid task work, including another project's retained records.
await req('timesheets',{week_start:'2026-10-26',action:'submit'},a);
await req('timesheets',{week_start:'2026-10-26',user_id:alice,action:'approve'},admin);
backup=await req('admin/project-archive/export',{ids:[taskProject]},admin);receipt=backup.r.headers.get('X-Archive-Receipt');
const purge={action:'empty',ids:[taskProject],confirmation:'EMPTY ARCHIVE',receipt};
await db.prepare("CREATE TRIGGER archive_failure BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT,'test_archive_failure'); END").run();
await req('admin/project-archive',purge,admin,500);
assert(await db.prepare('SELECT task_id FROM payment_tasks WHERE task_id=?').bind(piece).first());
assert.equal((await db.prepare('SELECT count(*) n FROM archive_purge_scope').first()).n,0);
assert.equal((await db.prepare("SELECT status FROM timesheets WHERE user_id=? AND week_start='2026-10-26'").bind(alice).first()).status,'APPROVED');
await db.prepare('DROP TRIGGER archive_failure').run();
await req('admin/project-archive',purge,admin);
assert.equal(await db.prepare('SELECT id FROM projects WHERE id=?').bind(taskProject).first(),null);
assert.equal(await db.prepare('SELECT id FROM task_entries WHERE id=?').bind(piece).first(),null);
assert.equal((await db.prepare("SELECT status FROM timesheets WHERE user_id=? AND week_start='2026-10-26'").bind(alice).first()).status,'RETURNED');
assert.equal((await req('invoices/'+aliceInvoice.id,null,a)).j.total_cents,24345);
assert((await req('invoices/'+aliceInvoice.id+'?format=pdf',null,a)).j.startsWith('%PDF-'));
assert.equal((await db.prepare('SELECT count(*) n FROM archive_purge_scope').first()).n,0);
assert.equal((await getClient().execute('PRAGMA foreign_key_check')).rows.length,0);
await req('admin/project-archive',purge,admin,409);
// Unrelated paid work and immutable invoices keep their original protections.
await assert.rejects(db.prepare('DELETE FROM payment_tasks WHERE task_id=?').bind(taskA).run(),/invoice_immutable/);
await assert.rejects(db.prepare('DELETE FROM payment_invoice_items').run(),/invoice_immutable/);
await req('tasks/delete',{id:taskA,version:2},admin,409);
await req('admin/deletion',{entity:'accounts',id:account,action:'delete'},admin);
assert(await db.prepare('SELECT task_id FROM payment_tasks WHERE task_id=?').bind(taskA).first());
assert.equal((await req('invoices/'+aliceInvoice.id,null,a)).j.total_cents,24345);
await req('admin/deletion',{entity:'accounts',id:account,action:'restore'},admin);
checks+=9;
// Restore a real financial fixture into a new local database and compare every
// table value before checking that invoice immutability survives restoration.
const {writeBackup,restoreBackup}=await import('../lib/backup.mjs');
const {createClient}=await import('@libsql/client');
const backupFile=join(dir,'backup.json'),restoredFile=join(dir,'restored.db');
await writeBackup(getClient(),backupFile);
restoreBackup(backupFile,restoredFile);
assert.throws(()=>restoreBackup(backupFile,restoredFile),/EEXIST/);
assert.throws(()=>restoreBackup(backupFile,'libsql://production'),/local file/);
const restored=createClient({url:'file:'+restoredFile});
try {
 const tables=(await getClient().execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")).rows;
 for(const {name} of tables) {
  const query='SELECT * FROM "'+name.replaceAll('"','""')+'"';
  const normalize=rows=>rows.map(row=>JSON.stringify({...row})).sort();
  assert.deepEqual(normalize((await restored.execute(query)).rows),normalize((await getClient().execute(query)).rows),name);
 }
 assert.equal((await restored.execute('PRAGMA integrity_check')).rows[0].integrity_check,'ok');
 assert.equal((await restored.execute('PRAGMA foreign_key_check')).rows.length,0);
 await assert.rejects(restored.execute('DELETE FROM payment_invoice_items'),/invoice_immutable/);
 await assert.rejects(restored.execute('UPDATE payment_invoices SET total_cents=0'),/invoice_immutable/);
 checks+=tables.length+4;
} finally {restored.close();}
console.log(`PASS: ${checks} payment API checks covering additive migration, previews, stale data, atomic rollback, idempotency, paid locks, invoice privacy, CSV, immutable history, and lifetime/monthly earnings.`);
}finally{Date.now=originalNow;getClient().close();rmSync(dir,{recursive:true,force:true});}
