// Standalone smoke test. No production DB connection or real signature is used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';

const send = process.argv.includes('--send-pilot');
const ORIGIN = 'https://workplace.acesintelligence.xyz';
const peer = 'https://careers.acesintelligence.xyz';
const random = () => randomBytes(48).toString('hex');
const mailSecret = send ? process.env.WORKZONE_ONBOARDING_RELAY_SECRET : random();
const service = send ? process.env.CAREERS_WORKZONE_SERVICE_TOKEN : random();
// Keep the test identity separate from the recipient (who may be the reserved owner).
const email = 'synthetic-recruit@example.test';
const recipient = send ? process.env.WORKZONE_ONBOARDING_PILOT_TO : 'qa@example.test';
if (send) {
  assert.ok(process.env.VERCEL_ENV==='production' && process.env.WORKZONE_ONBOARDING_MAIL_MODE==='mock');
  assert.ok(process.env.CAREERS_ORIGIN===peer && new URL(process.env.APP_URL ?? '').origin===ORIGIN);
}
assert.ok(mailSecret && mailSecret.length>=43 && service && service.length>=24 && recipient);
const dir = mkdtempSync(join(tmpdir(),'onboarding-pilot-'));
const dbUrl = 'file:'+join(dir,'isolated.p2.db');
process.env = { NODE_ENV:'test', P5_LOCAL:'1', WZ_FOUNDATION_LOCAL:'1', PATH:process.env.PATH, HOME:process.env.HOME, TURSO_DATABASE_URL:dbUrl,
  APP_URL:ORIGIN, CAREERS_ORIGIN:peer, CAREERS_WORKZONE_SERVICE_TOKEN:service,
  WORKZONE_ONBOARDING_RELAY_SECRET:mailSecret, WORKZONE_UNIFIED_RECRUITMENT_ENABLED:'true',
  WORKZONE_ONBOARDING_MAIL_MODE:'live' };
execFileSync('node',['scripts/migrate.mjs'],{env:{NODE_ENV:'test',PATH:process.env.PATH,TURSO_DATABASE_URL:dbUrl}});
execFileSync('node',['scripts/enable-p5-triggers.mjs'],{env:{NODE_ENV:'test',PATH:process.env.PATH,TURSO_DATABASE_URL:dbUrl}});
const applicant = {applicantId:'pilot-candidate',applicationId:'pilot-application',email,
  fullName:'Synthetic Pilot',banned:false,applicationStatus:'shortlisted',consent:{current:true,state:'opted_in'},
  emailVerified:false,ambiguousIdentity:false,appliedRole:'Tester'};
const events:string[]=[];
const mailTemplates:string[]=[];
let key='', calls=0;
const network=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const url=String(input);
  const path=peer+'/api/v1/workzone/recruitment/';
  if(url===path+'applicants/pilot-candidate') return Response.json({applicant});
  if(url===path+'events'){
    const event=JSON.parse(String(init?.body));
    if(event.type.endsWith('email_verified')) assert.ok(event.payload.emailVerifiedViaLink && event.payload.verifiedEmail===email);
    events.push(event.type);
    return Response.json({ok:true});
  }
  assert.ok(url===path+'invitation' && init?.method==='POST');
  const payload=JSON.parse(String(init.body));
  const templateType=payload.templateType || 'new_applicant_invitation';
  mailTemplates.push(templateType);
  calls++;
  if(templateType==='new_applicant_invitation'){
    assert.equal(calls,1);
    assert.ok(payload.pilot && payload.email===email && payload.applicantId===applicant.applicantId);
    key=createHmac('sha256',mailSecret).update('link/v1:'+payload.mailId+':'+payload.nonce).digest('hex');
    assert.ok(!String(init.body).includes(key));
  } else {
    assert.ok(['existing_employee_agreement_required','existing_employee_assignment'].includes(templateType));
    assert.ok(!String(init.body).includes(key));
  }
  if(!send) return Response.json({id:crypto.randomUUID()});
  // Override the mail envelope only. The isolated employee keeps the synthetic address.
  // The Careers pilot endpoint independently requires its single configured recipient.
  const body=JSON.stringify({...payload,email:recipient});
  const headers=new Headers(init.headers);
  headers.set('x-aces-mail-proof',createHmac('sha256',mailSecret).update('request/v1:'+body).digest('hex'));
  const response=await network(input,{...init,headers,body});
  const result=await response.clone().json().catch(()=>({}));
  const state=['delivered','clicked','opened','accepted','status_unavailable','bounced','failed','suppressed','complained','mismatch'].includes(result.delivery)?result.delivery:'unconfirmed';
  console.log('Resend pilot status',response.status,Number(result.providerStatus)||0,state,'body match',result.linkVerified===true);
  return response;
};

async function verify() {
  const { getClient } = await import('../lib/database');
  const { handle } = await import('../lib/api');
  const { hashPassword, sha, token } = await import('../lib/auth');
  const { ensureUnifiedSchema } = await import('../lib/unified-schema');
  await ensureUnifiedSchema();

  const client = getClient();
  const pw = await hashPassword('ExistingPass!1234');
  const now = Date.now();

  await client.batch(
    [
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('admin-1','Admin','admin@example.test',?,'ADMIN',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-existing','Existing Verified','existing@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES('emp-unlinked','Unlinked Email','unlinked@example.test',?,'EMPLOYEE',1,?)`, args: [pw, now] },
      { sql: `INSERT INTO user_onboarding VALUES('emp-existing',0),('emp-unlinked',0)`, args: [] },
      { sql: `INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES('cand-existing','emp-existing','admin-1',0)`, args: [] },
      { sql: `INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-target','Target Project','Desc','active',10,20000,'#2563eb','WORKING_HOUR','')`, args: [] },
    ],
    'write',
  );

  async function cookieFor(userId: string) {
    const raw = token();
    await client.execute({
      sql: 'INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)',
      args: [await sha(raw), userId, Date.now(), Date.now() + 3600_000],
    });
    return `aces_session=${raw}`;
  }

  async function call(path: string, method: string, cookie: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const req = new Request(`${ORIGIN}/api/${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await handle(req);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, session: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
  }


  try {
    const { TEMPLATE_HASH }=await import('../lib/contracts');
    const pdf=await PDFDocument.create();
    for(let n=0;n<23;n++)pdf.addPage([596,842]);
    await client.execute({sql:"INSERT INTO contract_templates VALUES(?,?,?,?,?,?)",args:[
      'test-contract','TEST ONLY',Buffer.from(await pdf.save()).toString('base64'),TEMPLATE_HASH,'admin-1',now]});
    await client.execute("INSERT INTO wz_links (handoff,opportunity,project_id,creator,digest,terms,created) VALUES ('test','test','proj-target','admin-1','test','{}',1)");
    const admin=await cookieFor('admin-1');
    const input={applicantIds:[applicant.applicantId],targetProjectId:'proj-target',targetProjectRole:'Contributor'};
    const preview=await call('recruitment/onboard/preview','POST',admin,input);
    assert.equal(preview.status,200);
    assert.equal(preview.data.eligibleCount,1);
    const confirmed=await call('recruitment/onboard/confirm','POST',admin,{...input,previewHash:preview.data.previewHash,confirmed:true});
    assert.equal(confirmed.status,200);
    const item=confirmed.data.results[0];
    assert.ok(item.mailState==='sent' && !item.mockLink && calls===1 && key.length===64);
    assert.ok(!JSON.stringify(confirmed.data).includes(key));
    const outbox=(await client.execute('SELECT * FROM wz_onboarding_mail_outbox')).rows[0];
    assert.ok(outbox.provider_id && outbox.mock_link_preview===null);
    const stored=(await client.execute('SELECT * FROM wz_onboarding_tokens')).rows[0];
    assert.ok(stored.token_hash===await sha(key) && Number(stored.expires_at)-Number(stored.created_at)===48*3600000);
    const inspect=await call('recruitment/onboard/inspect','POST','',{key});
    assert.ok(inspect.status===200 && inspect.data.needsPassword && inspect.data.requiresContractSignature);
    const password=random().slice(0,40)+'Aa1!';
    const body={key,password,confirmEmailOwnership:true};
    const complete=await call('recruitment/onboard/complete','POST','',body);
    assert.equal(complete.status,200);
    assert.equal(complete.data.status,'contract_pending');
    const employee=complete.session;
    assert.ok(employee);
    assert.equal((await call('recruitment/onboard/complete','POST','',body)).status,409);
    const activate=()=>call('recruitment/onboard/activate','POST',admin,{onboardingId:item.onboardingId});
    assert.equal((await activate()).status,409);
    const contracts=await call('contracts','GET',employee);
    assert.equal(contracts.status,200);
    const assignment=contracts.data.contracts[0];
    const signed=await call('contracts/sign','POST',employee,{assignment_id:assignment.id,address:'123 Example Street, Quezon City',method:'typed',consent:true,template_sha256:TEMPLATE_HASH,password});
    assert.equal(signed.status,200);
    const waiting=await call('workspace','GET',employee);
    assert.ok(waiting.data.onboarding?.recruitment_pending && !waiting.data.onboarding.requires_contract_signature);
    assert.equal((await call('tasks','GET',employee)).status,403);
    assert.equal((await client.execute('SELECT * FROM project_assignments')).rows.length,0);
    // Preserve production workforce controls, including manager and test eligibility.
    assert.equal((await activate()).status,409);
    await client.batch([
      "INSERT INTO wz_staffing(project_id,version,needs) VALUES('proj-target',1,'[]')",
      "INSERT INTO p5_assignments(id,person,project,role,current_offer,manager) VALUES('assignment','pilot-candidate','proj-target','Contributor','offer','admin-1')",
      "INSERT INTO p5_offers VALUES('offer','assignment',1,1,'{}','digest','admin-1',1,2,'2000-01-01','2099-12-31',1,'test')",
      "INSERT INTO p5_decisions VALUES('offer','test-receipt','pilot-candidate',1,'sign',NULL,'digest','proj-target','assignment',1)",
      "INSERT INTO p5_tests VALUES('pilot-candidate','proj-target','test','admin-1',1)"
    ],'write');
    assert.equal((await activate()).status,200);
    const active=await call('workspace','GET',employee);
    assert.ok(active.status===200 && !active.data.onboarding?.recruitment_pending);
    assert.equal((await client.execute('SELECT * FROM project_assignments')).rows.length,1);
    assert.deepEqual(events.map(x=>x.split('.').pop()),['invited','email_verified','contract_pending','ready_for_activation','activated']);
    assert.ok(!JSON.stringify((await client.execute('SELECT * FROM audit_log')).rows).includes(key));
    // A second shortlist must not interrupt this same signed-in employee.
    const uid=item.workzoneUserId;
    const preserved=async()=>JSON.stringify((await client.batch([
      {sql:'SELECT id,password_hash,google_sub,role,active FROM users WHERE id=?',args:[uid]},
      {sql:'SELECT * FROM contract_assignments WHERE user_id=?',args:[uid]},
      'SELECT * FROM contract_signatures',
      "SELECT * FROM project_assignments WHERE project_id='proj-target'",
      "SELECT * FROM wz_roles WHERE project_id='proj-target'",
      {sql:'SELECT * FROM user_onboarding WHERE user_id=?',args:[uid]},
      'SELECT * FROM wz_onboarding_tokens'
    ],'read')).map(r=>r.rows));
    const baseline=await preserved();
    const checkCurrent=async()=>{
      const snapshot=await call('workspace','GET',employee);
      assert.ok(snapshot.status===200 && !snapshot.data.onboarding?.recruitment_pending);
      assert.ok(snapshot.data.projects.some((p:{id:string})=>p.id==='proj-target'));
      assert.ok((await preserved())===baseline,'Existing account, contracts, membership or credentials changed');
    };
    applicant.emailVerified=true;
    applicant.applicationId='second-application';
    await client.batch([
      "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-next','Second Project','Test','active',10,20000,'#2563eb','WORKING_HOUR','')",
      "INSERT INTO wz_links (handoff,opportunity,project_id,creator,digest,terms,created) VALUES ('next','next','proj-next','admin-1','next','{}',1)"
    ],'write');
    const next={...input,targetProjectId:'proj-next'};
    const review=()=>call('recruitment/onboard/preview','POST',admin,next);
    assert.equal((await call('recruitment/onboard/preview','POST',admin,input)).data.eligibleCount,0);
    const open=async()=>{
      const plan=await review();
      assert.equal(plan.data.eligibleCount,1);
      assert.ok(plan.data.items[0].reuseVerified && plan.data.items[0].unsignedContracts===0);
      const result=await call('recruitment/onboard/confirm','POST',admin,{...next,confirmed:true,previewHash:plan.data.previewHash});
      assert.equal(result.data.employeeReviews,1);
      assert.equal(result.data.invited,0);
      assert.equal(result.data.results[0].workzoneUserId,uid);
      return result.data.results[0].onboardingId;
    };
    const first=await open();
    await checkCurrent();
    assert.equal((await review()).data.eligibleCount,0);
    assert.equal((await call('recruitment/onboard/revoke','POST',admin,{onboardingId:first})).status,200);
    await checkCurrent();
    const second=await open();
    const assign=()=>call('recruitment/onboard/activate','POST',admin,{onboardingId:second});
    assert.equal((await assign()).status,409);
    await checkCurrent();
    await client.batch([
      "INSERT INTO wz_staffing(project_id,version,needs) VALUES('proj-next',1,'[]')",
      "INSERT INTO p5_assignments(id,person,project,role,current_offer,manager) VALUES('next','pilot-candidate','proj-next','Contributor','offer2','admin-1')",
      "INSERT INTO p5_offers VALUES('offer2','next',1,1,'{}','digest2','admin-1',1,2,'2000-01-01','2099-12-31',1,'test')",
      "INSERT INTO p5_decisions VALUES('offer2','receipt2','pilot-candidate',1,'sign',NULL,'digest2','proj-next','next',1)",
      "INSERT INTO p5_tests VALUES('pilot-candidate','proj-next','test','admin-1',1)"
    ],'write');
    const { onContractSignedForOnboarding } = await import('../lib/recruitment');
    await onContractSignedForOnboarding(uid);
    assert.equal((await assign()).status,200);
    assert.equal((await assign()).data.alreadyActive,true);
    await checkCurrent();
    assert.equal((await client.execute({sql:'SELECT 1 FROM project_assignments WHERE user_id=?',args:[uid]})).rows.length,2);
    assert.deepEqual(mailTemplates,[
      'new_applicant_invitation',
      'existing_employee_agreement_required',
      'existing_employee_agreement_required',
      'existing_employee_assignment',
    ]);
    console.log('PASS returning employee: project access preserved during review, cancellation, blocked approval and second assignment. Password, signatures, original roles and onboarding tokens unchanged. Branded agreement & confirmation notices sent.');
    console.log('PASS onboarding pilot: single-use link, password, synthetic contract, restricted workspace, approval, assignment and five sync events.');
  } finally { client.close(); }
}
try { await verify(); } finally { rmSync(dir,{recursive:true,force:true}); }
