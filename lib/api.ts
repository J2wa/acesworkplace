import { ensureEmployeeRates } from './employee-rates';
import { pricingAction, savePricing } from './project-pricing';
import { manageInvites, guestInvite, acceptInvite } from './project-invites';
import {fieldNames} from './wz-common';
import type {Row} from '@/lib/workspace-row';
import {preparePreview} from './wz-preview';
import {workforceAccess} from './p5-access';
import {pilot as workforceEnabled} from './p5-local';
import {workzone} from './workzone';
import {ensureProjectGuidelineSchema} from './wz-guidelines';
import {superAdmin,transaction as accountTransaction} from './wz-access';
import {activate} from './wz-import';
import {reserved} from './wz-owner.mjs';
import {featureDisabled, isEmployeePreviewEnabled, isProjectMarketplaceEnabled, isUnifiedRecruitmentEnabled} from './feature-flags';
import {ensureUnifiedSchema} from './unified-schema';
import {
  applyDirectAssignments,
  ensureDirectAssignmentSchema,
  getDirectAssignmentWorkspace,
  removeDirectAssignment,
  updateDirectAssignmentRole,
} from './direct-assignment';
import {
  activateOnboarding,
  approveEmployeeLink,
  approveEmployeeLinkFromService,
  completeOnboardingToken,
  confirmOnboardingBatch,
  detectWorkzoneAccountsBatch,
  hasBlockingRecruitmentOnboarding,
  inspectOnboardingToken,
  listActiveRecruitmentProjects,
  listCareersApplicantsForAdmin,
  listWorkzoneOnboardings,
  previewOnboardingBatch,
  reconcileOnboardings,
  resendOnboardingLink,
  revokeOnboarding,
  verifyCareersServiceRequest,
} from './recruitment';
import {
  applyToInternalProject,
  listAdminOpenings,
  listAvailableProjectsForUser,
  listMyProjectApplications,
  listProjectApplicantsForAdmin,
  reviewMarketplaceApplications,
  upsertProjectOpening,
  withdrawInternalApplication,
} from './marketplace';
import {
  enterPreview,
  exitPreview,
  genericPreviewContracts,
  genericPreviewMarketplace,
  genericPreviewSnapshot,
  genericPreviewZone,
  getActivePreview,
  listPreviewEmployees,
} from './employee-preview';
import { payoutProfile, paymentProof, validatePaymentImageFile } from './payment-details';
import {
  ensureProfilePayrollSchema,
  genericPreviewProfile,
  getProfilePayload,
  removeProfilePhoto,
  serveProfilePhoto,
  updatePersonalProfile,
  uploadProfilePhoto,
} from './profile';
import { previewPaidInvoiceEmail, sendPaidInvoiceEmail } from './payroll-email';
import {contractRoute,employeeOnboarding,ensureContracts} from './contracts';
import {ensureEmployeeApproval} from './employee-approval';
import {returnTask,returnTasks} from './return-task';
import {snapshot, taskPage, employeeTaskArchive} from './workspace';
import {passwordHashInfo, needsPasswordUpgrade} from './passwords.mjs';
import {requestRecovery, finishRecovery} from './password-reset';
import {throttleLogin} from './login-security';
import {projectAccounts} from './project-accounts';
import {accountCredentials,newAccountCredentialsSchema,newAccountCredentialStatement} from './account-credentials';
import {claimProjectFields,managePool,claimTask,changeClaim,updateClaimDetails} from './claims';
import {ensureClaimsSchema} from './claims-schema.mjs';
import {ensureClaimDetailsSchema} from './claim-details-schema.mjs';
import { deleteTasks, editTask, failTask, failTasks } from './task-mutations';
import {recordPresence,presenceList} from './presence';
import { ensureWorkAccountDeletion, changeWorkAccountDeletion } from './work-account-deletion';
import { ensureProjectLinks, projectLinkFields, resolveProjectLinks } from './project-links';
import { exportArchive } from './archive-export';
import { ensureProfitSchema } from './profit-schema.mjs';
import { projectArchive } from './project-archive';
import { ensureDeletionSchema, changeDeletion } from './admin-deletion';
import { invoicePdf } from './invoice-pdf';
import { getClient } from './database';
import { databaseHealth } from './database-health';
import { z } from 'zod';
import { DB, stmt, one, all, id, sha, token, hashPassword, checkPassword, cookie, setCookie, session, loginResponse, fail, originCheck, audit, config, constantEqual } from './auth';
import { parseDuration, hoursSignature, PAY_BASES, allocateTaskTime, midnight, weekStart, addDays, splitDays, csv } from './core.mjs';
import { buildExportReport, renderExportCsv } from './export-data';
import { renderExportXlsx } from './export-xlsx';
import { renderExportPdf } from './export-pdf';
import { ensureTimerSchema } from './timer-schema.mjs';
import { ensureLogSchema } from './log-schema';
import { ensurePayrollSchema, paymentPreview, recordPayment, invoiceDetail } from './payroll';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const name = z.string().trim().min(1).max(150), password = z.string().min(12, 'Use at least 12 characters.').max(128), uid = z.string().min(1).max(100), date = z.string().refine(v => { try {
    midnight(v);
    return true;
}
catch {
    return false;
} }, 'Invalid date'), email = z.string().trim().email().max(254).transform(v => v.toLowerCase());
const taskInput = z.object({ id: uid.optional(), version: z.number().int().optional(), date, project_id: uid, account_id: uid, video_id: z.string().min(1).max(250).refine(v => v.trim().length > 0, 'Task ID is required.'), user_id: uid.optional(), duration: z.string().optional(), status: z.enum(['PENDING', 'APPROVED', 'RETURNED', 'SKIPPED (NO CHANGES)']), notes: z.string().max(5000).default(''), start_ms: z.number().int().optional(), minutes: z.number().int().min(0).max(1440).default(0) });
const admin = (u: {role:string}) => { if (u.role !== 'ADMIN')
    fail('Administrator access required.', 403); };
let schemasReady: Promise<unknown> | undefined;
function ensureAllSchemas() {
    if (!schemasReady) {
        const client = getClient();
        schemasReady = Promise.all([
            ensurePayrollSchema(),
            ensureLogSchema(),
            ensureTimerSchema(client),
            ensureEmployeeApproval(),
            ensureDeletionSchema(),
            ensureProfitSchema(client),
            ensureEmployeeRates(client),
            ensureProjectLinks(),
            ensureWorkAccountDeletion(),
            ensureClaimsSchema(client),
            ensureClaimDetailsSchema(client),
            ensureProjectGuidelineSchema(),
            ensureUnifiedSchema(),
            ensureDirectAssignmentSchema(),
            ensureProfilePayrollSchema(),
        ]).catch(error => { schemasReady = undefined; throw error; });
    }
    return schemasReady;
}
async function assignment(u: {id:string;role:string}, project: string, account?: string) { const p = await one("SELECT p.*,(SELECT deleted_at FROM deleted_records WHERE entity=\'projects\' AND entity_id=p.id) AS deleted_at,COALESCE(ea.enabled,0) AS employee_approval_enabled,COALESCE(s.enabled,0) AS time_tracking_enabled,COALESCE(l.work_enabled,0) AS work_enabled,COALESCE(l.work_url,\'\') AS work_url,COALESCE(l.assistant_enabled,0) AS assistant_enabled,COALESCE(l.assistant_url,\'\') AS assistant_url FROM projects p LEFT JOIN project_employee_approval ea ON ea.project_id=p.id LEFT JOIN project_time_tracking s ON s.project_id=p.id LEFT JOIN project_links l ON l.project_id=p.id WHERE p.id=? AND p.status='active'", project); if (!p)
    fail('Choose an active project.'); if (u.role !== 'ADMIN' && !await one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', project, u.id))
    fail('You are not assigned to this project.', 403); if (account) {
    if (!await one('SELECT 1 FROM accounts WHERE id=? AND project_id=? AND active=1', account, project))
        fail('Choose an active account for this project.');
    if (u.role !== 'ADMIN' && !await one('SELECT 1 FROM account_assignments WHERE account_id=? AND user_id=?', account, u.id))
        fail('You are not assigned to this account.', 403);
} return p; }
async function taskOwner(u: {id: string; role: string}, requested?: string, existing?: string) {
    if (u.role !== 'ADMIN' && requested && requested !== u.id) fail('You can only log your own tasks.', 403);
    if (existing && requested && requested !== existing) fail('The annotator cannot change on an existing task.');
    const who = existing ?? requested ?? u.id;
    if (!existing && !await one('SELECT 1 FROM users WHERE id=? AND active=1', who)) fail('Choose an active annotator.');
    return who;
}
function taskMeasures(b: {duration?: string; minutes: number}, basis: string) {
    // Ignore hidden fields, including stale values after switching project types.
    return { seconds: basis === 'VIDEO_HOUR' ? parseDuration(b.duration) : 0, minutes: basis === 'TASK' ? 0 : b.minutes };
}
async function editableWeek(user: string, start: number, end = start + 1) { if (await one("SELECT 1 FROM timesheets WHERE user_id=? AND status IN ('SUBMITTED','APPROVED') AND start_ms<? AND end_ms>?", user, end, start))
    fail('This week is locked. Ask your coordinator to return the timesheet.', 409); }
async function dailyWarning(user: string, start: number, end: number) { for (const d of splitDays(start, end)) {
    const a = midnight(d.date), b = a + 86400000, rows = await all('SELECT start_ms,end_ms FROM time_entries WHERE user_id=? AND start_ms<? AND COALESCE(end_ms,?)>?', user, b, Date.now(), a);
    const secs = rows.reduce((sum, r) => sum + Math.max(0, Math.min(r.end_ms ?? Date.now(), b) - Math.max(r.start_ms, a)) / 1000, 0);
    if (secs > 43200)
        return 'You have logged more than 12 hours in a Manila day. Please review your entries.';
} return null; }
export async function handle(req: Request) {
    try {
        await preparePreview();
        const path = new URL(req.url).pathname.replace(/^\/api\//, ''), method = req.method, now = Date.now();
        if (!['GET', 'HEAD'].includes(method))
            originCheck(req);
        if (['auth/me','auth/login','auth/google','auth/google/callback'].includes(path) && config('ADMIN_EMAIL') && config('ADMIN_PASSWORD_HASH')) {
            const adminEmail = config('ADMIN_EMAIL').trim().toLowerCase();
            const hash = config('ADMIN_PASSWORD_HASH');
            if (!passwordHashInfo(hash)) fail('Administrator password hash configuration is invalid.',503);
            await stmt("INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES(?,?,?,?,'ADMIN',1,?) ON CONFLICT(email) DO NOTHING",id(),config('ADMIN_NAME')||'Administrator',adminEmail,hash,now).run();
        }
        if(process.env.VERCEL_ENV==='preview' && path==='auth/me' && reserved(config('ADMIN_EMAIL')) && config('ADMIN_PASSWORD_HASH')) {
            await stmt("INSERT OR IGNORE INTO wz_owner SELECT 1,id FROM users WHERE lower(email)=? AND role='ADMIN' AND active=1",config('ADMIN_EMAIL').trim().toLowerCase()).run();
        }
        const googleEnabled=!!(config('GOOGLE_CLIENT_ID')&&config('GOOGLE_CLIENT_SECRET')&&config('APP_URL')&&config('GOOGLE_LOGIN_ENABLED')==='true');
        if (method === 'POST' && (path === 'auth/forgot-password' || path === 'auth/reset-password')) {
            const input = await req.json().catch(() => fail('Invalid recovery request.'));
            if (path === 'auth/forgot-password') {
                const b = z.object({email}).strict().parse(input);
                await requestRecovery(req, b.email);
                return json({ok:true}, 202);
            }
            const b = z.object({token:z.string().regex(/^[a-f0-9]{64}$/),password}).strict().parse(input);
            await finishRecovery(b.token, b.password);
            return json({ok:true});
        }
        if(path==='auth/activate' && method==='POST')return json(await activate(await req.json()));
        if (path === 'project-invites/guest' && method === 'POST') {
            const result = await guestInvite(req, await req.json());
            return result instanceof Response ? result : json(result);
        }
        if(path==='recruitment/onboard/inspect' && method==='POST'){
            if(!isUnifiedRecruitmentEnabled())return featureDisabled('unified_recruitment');
            return json(await inspectOnboardingToken(await req.json()));
        }
        if(path==='recruitment/onboard/complete' && method==='POST'){
            if(!isUnifiedRecruitmentEnabled())return featureDisabled('unified_recruitment');
            return await completeOnboardingToken(req, await req.json());
        }
        if(path.startsWith('v1/recruitment/')){
            if(!isUnifiedRecruitmentEnabled())return featureDisabled('unified_recruitment');
            const svc=verifyCareersServiceRequest(req);
            if(!svc.ok)return svc.response;
            if(path==='v1/recruitment/projects' && method==='GET'){
                return json({projects:await listActiveRecruitmentProjects()});
            }
            if(path==='v1/recruitment/onboard/preview' && method==='POST'){
                return json(await previewOnboardingBatch(svc.delegatedActorId || 'careers-service', await req.json()));
            }
            if(path==='v1/recruitment/onboard/confirm' && method==='POST'){
                return json(await confirmOnboardingBatch(svc.delegatedActorId || 'careers-service', await req.json(), {fromService:true}));
            }
            if(path==='v1/recruitment/account-status/batch' && method==='POST'){
                return json(await detectWorkzoneAccountsBatch(svc.delegatedActorId, await req.json()));
            }
            if(path==='v1/recruitment/link-employee' && method==='POST'){
                return json(await approveEmployeeLinkFromService(svc.delegatedActorId, await req.json()));
            }
            fail('Route not found.',404);
        }
        if(process.env.VERCEL_ENV==='preview' && ['admin/database-health','sync','auth/setup','accounts/credentials'].includes(path))fail('Unavailable in isolated previews.',403);
        if (path === 'auth/me') {
            const u = await session(req);
            // The authenticated workspace handler initializes its schemas. Keep the identity check lightweight.
            return json({ preview:process.env.VERCEL_ENV==='preview',user: u, setup: u ? false : !await one('SELECT id FROM users LIMIT 1'), owner_setup: false, google_configured: googleEnabled, google_only: false });
        }
        if (!googleEnabled && (path === 'auth/google' || path === 'auth/google/callback')) fail('Sign in using your email and password.',404);
        if (path === 'auth/setup' && method === 'POST') {
            if (await one('SELECT id FROM users LIMIT 1'))
                fail('Workspace is already initialized.', 409);
            const b = z.object({ name, email, password, bootstrap_token: z.string().optional() }).parse(await req.json());
            const trusted = false;
            if (!trusted && (!config('BOOTSTRAP_TOKEN') || !constantEqual(b.bootstrap_token ?? '', config('BOOTSTRAP_TOKEN'))))
                fail('A valid bootstrap token is required.', 403);
            const u = { id: id(), name: b.name, email: b.email, role: 'ADMIN' };
            await DB().batch([stmt("INSERT INTO users(id,name,email,password_hash,role,created_at) SELECT ?,?,?,?,'ADMIN',? WHERE NOT EXISTS(SELECT 1 FROM users)", u.id, u.name, u.email, await hashPassword(b.password), now)]);
            if (!await one('SELECT id FROM users WHERE id=?', u.id))
                fail('Workspace is already initialized.', 409);
            return loginResponse(req, u);
        }
        if (path === 'auth/login' && method === 'POST') {

            const b = z.object({ email, password: z.string().max(128) }).parse(await req.json());
            const key = await throttleLogin(req, b.email, now);
            const u = await one('SELECT * FROM users WHERE email=? AND active=1', b.email);
            const valid = await checkPassword(b.password, u?.password_hash);
            if (!u || !valid)
                fail('Email or password is incorrect.', 401);
            if (needsPasswordUpgrade(u.password_hash)) await stmt('UPDATE users SET password_hash=? WHERE id=? AND password_hash=?', await hashPassword(b.password), u.id, u.password_hash).run();
            await stmt('DELETE FROM login_attempts WHERE key=?', key).run();
            return loginResponse(req, u);
        }
        if (path === 'auth/google' && method === 'GET') {
            if (!config('GOOGLE_CLIENT_ID') || !config('GOOGLE_CLIENT_SECRET'))
                fail('Google sign-in is not configured.', 503);
            const state = token(), verifier = token(), challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
            await stmt('INSERT INTO oauth_states(state_hash,verifier,expires_at) VALUES(?,?,?)', await sha(state), verifier, now + 600000).run();
            const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
            url.search = new URLSearchParams({ client_id: config('GOOGLE_CLIENT_ID'), redirect_uri: config('APP_URL') + '/api/auth/google/callback', response_type: 'code', scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' }).toString();
            return new Response(null, { status: 302, headers: { Location: url.toString(), 'Set-Cookie': setCookie(req, 'aces_oauth', state, 600) } });
        }
        if (path === 'auth/google/callback' && method === 'GET') {
            const params = new URL(req.url).searchParams, state = params.get('state') ?? '';
            if (!state || !constantEqual(state, cookie(req, 'aces_oauth')))
                fail('Sign-in state mismatch.', 403);
            const saved = await one('DELETE FROM oauth_states WHERE state_hash=? AND expires_at>? RETURNING *', await sha(state), now);
            if (!saved || !params.get('code'))
                fail('Google sign-in expired. Please try again.', 403);
            const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code: params.get('code')!, client_id: config('GOOGLE_CLIENT_ID'), client_secret: config('GOOGLE_CLIENT_SECRET'), redirect_uri: config('APP_URL') + '/api/auth/google/callback', grant_type: 'authorization_code', code_verifier: saved.verifier }), signal: AbortSignal.timeout(10000) });
            if (!r.ok)
                fail('Google sign-in could not be verified.', 401);
            const tok = await r.json() as {access_token:string}, info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(10000) });
            if (!info.ok)
                fail('Google identity could not be verified.', 401);
            const g = await info.json() as {email_verified:boolean;email:string;sub:string};
            if (g.email_verified!==true || !g.email || !g.sub)
                fail('Use a verified Google email.', 403);
            const u = await one('SELECT * FROM users WHERE email=? AND active=1', g.email.toLowerCase());
            if (!u || (!u.password_hash && !u.google_sub) || (u.google_sub && u.google_sub !== g.sub))
                fail('Ask your coordinator to create an account for this email.', 403);
            const linked=await stmt('UPDATE users SET google_sub=? WHERE id=? AND email=? AND active=1 AND (google_sub IS NULL OR google_sub=?)',g.sub,u.id,g.email.toLowerCase(),g.sub).run();
            if(!linked.rowsAffected)fail('Google account changed. Please sign in again.',403);
            const response = await loginResponse(req, u);
            response.headers.set('Location', '/');
            return new Response(null, { status: 302, headers: response.headers });
        }
        const realUser = await session(req, !(path==='zone'&&method==='GET') && !['sync','presence','admin/presence'].includes(path) && !((path === 'workspace' || (path === 'tasks' && method === 'GET')) && new URL(req.url).searchParams.get('background') === '1'));
        if (!realUser)
            fail('Your session has expired. Please sign in.', 401);
        if (path === 'auth/logout' && method === 'POST') {
            await stmt('DELETE FROM sessions WHERE token_hash=?', await sha(cookie(req, 'aces_session'))).run();
            return new Response('{}', { headers: { 'Set-Cookie': setCookie(req, 'aces_session', '', 0) } });
        }
        if (path === 'preview/employees' && method === 'GET') {
            return json(await listPreviewEmployees(realUser));
        }
        if (path === 'preview/enter' && method === 'POST') {
            return json(await enterPreview(req, realUser, await req.json()));
        }
        if (path === 'preview/exit' && method === 'POST') {
            return json(await exitPreview(req, realUser));
        }
        const preview = await getActivePreview(req, realUser);
        if (preview && !['GET', 'HEAD'].includes(method)) {
            return json({ error: 'Employee Preview is read-only. Exit preview to make changes.', code: 'preview_read_only' }, 403);
        }
        const u = preview ? preview.effectiveUser : realUser;
        if (preview && (path.startsWith('admin/') || path.startsWith('recruitment/') || path.startsWith('marketplace/admin/') || path.startsWith('projects/direct-assignment'))) {
            fail('Access denied in Employee Preview.', 403);
        }
        if (preview && path === 'zone' && new URL(req.url).searchParams.get('view') === 'Executive') {
            fail('Access denied in Employee Preview.', 403);
        }
        if (preview && path === 'audit' && !new URL(req.url).searchParams.get('task')) {
            fail('Access denied in Employee Preview.', 403);
        }
        if (path === 'admin/database-health' && method === 'GET') {
            admin(u);
            return json(await databaseHealth());
        }
        if (!preview) {
            await ensureAllSchemas();
        }
        if (path === 'admin/project-archive/export' && method === 'POST') {
            admin(u);
            const b=z.object({ids:z.array(uid).min(1).max(1000)}).parse(await req.json());
            const {pdf,receipt}=await exportArchive(u,b.ids);
            return new Response(new Uint8Array(pdf),{headers:{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="workhub-archive-backup.pdf"','Cache-Control':'private, no-store','X-Archive-Receipt':receipt}});
        }
        if (path === 'admin/project-archive' && method === 'POST') {
            admin(u);
            const b = z.object({action:z.enum(['archive','restore','empty']),ids:z.array(uid).min(1).max(1000),confirmation:z.string().optional(),receipt:z.string().max(128).optional()}).parse(await req.json());
            if (b.action === 'empty' && b.confirmation !== 'EMPTY ARCHIVE') fail('Type EMPTY ARCHIVE to confirm permanent deletion.',400);
            return json(await projectArchive(u,b.action,b.ids,b.receipt));
        }
        if (path === 'admin/deletion' && method === 'POST') {
            admin(u);
            const b = z.object({ entity:z.enum(['projects','users','invoices','accounts']), id:uid, action:z.enum(['delete','restore']) }).parse(await req.json());
            return json(b.entity==='accounts' ? await changeWorkAccountDeletion(u,b.id,b.action) : await changeDeletion(u,b.entity,b.id,b.action));
        }
        if (path === 'admin/presence' && method === 'GET') { admin(u); return json(await presenceList()); }
        if (path === 'auth/sessions/revoke-others' && method === 'POST') {
            await stmt('DELETE FROM sessions WHERE user_id=? AND token_hash!=?', u.id, await sha(cookie(req, 'aces_session'))).run();
            return json({saved:true});
        }
        if (!preview) {
            // A restricted recruit needs their own signing checklist, never the workspace snapshot.
            if (path==='workspace' && method==='GET' && u.role==='EMPLOYEE' &&
                await hasBlockingRecruitmentOnboarding(u.id)) {
                return json({user:u,onboarding:{...await employeeOnboarding(u),recruitment_pending:true}});
            }
            await workforceAccess(u,path,req);
        }
        if (path === 'users/bulk' || path === 'contracts' || path.startsWith('contracts/')) {
            if (preview?.mode === 'generic') {
                if (path === 'contracts' && method === 'GET') return json(genericPreviewContracts());
                fail('Not available in synthetic preview.', 404);
            }
            return await contractRoute(req,u,path,{readOnly:Boolean(preview)});
        }
        if (path === 'auth/password' && method === 'POST') {
            await ensureContracts();
            const b = z.object({ current_password: z.string(), password }).parse(await req.json()), record = await one('SELECT password_hash FROM users WHERE id=?', u.id);
            if (!record) fail('Account unavailable.',401);
            if (record.password_hash && !await checkPassword(b.current_password, record.password_hash))
                fail('Current password is incorrect.', 403);
            if (await checkPassword(b.password, record.password_hash)) fail('Choose a password different from your current password.');
            await DB().batch([stmt('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(b.password), u.id), stmt('INSERT INTO user_onboarding(user_id,require_password_change) VALUES(?,0) ON CONFLICT(user_id) DO UPDATE SET require_password_change=0',u.id), stmt('DELETE FROM sessions WHERE user_id=?', u.id), audit(u, 'users', u.id, 'password_changed', null, null)]);
            return loginResponse(req, u);
        }
        let onboardingPreview: { requires_password_change: boolean; requires_contract_signature: boolean; recruitment_pending?: boolean } | null = null;
        if (u.role === 'EMPLOYEE' && preview?.mode !== 'generic') {
            const onboarding = await employeeOnboarding(u);
            const recruitmentPending = !preview && path==='workspace' && method==='GET' ? false : await hasBlockingRecruitmentOnboarding(u.id, { readOnly: Boolean(preview) });
            if (onboarding.requires_password_change || onboarding.requires_contract_signature || recruitmentPending) {
                if (preview) {
                    onboardingPreview = { ...onboarding, recruitment_pending: recruitmentPending };
                } else {
                    if (path === 'workspace' && method === 'GET') return json({ user: u, onboarding: recruitmentPending ? { ...onboarding, recruitment_pending: true } : onboarding });
                    fail(
                        recruitmentPending && !onboarding.requires_password_change && !onboarding.requires_contract_signature
                            ? 'Onboarding complete. Awaiting final administrator activation before workspace access.'
                            : 'Complete your employee onboarding before opening the workspace.',
                        403,
                    );
                }
            }
        }
        if (path.startsWith('recruitment/')) {
            if (!isUnifiedRecruitmentEnabled()) return featureDisabled('unified_recruitment');
            admin(u);
            if (path === 'recruitment/link-employee' && method === 'POST') {
                return json(await approveEmployeeLink(u, await req.json()));
            }
            if (path === 'recruitment/applicants' && method === 'GET') {
                return json(await listCareersApplicantsForAdmin(u, new URL(req.url).searchParams));
            }
            if (path === 'recruitment/onboardings' && method === 'GET') {
                return json(await listWorkzoneOnboardings());
            }
            if (path === 'recruitment/onboard/preview' && method === 'POST') {
                return json(await previewOnboardingBatch(u.id, await req.json()));
            }
            if (path === 'recruitment/onboard/confirm' && method === 'POST') {
                return json(await confirmOnboardingBatch(u.id, await req.json()));
            }
            if (path === 'recruitment/onboard/activate' && method === 'POST') {
                return json(await activateOnboarding(u, await req.json()));
            }
            if (path === 'recruitment/onboard/revoke' && method === 'POST') {
                return json(await revokeOnboarding(u, await req.json()));
            }
            if (path === 'recruitment/onboard/resend' && method === 'POST') {
                return json(await resendOnboardingLink(u, await req.json()));
            }
            if (path === 'recruitment/onboard/reconcile' && method === 'POST') {
                return json(await reconcileOnboardings(u));
            }
            fail('Route not found.', 404);
        }
        if (path.startsWith('marketplace/')) {
            if (!isProjectMarketplaceEnabled()) return featureDisabled('project_marketplace');
            if (path.startsWith('marketplace/admin/')) {
                admin(u);
                if (path === 'marketplace/admin/openings' && method === 'GET') {
                    return json(await listAdminOpenings());
                }
                if (path === 'marketplace/admin/openings' && method === 'POST') {
                    return json(await upsertProjectOpening(u, await req.json()));
                }
                if (path === 'marketplace/admin/applicants' && method === 'GET') {
                    const projectId = new URL(req.url).searchParams.get('project_id') || '';
                    return json(await listProjectApplicantsForAdmin(projectId));
                }
                if (path === 'marketplace/admin/review' && method === 'POST') {
                    return json(await reviewMarketplaceApplications(u, await req.json()));
                }
                fail('Route not found.', 404);
            }
            if (preview?.mode === 'generic') {
                const syn = genericPreviewMarketplace();
                if (path === 'marketplace/projects' && method === 'GET') return json({ projects: syn.projects });
                if (path === 'marketplace/applications' && method === 'GET') return json({ applications: syn.applications });
                fail('Not available in synthetic preview.', 404);
            }
            if (path === 'marketplace/projects' && method === 'GET') {
                return json(await listAvailableProjectsForUser(u));
            }
            if (path === 'marketplace/applications' && method === 'GET') {
                return json(await listMyProjectApplications(u));
            }
            if (path === 'marketplace/apply' && method === 'POST') {
                return json(await applyToInternalProject(u, await req.json()));
            }
            if (path === 'marketplace/withdraw' && method === 'POST') {
                return json(await withdrawInternalApplication(u, await req.json()));
            }
            fail('Route not found.', 404);
        }
        if (path === 'zone') {
            if (preview && new URL(req.url).searchParams.get('action')?.startsWith('qa.')) fail('Private QA results are unavailable during employee preview.',403);
            if (preview?.mode === 'generic') {
                return json(genericPreviewZone(new URL(req.url).searchParams.get('view')));
            }
            return await workzone(req, u);
        }
        if (path === 'profile' && method === 'GET') {
            if (preview?.mode === 'generic') return json(genericPreviewProfile());
            return await getProfilePayload(u, { readOnly: Boolean(preview) });
        }
        if (path === 'profile' && method === 'POST') {
            return json(await updatePersonalProfile(u, await req.json()));
        }
        if (path === 'profile/photo' && method === 'POST') {
            return json(await uploadProfilePhoto(req, u));
        }
        if ((path === 'profile/photo' && method === 'DELETE') || (path === 'profile/photo/remove' && method === 'POST')) {
            return json(await removeProfilePhoto(u));
        }
        const photoRoute = /^profile\/photo\/([^/]+)$/.exec(path);
        if (photoRoute && method === 'GET') {
            if (preview?.mode === 'generic') fail('Photo not found.', 404);
            return await serveProfilePhoto(u, decodeURIComponent(photoRoute[1]));
        }
        if (path === 'profile/payout') {
            if (preview?.mode === 'generic') return json(null);
            return await payoutProfile(req, u);
        }
        if (path === 'presence' && method === 'POST') { await recordPresence(req,u.id); return json({saved:true}); }
        if (path === 'workspace' && method === 'GET') {
            const baseCaps = {
                workforceManagedProjects: !preview && realUser.role === 'ADMIN' && workforceEnabled(),
                unifiedRecruitment: !preview && realUser.role === 'ADMIN' && isUnifiedRecruitmentEnabled(),
                projectMarketplace: isProjectMarketplaceEnabled(),
            };
            if (preview?.mode === 'generic') {
                return json(genericPreviewSnapshot(realUser, { ...baseCaps, employeePreview: false }));
            }
            const snap = await snapshot(u, new URL(req.url).searchParams, { readOnly: Boolean(preview) });
            const caps = {
                ...baseCaps,
                employeePreview: !preview && isEmployeePreviewEnabled() && Boolean(snap.super_admin),
            };
            return json({
                ...snap,
                capabilities: caps,
                ...(preview
                    ? {
                        super_admin: false,
                        employee_preview: {
                            active: true,
                            mode: preview.mode,
                            targetUser: { id: u.id, name: u.name, email: u.email, role: u.role },
                            realAdmin: { id: realUser.id, name: realUser.name, email: realUser.email },
                        },
                        ...(onboardingPreview ? { onboarding_preview: onboardingPreview } : {}),
                    }
                    : {}),
            });
        }
        if (path === 'tasks' && method === 'GET') {
            if (preview?.mode === 'generic') {
                const syn = genericPreviewSnapshot(realUser, { unifiedRecruitment: false, projectMarketplace: isProjectMarketplaceEnabled(), employeePreview: false });
                return json({ tasks: syn.tasks, times: syn.times, summaries: {}, total: syn.tasks.length, page: 0, limit: 25 });
            }
            return json(await taskPage(u, new URL(req.url).searchParams));
        }
        if (path === 'tasks/archive' && method === 'GET') {
            if (preview?.mode === 'generic') return json({ tasks: [], total: 0, limit: 25 });
            const page = z.coerce.number().int().min(0).max(1000000).parse(new URL(req.url).searchParams.get('page') ?? 0);
            return json(await employeeTaskArchive(u,page));
        }
        if (['payroll/preview', 'payroll/pay'].includes(path) && method === 'POST') {
            admin(u);
            const filtersInput = z.object({ from: date.optional(), to: date.optional(), employee: z.string().max(100).optional(), project: z.string().max(100).optional(), account: z.string().max(100).optional(), status: z.string().max(50).optional(), pay_basis: z.enum(['TASK', 'VIDEO_HOUR', 'WORKING_HOUR']).optional() }).strict();
            if (path === 'payroll/preview') {
                const b = z.object({ filters: filtersInput }).strict().parse(await req.json());
                if (b.filters.from && b.filters.to && b.filters.from > b.filters.to) fail('Choose a valid date range.');
                return json(await paymentPreview(u, b.filters));
            }
            const contentType = (req.headers.get('content-type') || '').toLowerCase();
            let rawPayload: unknown;
            let proofImage: string | undefined;
            if (contentType.includes('multipart/form-data')) {
                if (Number(req.headers.get('content-length')) > 2 * 1024 * 1024 + 65536) {
                    fail('Choose a proof image of 2 MB or less.', 413);
                }
                const form = await req.formData();
                const payloadRaw = form.get('payload');
                if (typeof payloadRaw !== 'string') fail('Missing payment payload.');
                rawPayload = JSON.parse(payloadRaw);
                const proofFile = form.get('proof');
                if (proofFile instanceof File && proofFile.size > 0) {
                    proofImage = await validatePaymentImageFile(proofFile);
                } else if (proofFile && !(proofFile instanceof File)) {
                    fail('Choose a PNG or JPEG proof image.');
                }
            } else {
                rawPayload = await req.json();
            }
            const b = z.object({
                filters: filtersInput,
                signature: z.string().regex(/^[a-f0-9]{64}$/),
                request_id: z.string().uuid(),
                reference: z.string().max(250).default(''),
                notes: z.string().max(2000).default(''),
                adjustment_cents: z.number().int().min(-100_000_000).max(100_000_000).default(0),
                adjustment_reason: z.string().trim().max(250).default(''),
                expected_total_cents: z.number().int().positive().max(1_000_000_000).optional(),
                period_type: z.enum(['weekly', 'monthly', 'custom']).optional(),
                period_label: z.string().trim().max(160).optional(),
            }).strict().parse(rawPayload);
            if (b.filters.from && b.filters.to && b.filters.from > b.filters.to) fail('Choose a valid date range.');
            const result = await recordPayment(u, { ...b, proof_image: proofImage });
            return json(result);
        }
        const proofRoute = /^invoices\/([^/]+)\/proof$/.exec(path);
        if (proofRoute) return await paymentProof(req, u, proofRoute[1]);
        const emailPreviewRoute = /^invoices\/([^/]+)\/email-preview$/.exec(path);
        if (emailPreviewRoute && method === 'GET') {
            admin(u);
            return json(await previewPaidInvoiceEmail(u, emailPreviewRoute[1]));
        }
        const sendEmailRoute = /^invoices\/([^/]+)\/send-email$/.exec(path);
        if (sendEmailRoute && method === 'POST') {
            admin(u);
            return json(await sendPaidInvoiceEmail(u, sendEmailRoute[1], await req.json()));
        }
        if (path.startsWith('invoices/') && method === 'GET') {
            const invoice = await invoiceDetail(u, path.slice('invoices/'.length));
            if (new URL(req.url).searchParams.get('format') === 'pdf') {
                const body = await invoicePdf(invoice);
                return new Response(new Uint8Array(body), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${invoice.number}.pdf"`, 'Cache-Control': 'private, no-store' } });
            }
            if (new URL(req.url).searchParams.get('format') === 'csv') {
                const body = csv([['INVOICE',invoice.number],['EMPLOYEE',invoice.employee_name],['PAID ON',new Date(invoice.paid_at).toISOString()],['TOTAL PAID (PHP)',invoice.total_cents/100],['REFERENCE',invoice.reference],['NOTES',invoice.notes],[],['WORK DATE','TASK ID','PROJECT','ACCOUNT','PAY BASIS','UNITS','RATE (PHP)','PAID (PHP)'],...invoice.items.map((line:Row)=>[line.work_date,line.task_label,line.project_name,line.account_name,PAY_BASES[line.pay_basis as keyof typeof PAY_BASES],line.units,line.rate_cents/100,line.amount_cents/100])]);
                return new Response(body,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${invoice.number}.csv"`,'Cache-Control':'no-store'}});
            }
            return json(invoice);
        }
        if (path==='accounts/project' && method==='POST') return json(await projectAccounts(u,await req.json()));
        if (path==='accounts/credentials' && method==='POST') {
            const response=json(await accountCredentials(u,await req.json().catch(()=>fail('Invalid credential request.'))));
            response.headers.set('Cache-Control','private, no-store, max-age=0');
            return response;
        }
        if (path.startsWith('claims/') && method === 'POST') {
            const body=await req.json();
            if(path==='claims/details')return json(await updateClaimDetails(u,body));
            if(path==='claims/pool')return json(await managePool(u,body));
            if(path==='claims/claim')return json(await claimTask(u,body));
            if(path==='claims/release')return json(await changeClaim(u,body,'release'));
            if(path==='claims/complete')return json(await changeClaim(u,body,'complete'));
            if(path==='claims/admin')return json(await changeClaim(u,body,'admin'));
        }
        if (path === 'tasks/return' && method === 'POST') return json(await returnTask(u,await req.json()));
        if (path === 'tasks/bulk-return' && method === 'POST') return json(await returnTasks(u,await req.json()));
        if (path === 'tasks/fail' && method === 'POST') {
            admin(u);
            const input = z.object({id:uid,version:z.number().int().positive(),reason:z.string().trim().max(2000).default('')}).strict().parse(await req.json());
            return json(await failTask(u,input));
        }
        if (path === 'tasks/bulk-fail' && method === 'POST') {
            admin(u);
            const input = z.object({tasks:z.array(z.object({id:uid,version:z.number().int().positive()}).strict()).min(1).max(100),reason:z.string().trim().max(2000).default('')}).strict().parse(await req.json());
            return json(await failTasks(u,input));
        }
        if (path === 'tasks' && method === 'POST') {
            const body=await req.json();
            const b = taskInput.parse(body);
            if (b.id) { await editTask(u,b);  return json({saved:true,id:b.id,sync:'queued'}); }
            if (u.role !== 'ADMIN' && !['PENDING', 'SKIPPED (NO CHANGES)'].includes(b.status))
                fail('Only coordinators can approve or return tasks.', 403);
            const p = await assignment(u, b.project_id, b.account_id);
            const who = await taskOwner(u, b.user_id);
            const { seconds, minutes } = taskMeasures(b, p.pay_basis);
            await editableWeek(who, midnight(b.date));
            const duplicate = await one('SELECT * FROM task_entries WHERE project_id=? AND account_id=? AND video_id=? AND id!=?', b.project_id, b.account_id, b.video_id, b.id ?? '');
            if (duplicate)
                fail('This task ID already exists in this project and account.', 409, { existing_id: u.role === 'ADMIN' || duplicate.user_id === u.id ? duplicate.id : null, existing: u.role === 'ADMIN' || duplicate.user_id === u.id ? duplicate : null, duplicate: true });
            const taskId = b.id ?? id(), after = { ...b, id: taskId, duration_seconds: seconds, user_id: who };
            const statements: ReturnType<typeof stmt>[] = [];
                statements.push(stmt('INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,created_at,updated_at,pay_basis,rate_cents) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', taskId, b.date, b.project_id, b.account_id, who, b.video_id, seconds, b.status, b.notes, now, now, p.pay_basis, p.rate_cents));
            if(body.details!==undefined){
                const details=z.array(z.object({name:uid,value:z.string().trim().max(500)}).strict()).max(15).parse(body.details);
                const fields=fieldNames((await one("SELECT json_extract(data,'$.fields') AS names FROM wz_spaces WHERE scope=?",b.project_id))?.names);
                if(details.some(d=>!fields.includes(d.name)))fail('Project fields changed. Refresh before submitting.',409);
                if(details.length)statements.push(stmt('INSERT INTO wz_task_fields VALUES(?,?)',taskId,JSON.stringify(details)));
            }
            if (minutes > 0) {
                const dateStart = midnight(b.date);
                const existing = await all('SELECT start_ms,end_ms FROM time_entries WHERE user_id=? AND start_ms<? AND COALESCE(end_ms,?)>?', who, dateStart + 86400000, now, dateStart);
                let slots;
                try { slots = allocateTaskTime(b.date, minutes, existing, now); }
                catch (error) { fail((error as Error).message); }
                for (const slot of slots!) {
                    await editableWeek(who, slot.start_ms, slot.end_ms);
                    statements.push(stmt("INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis) VALUES(?,?,?,?,?,?,?,'task',?,?,?)", id(), b.project_id, who, taskId, slot.start_ms, slot.end_ms, p.rate_cents, 'Task minutes: automatically allocated; not exact clock times.', now, p.pay_basis));
                }
            }
            statements.push(audit(u, 'task_entries', taskId, 'created', null, after));
            await DB().batch(statements);
            return json({ saved: true, id: taskId, warning: minutes ? await dailyWarning(who, midnight(b.date), midnight(addDays(b.date, 1))) : null });
        }
        if (path === 'tasks/bulk' && method === 'POST') {
            const parsed = z.object({ tasks: z.array(taskInput.omit({ id: true, version: true, start_ms: true }).strict()).min(1, 'Enter at least one task.').max(100, 'Upload up to 100 tasks at a time.') }).strict().safeParse(await req.json());
            if (!parsed.success) return json({ error: parsed.error.issues.map(issue => `${typeof issue.path[1] === 'number' ? `Row ${issue.path[1] + 1}: ` : ''}${issue.path.slice(2).join('.')}${issue.path.length > 2 ? ': ' : ''}${issue.message}`).join(' ') }, 400);
            const rows = parsed.data.tasks;
            const seen = new Set<string>();
            for (let index = 0; index < rows.length; index++) {
                const row = rows[index], key = JSON.stringify([row.project_id, row.account_id, row.video_id]);
                if (seen.has(key)) fail(`Row ${index + 1}: This task ID appears more than once in the upload.`, 409);
                seen.add(key);
            }
            const statements: ReturnType<typeof stmt>[] = [], projectCache = new Map<string, Row>(), unlocked = new Set<string>(), dayTimes = new Map<string, Row[]>();
            for (let index = 0; index < rows.length; index++) {
                const row = rows[index];
                try {
                    if (u.role !== 'ADMIN' && !['PENDING', 'SKIPPED (NO CHANGES)'].includes(row.status)) fail('Only coordinators can approve or return tasks.', 403);
                    const projectKey = JSON.stringify([row.project_id, row.account_id]);
                    if (!projectCache.has(projectKey)) projectCache.set(projectKey, await assignment(u, row.project_id, row.account_id));
                    const project = projectCache.get(projectKey)!, dateStart = midnight(row.date), taskId = id();
                    const who = await taskOwner(u, row.user_id), dayKey = JSON.stringify([who, row.date]);
                    const { seconds, minutes } = taskMeasures(row, project.pay_basis);
                    if (!unlocked.has(dayKey)) { await editableWeek(who, dateStart); unlocked.add(dayKey); }
                    statements.push(stmt('INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,created_at,updated_at,pay_basis,rate_cents) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', taskId, row.date, row.project_id, row.account_id, who, row.video_id, seconds!, row.status, row.notes, now, now, project.pay_basis, project.rate_cents));
                    if (minutes > 0) {
                        if (!dayTimes.has(dayKey)) dayTimes.set(dayKey, await all('SELECT start_ms,end_ms FROM time_entries WHERE user_id=? AND start_ms<? AND COALESCE(end_ms,?)>?', who, dateStart + 86400000, now, dateStart));
                        const entries = dayTimes.get(dayKey)!;
                        let slots;
                        try { slots = allocateTaskTime(row.date, minutes, entries, now); } catch (error) { fail((error as Error).message); }
                        for (const slot of slots!) {
                            entries.push(slot);
                            statements.push(stmt("INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis) VALUES(?,?,?,?,?,?,?,'task',?,?,?)", id(), row.project_id, who, taskId, slot.start_ms, slot.end_ms, project.rate_cents, 'Task minutes: automatically allocated; not exact clock times.', now, project.pay_basis));
                        }
                    }
                    statements.push(audit(u, 'task_entries', taskId, 'created', null, { ...row, id: taskId, user_id: who, duration_seconds: seconds! }));
                } catch (cause) { const error=cause as Error & {status?:number;existing_id?:string;existing?:unknown;duplicates?:unknown;duplicate?:boolean};
                    if (error.status || error.message.startsWith('Use h:mm:ss')) fail(`Row ${index + 1}: ${error.message}`, error.status ?? 400);
                    throw error;
                }
            }
            const duplicates = await all('SELECT * FROM task_entries WHERE ' + rows.map(() => '(project_id=? AND account_id=? AND video_id=?)').join(' OR '), ...rows.flatMap(row => [row.project_id, row.account_id, row.video_id]));
            if (duplicates.length) {
                const index = rows.findIndex(row => duplicates.some(existing => existing.project_id === row.project_id && existing.account_id === row.account_id && existing.video_id === row.video_id));
                fail(`Row ${index + 1}: Duplicate task IDs found. Review the matching entries below.`, 409, { duplicates: rows.flatMap((row,i) => { const existing=duplicates.find(d=>d.project_id===row.project_id && d.account_id===row.account_id && d.video_id===row.video_id);return existing?[{row:i+1,video_id:row.video_id,existing:u.role==='ADMIN'||existing.user_id===u.id?existing:null}]:[]; }) });
            }
            // One transaction prevents partial uploads, including when a concurrent edit creates a conflict.
            await DB().batch(statements);

            const longDay = [...dayTimes].some(([key, entries]) => { const date = JSON.parse(key)[1]; return entries.reduce((sum, entry) => sum + Math.max(0, Math.min(entry.end_ms ?? now, midnight(date) + 86400000) - Math.max(entry.start_ms, midnight(date))), 0) > 43200000; });
            return json({ saved: true, count: rows.length, message: `${rows.length} task${rows.length === 1 ? '' : 's'} uploaded.`, warning: longDay ? 'More than 12 hours are logged in a Manila day. Please review your entries.' : null });
        }
        if (path === 'task-status' && method === 'POST') {
            const b = z.object({ tasks: z.array(z.object({ id: uid, version: z.number().int().positive() })).min(1).max(100) }).parse(await req.json());
            if (new Set(b.tasks.map(t => t.id)).size !== b.tasks.length) fail('Select each task only once.');
            const statements: ReturnType<typeof stmt>[] = [];
            for (const selected of b.tasks) {
                const task = await one('SELECT * FROM task_entries WHERE id=?', selected.id);
                if (!task) fail('A selected task no longer exists. Refresh before approving.', 404);
                if (u.role !== 'ADMIN') {
                    if (task.user_id !== u.id || task.pay_basis !== 'TASK') fail('You can only approve your own per-task entries.', 403);
                    const project = await assignment(u, task.project_id, task.account_id);
                    if (project.deleted_at || project.pay_basis !== 'TASK' || project.employee_approval_enabled !== 1) fail('Employee approval is disabled for this project.', 403);
                }
                if (task.paid_invoice_id) fail('Paid tasks cannot be approved again.', 409);
                if (task.version !== selected.version) fail('A selected task changed. Refresh before approving.', 409);
                if (!['PENDING', 'RETURNED'].includes(task.status)) fail('Select pending or returned tasks only.', 409);
                await editableWeek(task.user_id, midnight(task.date));
                const after = { ...task, status: 'APPROVED', version: task.version + 1, updated_at: now };
                // The database version guard rejects a concurrent edit and rolls back the batch.
                statements.push(stmt("UPDATE task_entries SET status='APPROVED',version=?,updated_at=? WHERE id=?", after.version, now, task.id), audit(u, 'task_entries', task.id, 'approved', task, after));
            }
            await DB().batch(statements);

            return json({ saved: true, message: `${b.tasks.length} task${b.tasks.length === 1 ? '' : 's'} approved.` });
        }
        if (path === 'task-hours/bulk' && method === 'POST') {
            admin(u);
            const b = z.object({ tasks: z.array(z.object({ task_id: uid, signature: z.string().max(100000) }).strict()).min(1).max(100) }).strict().parse(await req.json());
            const ids = b.tasks.map(task => task.task_id);
            if (new Set(ids).size !== ids.length) fail('Select each task only once.');
            const placeholders = ids.map(() => '?').join(',');
            const [tasks, times, reviews] = await Promise.all([
                all(`SELECT * FROM task_entries WHERE id IN (${placeholders})`, ...ids),
                all(`SELECT * FROM time_entries WHERE task_id IN (${placeholders}) ORDER BY id`, ...ids),
                all(`SELECT * FROM task_hour_reviews WHERE task_id IN (${placeholders})`, ...ids),
            ]);
            const statements: ReturnType<typeof stmt>[] = [];
            let approved = 0, alreadyApproved = 0;
            for (const selected of b.tasks) {
                const task = tasks.find(task => task.id === selected.task_id);
                if (!task) fail('A selected task no longer exists. Refresh before approving hours.', 404);
                if (task.status === 'FAILED') fail('Failed tasks are archived.',409);
                const linked = times.filter(time => time.task_id === task.id);
                if (!linked.length || linked.some(time => time.end_ms === null) || linked.reduce((sum, time) => sum + time.end_ms - time.start_ms, 0) <= 0) fail(`Task ${task.video_id}: Log hours and stop linked timers before reviewing.`);
                const signature = hoursSignature(task, linked);
                if (signature !== selected.signature) fail(`Task ${task.video_id}: Working time changed. Refresh before approving hours.`, 409);
                const old = reviews.find(review => review.task_id === task.id);
                if (old?.signature === signature && old.status === 'APPROVED') { alreadyApproved++; continue; }
                statements.push(stmt("INSERT INTO task_hour_reviews(task_id,signature,status,reviewed_by,reviewed_at) VALUES(?,?,'APPROVED',?,?) ON CONFLICT(task_id) DO UPDATE SET signature=excluded.signature,status=excluded.status,reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at", task.id, signature, u.id, now), audit(u, 'task_hours', task.id, 'approve', old, { status: 'APPROVED', signature }));
                approved++;
            }
            // Validate the complete batch before committing any approvals or audit entries.
            if (statements.length) { await DB().batch(statements);  }
            return json({ saved: true, approved, already_approved: alreadyApproved });
        }
        if (path === 'task-hours' && method === 'POST') {
            admin(u);
            const b = z.object({ task_id: uid, signature: z.string().max(100000), action: z.enum(['approve', 'return']) }).parse(await req.json());
            const task = await one('SELECT * FROM task_entries WHERE id=?', b.task_id);
            if (!task) fail('Task not found.', 404);
            if (task.status === 'FAILED') fail('Failed tasks are archived.',409);
            const times = await all('SELECT * FROM time_entries WHERE task_id=? ORDER BY id', b.task_id);
            if (!times.length || times.some(t => !t.end_ms)) fail('Log hours and stop linked timers before reviewing.');
            const signature = hoursSignature(task, times);
            if (signature !== b.signature) fail('Working time changed. Refresh before reviewing.', 409);
            const status = b.action === 'approve' ? 'APPROVED' : 'RETURNED';
            const old = await one('SELECT * FROM task_hour_reviews WHERE task_id=?', b.task_id);
            await DB().batch([stmt('INSERT INTO task_hour_reviews(task_id,signature,status,reviewed_by,reviewed_at) VALUES(?,?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET signature=excluded.signature,status=excluded.status,reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at', b.task_id, signature, status, u.id, now), audit(u, 'task_hours', b.task_id, b.action, old, {status, signature})]);

            return json({saved:true});
        }
        if (['tasks/delete','tasks/bulk-delete'].includes(path) && method === 'POST') {
            const item = z.object({id:uid,version:z.number().int().min(1)}).strict();
            const body = await req.json();
            const tasks = path === 'tasks/delete' ? [item.parse(body)] : z.object({tasks:z.array(item).min(1).max(100)}).strict().parse(body).tasks;
            await deleteTasks(u,tasks);

            return json({saved:true,deleted:tasks.length,message:`Deleted ${tasks.length} task(s) and linked unpaid working time.`});
        }
        if (path === 'time/delete' && method === 'POST') {
            const b = z.object({ id: uid }).parse(await req.json());
            const transaction = await getClient().transaction('write');
            try {
                const old = (await transaction.execute(stmt('SELECT * FROM time_entries WHERE id=?',b.id))).rows[0];
                if (!old) fail('Entry not found. Refresh the list.',404);
                if (u.role !== 'ADMIN' && old.user_id !== u.id) fail('You can only delete your own logs.',403);
                if (old.end_ms === null) fail('Stop linked timers before deleting.',409);
                await transaction.batch([stmt('DELETE FROM time_entries WHERE id=?',b.id),audit(u,'time_entries',b.id,'deleted',old,null)]);
                await transaction.commit();
            } catch(error) { await transaction.rollback(); throw error; } finally { transaction.close(); }

            return json({saved:true,message:'Time entry deleted.'});
        }
        if (path === 'time' && method === 'POST') {
            const b = z.object({ id: uid.optional(), project_id: uid, task_id: uid.nullable().optional(), start_ms: z.number().int(), end_ms: z.number().int(), notes: z.string().max(2000).default('') }).parse(await req.json());
            if (b.end_ms <= b.start_ms || b.end_ms - b.start_ms > 86400000 || b.end_ms > now + 60000)
                fail('Time must be positive, no more than 24 hours, and end no later than now.');
            const p = await assignment(u, b.project_id), old = b.id ? await one('SELECT * FROM time_entries WHERE id=?', b.id) : null;
            if (b.id && !old)
                fail('Time entry not found.', 404);
            if (old && old.user_id !== u.id)
                fail('You can only edit your own working time.', 403);
            if (old?.end_ms === null)
                fail('Stop your timer before editing.');
            await editableWeek(u.id, b.start_ms, b.end_ms);
            if (old)
                await editableWeek(u.id, old.start_ms, old.end_ms);
            if (b.task_id && !await one('SELECT 1 FROM task_entries WHERE id=? AND user_id=? AND project_id=?', b.task_id, u.id, b.project_id))
                fail('Choose your own task in the same project.');
            const linked = b.task_id ? await one('SELECT pay_basis,rate_cents FROM task_entries WHERE id=?', b.task_id) : null;
            const payBasis = old && old.project_id === b.project_id && old.task_id === (b.task_id ?? null) ? old.pay_basis : linked?.pay_basis ?? p.pay_basis;
            const capturedRate = old && old.project_id === b.project_id && old.task_id === (b.task_id ?? null) ? old.rate_cents : linked?.rate_cents ?? p.rate_cents;
            const eid = b.id ?? id();
            const statements = [old ? stmt('UPDATE time_entries SET project_id=?,task_id=?,start_ms=?,end_ms=?,notes=?,rate_cents=?,pay_basis=? WHERE id=?', b.project_id, b.task_id ?? null, b.start_ms, b.end_ms, b.notes, capturedRate, payBasis, eid) : stmt("INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis) VALUES(?,?,?,?,?,?,?,'manual',?,?,?)", eid, b.project_id, u.id, b.task_id ?? null, b.start_ms, b.end_ms, capturedRate, b.notes, now, payBasis), audit(u, 'time_entries', eid, old ? 'updated' : 'created', old, b)];
            await DB().batch(statements);

            return json({ saved: true, warning: await dailyWarning(u.id, b.start_ms, b.end_ms) });
        }
        if (path === 'timer' && method === 'POST') {
            const b = z.object({ action: z.enum(['start', 'stop']), project_id: uid.optional(), task_id: uid.nullable().optional() }).parse(await req.json());
            const active = await one('SELECT * FROM time_entries WHERE user_id=? AND end_ms IS NULL', u.id);
            if (b.action === 'start') {
                if (active)
                    fail('You already have a running timer.', 409);
                const p = await assignment(u, b.project_id!);
                if (p.time_tracking_enabled !== 1) fail('Time tracking is disabled for this project. Ask an administrator to enable it in project settings.', 403);
                await editableWeek(u.id, now);
                if (b.task_id && !await one('SELECT 1 FROM task_entries WHERE id=? AND user_id=? AND project_id=?', b.task_id, u.id, p.id))
                    fail('Choose your own task in this project.');
                const linked = b.task_id ? await one('SELECT pay_basis,rate_cents FROM task_entries WHERE id=?', b.task_id) : null;
                const eid = id();
                await DB().batch([stmt("INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis) VALUES(?,?,?,?,?,NULL,?,'timer','',?,?)", eid, p.id, u.id, b.task_id ?? null, now, linked?.rate_cents ?? p.rate_cents, now, linked?.pay_basis ?? p.pay_basis), audit(u, 'time_entries', eid, 'timer_started', null, { project_id: p.id, task_id: b.task_id ?? null })]);
                return json({ saved: true });
            }
            if (!active)
                fail('No timer is running.');
            await editableWeek(u.id, active.start_ms, now);
            const statements = [stmt('UPDATE time_entries SET end_ms=? WHERE id=? AND end_ms IS NULL', now, active.id), audit(u, 'time_entries', active.id, 'timer_stopped', active, { end_ms: now })];
            await DB().batch(statements);

            return json({ saved: true, warning: await dailyWarning(u.id, active.start_ms, now) });
        }
        if (path === 'timesheets' && method === 'POST') {
            const b = z.object({ week_start: date, user_id: uid.optional(), action: z.enum(['submit', 'approve', 'return']), comment: z.string().max(2000).default('') }).parse(await req.json());
            if (weekStart(b.week_start) !== b.week_start)
                fail('Weeks must start on Monday.');
            const who = b.action === 'submit' ? u.id : b.user_id!;
            if (b.action !== 'submit')
                admin(u);
            const start = midnight(b.week_start), end = start + 7 * 86400000, old = await one('SELECT * FROM timesheets WHERE user_id=? AND week_start=?', who, b.week_start);
            if (b.action === 'submit') {
                if (old && ['SUBMITTED', 'APPROVED'].includes(old.status))
                    fail('This week has already been submitted.', 409);
                if (await one('SELECT 1 FROM time_entries WHERE user_id=? AND end_ms IS NULL AND start_ms<?', who, end))
                    fail('Stop the timer before submitting.');
                if (!await one('SELECT 1 FROM time_entries WHERE user_id=? AND start_ms<? AND end_ms>?', who, end, start))
                    fail('Log working time before submitting.');
            }
            else {
                if (!old)
                    fail('Timesheet not found.', 404);
                if (b.action === 'approve' && old.status !== 'SUBMITTED')
                    fail('Only submitted timesheets can be approved.');
                if (b.action === 'return' && !b.comment.trim())
                    fail('Add a comment explaining what needs to change.');
            }
            const status = b.action === 'submit' ? 'SUBMITTED' : b.action === 'approve' ? 'APPROVED' : 'RETURNED', eid = old?.id ?? id();
            await DB().batch([stmt('INSERT INTO timesheets(id,user_id,week_start,start_ms,end_ms,status,comment,reviewed_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,week_start) DO UPDATE SET status=excluded.status,comment=excluded.comment,reviewed_by=excluded.reviewed_by,updated_at=excluded.updated_at', eid, who, b.week_start, start, end, status, b.comment, b.action === 'submit' ? null : u.id, now), audit(u, 'timesheets', eid, b.action, old, { status, comment: b.comment })]);
            return json({ saved: true });
        }
        if (path === 'project-invites/manage' && method === 'POST') {
            admin(u);
            return json(await manageInvites(u, await req.json()));
        }
        if (path === 'project-invites/accept' && method === 'POST') {
            return json(await acceptInvite(u, await req.json()));
        }
        if (path === 'projects/direct-assignment' && method === 'GET') {
            admin(u);
            const params = new URL(req.url).searchParams;
            return json(await getDirectAssignmentWorkspace(u, params.get('project_id') ?? '', params.get('q'), params.get('role')));
        }
        if (path === 'projects/direct-assignment' && method === 'POST') {
            admin(u);
            return json(await applyDirectAssignments(u, await req.json()));
        }
        if (path === 'projects/direct-assignment/remove' && method === 'POST') {
            admin(u);
            return json(await removeDirectAssignment(u, await req.json()));
        }
        if (path === 'projects/direct-assignment/role' && method === 'POST') {
            admin(u);
            return json(await updateDirectAssignmentRole(u, await req.json()));
        }
        if (path === 'projects/pricing' && method === 'POST') {
            admin(u);
            return json(await pricingAction(u, await req.json()));
        }
        if (path === 'projects' && method === 'POST') {
            admin(u);
            const managed = workforceEnabled();
            const input = await req.json();
            // Older editors resend a snapshot of the roster. Accept existing IDs, never apply
            // the snapshot as a replacement, and reject attempts to grant access through it.
            if (managed && input?.employee_ids !== undefined) {
                const roster = z.object({id:uid.optional(),employee_ids:z.array(uid)}).parse(input);
                if (roster.employee_ids.length && (!roster.id || await one(
                    `SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS (
                       SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=requested.value
                     ) LIMIT 1`, JSON.stringify(roster.employee_ids), roster.id
                ))) fail('Manage project team access through Assign Employees (direct Workzone projects) or Project assignments (offers & Leads-linked projects). Refresh this form if the team has changed.', 403);
            }
            const b = z.object({ ...projectLinkFields, ...claimProjectFields, id: uid.optional(), employee_approval_enabled: z.number().int().min(0).max(1).optional(), time_tracking_enabled: z.number().int().min(0).max(1).optional(), name, description: z.string().max(3000).default(''), status: z.enum(['active', 'archived']), pay_basis: z.enum(['TASK','VIDEO_HOUR','WORKING_HOUR']).default('WORKING_HOUR'), spreadsheet_id: z.string().regex(/^[a-zA-Z0-9_-]*$/).max(200).default(''), hourly_target: z.number().int().min(0).max(10000).nullable(), task_target: z.number().int().positive().max(1000000000).nullable().optional(), rate_cents: z.number().int().min(0).max(10000000), client_rate_cents:z.number().int().min(0).max(10000000).nullable().optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#647c45'), employee_ids: z.array(uid).optional() }).parse(input);
            const eid = b.id ?? id(), old = await one('SELECT p.*,COALESCE(ea.enabled,0) AS employee_approval_enabled,COALESCE(s.enabled,0) AS time_tracking_enabled,COALESCE(l.work_enabled,0) AS work_enabled,COALESCE(l.work_url,\'\') AS work_url,COALESCE(l.assistant_enabled,0) AS assistant_enabled,COALESCE(l.assistant_url,\'\') AS assistant_url FROM projects p LEFT JOIN project_employee_approval ea ON ea.project_id=p.id LEFT JOIN project_time_tracking s ON s.project_id=p.id LEFT JOIN project_links l ON l.project_id=p.id WHERE p.id=?', eid);
            if (b.id && await one("SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=?", b.id)) fail('Restore this deleted record before editing it.',409);
            if (b.id && !old)
                fail('Project not found.', 404);
            const priorClaim = await one('SELECT * FROM project_task_claiming WHERE project_id=?',eid);
            const claiming={enabled:b.claiming_enabled??priorClaim?.enabled??0,deadline_hours:b.claim_deadline_hours??priorClaim?.deadline_hours??24,max_active:b.claim_max_active??priorClaim?.max_active??1};
            const links=resolveProjectLinks(b,old);
            const employeeApproval = b.employee_approval_enabled ?? old?.employee_approval_enabled ?? 0;
            const timeTracking = b.time_tracking_enabled ?? old?.time_tracking_enabled ?? 0;
            // Only the legacy, non-workforce mode may change assignments here, and only when explicitly supplied.
            const rosterWrites = !managed && b.employee_ids !== undefined ? [
                stmt('DELETE FROM project_assignments WHERE project_id=? AND user_id NOT IN (SELECT value FROM json_each(?))', eid, JSON.stringify(b.employee_ids)),
                ...b.employee_ids.map(w => stmt('INSERT OR IGNORE INTO project_assignments(project_id,user_id) VALUES(?,?)', eid, w)),
            ] : [];
            const ss = [stmt('INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,status=excluded.status,hourly_target=excluded.hourly_target,rate_cents=excluded.rate_cents,color=excluded.color,pay_basis=excluded.pay_basis,spreadsheet_id=excluded.spreadsheet_id', eid, b.name, b.description, b.status, b.hourly_target, b.rate_cents, b.color, b.pay_basis, b.spreadsheet_id), ...rosterWrites, stmt('INSERT INTO project_time_tracking(project_id,enabled) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET enabled=excluded.enabled', eid, timeTracking), audit(u, 'projects', eid, old ? 'updated' : 'created', old, { ...b, employee_ids: managed ? undefined : b.employee_ids, employee_approval_enabled: employeeApproval, time_tracking_enabled: timeTracking })];
            ss.push(stmt('INSERT INTO project_employee_approval(project_id,enabled) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET enabled=excluded.enabled', eid, employeeApproval));
            ss.push(stmt('INSERT INTO project_task_claiming(project_id,enabled,deadline_hours,max_active) VALUES(?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET enabled=excluded.enabled,deadline_hours=excluded.deadline_hours,max_active=excluded.max_active',eid,claiming.enabled,claiming.deadline_hours,claiming.max_active));
            ss.push(audit(u,'project_task_claiming',eid,'updated',priorClaim,claiming));
            ss.push(stmt('INSERT INTO project_links(project_id,work_enabled,work_url,assistant_enabled,assistant_url) VALUES(?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET work_enabled=excluded.work_enabled,work_url=excluded.work_url,assistant_enabled=excluded.assistant_enabled,assistant_url=excluded.assistant_url',eid,links.work_enabled,links.work_url,links.assistant_enabled,links.assistant_url));
            if (b.client_rate_cents !== undefined) ss.push(stmt('INSERT INTO project_client_rates(project_id,rate_cents) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET rate_cents=excluded.rate_cents',eid,b.client_rate_cents));
            if (b.pay_basis === 'TASK' && b.task_target !== undefined) {
                ss.push(b.task_target === null
                    ? stmt('DELETE FROM project_task_targets WHERE project_id=?',eid)
                    : stmt('INSERT INTO project_task_targets(project_id,target) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET target=excluded.target',eid,b.task_target));
            }
            if (input.pricing !== undefined && !old)
                fail('Choose an existing project to reprice work.');
            if (old) {
                const rate = b.client_rate_cents;
                const result = await accountTransaction(true, async tx => {
                    const pricing = await savePricing(tx,u,eid,b.pay_basis,rate,b.rate_cents,input.pricing);
                    await tx.batch(ss);
                    return pricing;
                });
                return json({saved:true,id:eid,...result});
            }
            await DB().batch(ss);

            return json({ saved: true, id: eid });
        }
        if (path === 'accounts' && method === 'POST') {
            admin(u);
            const {external_credentials: credentials,...b} = z.object({ id: uid.optional(), project_id: uid, name, active: z.number().int().min(0).max(1), sheet_tab: z.string().max(100).default(''), employee_ids: z.array(uid), external_credentials:newAccountCredentialsSchema.optional() }).parse(await req.json());
            const eid = b.id ?? id(), old = await one('SELECT * FROM accounts WHERE id=?', eid);
            if (b.id && await one('SELECT 1 FROM deleted_work_accounts WHERE account_id=?', b.id)) fail('Restore the deleted work account before editing it.',409);
            if (old && old.project_id !== b.project_id)
                fail('An account cannot move between projects.');
            if (b.id && !old)
                fail('Account not found.', 404);
            for (const who of b.employee_ids)
                if (!await one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', b.project_id, who))
                    fail('Assign employees to the project before assigning its accounts.');
            if (credentials) {
                if (process.env.VERCEL_ENV==='preview') fail('Unavailable in isolated previews.',403);
                if (old || b.id) fail('Use the existing account credential editor to change saved credentials.',409);
                if (b.active!==1 || !await one("SELECT 1 FROM projects WHERE id=? AND status='active' AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=?)", b.project_id,b.project_id)) fail('Credentials require an active project and work account.',400);
            }
            // The existing credential key is checked before any write. Account metadata and the
            // encrypted credential are committed atomically or neither is persisted.
            const credentialStatement=credentials?newAccountCredentialStatement(eid,credentials):null;
            await accountTransaction(true,async tx=>{
                const current=(await tx.execute(stmt('SELECT user_id FROM account_assignments WHERE account_id=?',eid))).rows;
                const protectedOwner=(await tx.execute(stmt('SELECT 1 FROM dedicated_accounts WHERE id=?',eid))).rows.length;
                const removed=current.filter(m=>!b.employee_ids.includes(String(m.user_id)));
                const added=b.employee_ids.filter(w=>!current.some(m=>m.user_id===w));
                if(protectedOwner && (removed.length || added.length))
                    fail('Use Project management → Work Account to change ownership. Refresh if the assignment changed.',409);
                await tx.execute(stmt('INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,active=excluded.active,sheet_tab=excluded.sheet_tab', eid, b.project_id, b.name, b.active, b.sheet_tab));
                if(credentialStatement) await tx.execute(credentialStatement);
                for(const m of removed) await tx.execute(stmt('DELETE FROM account_assignments WHERE account_id=? AND user_id=?',eid,m.user_id));
                for(const w of added) await tx.execute(stmt('INSERT INTO account_assignments(account_id,user_id) VALUES(?,?)',eid,w));
                await tx.execute(audit(u,'accounts',eid,old?'updated':'created',old,b));
            });

            return json({ saved: true, id:eid });
        }
        if (path === 'users' && method === 'POST') {
            admin(u);
            const b = z.object({ id: uid.optional(), name, email, role: z.enum(['ADMIN', 'EMPLOYEE']), active: z.number().int().min(0).max(1), password: z.string().optional() }).parse(await req.json());
            const eid = b.id ?? id(), old = await one('SELECT id,name,email,role,active FROM users WHERE id=?', eid);
            if (b.id && await one("SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=?", b.id)) fail('Restore this deleted record before editing it.',409);
            if (b.id && !old)
                fail('Employee not found.', 404);
            if ((reserved(old?.email) || reserved(b.email)) && (eid!==u.id || !reserved(b.email))) fail('Reserved super administrator identity.',403);
            if ((old?.role==='ADMIN'||b.role==='ADMIN')&&eid!==u.id&&!(await superAdmin(u)))fail('Super administrator access required.',403);
            if (eid === u.id && (b.role !== 'ADMIN' || !b.active))
                fail('You cannot remove your own administrator access.');
            if (b.password)
                password.parse(b.password);
            if (!old && !b.password)
                fail('Provide an initial password for email sign-in.');
            const hash = b.password ? await hashPassword(b.password) : null;
            const ss = [stmt('INSERT INTO users(id,name,email,role,active,password_hash,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,email=excluded.email,role=excluded.role,active=excluded.active,password_hash=COALESCE(excluded.password_hash,users.password_hash),google_sub=CASE WHEN excluded.email!=users.email THEN NULL ELSE users.google_sub END', eid, b.name, b.email, b.role, b.active, hash, now), audit(u, 'users', eid, old ? 'updated' : 'created', old, { name: b.name, email: b.email, role: b.role, active: b.active })];
            if (hash && b.role === 'EMPLOYEE' && (await employeeOnboarding({ id: eid, role: b.role })).requires_contract_signature)
                ss.push(stmt('INSERT INTO user_onboarding(user_id,require_password_change) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET require_password_change=1', eid));
            if (old)
                ss.push(stmt('DELETE FROM sessions WHERE user_id=?', eid));
            await DB().batch(ss);

            return json({ saved: true });
        }
        if (path === 'audit' && method === 'GET') {
            const task = new URL(req.url).searchParams.get('task');
            if (u.role !== 'ADMIN' && (!task || !await one('SELECT 1 FROM task_entries WHERE id=? AND user_id=?', task, u.id)))
                fail('Access denied.', 403);
            return json(await all('SELECT a.*,u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id' + (task ? ' WHERE a.entity_id=?' : '') + ' ORDER BY a.created_at DESC LIMIT 200', ...(task ? [task] : [])));
        }
        if (path === 'export' && method === 'GET') {
            const q = new URL(req.url).searchParams;
            const { report, format } = await buildExportReport(u, q);
            if (format === 'xlsx') {
                const bytes = renderExportXlsx(report);
                return new Response(Buffer.from(bytes), {
                    headers: {
                        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        'Content-Disposition': `attachment; filename="${report.filenameBase}.xlsx"`,
                        'Cache-Control': 'no-store',
                        'X-Content-Type-Options': 'nosniff',
                    },
                });
            }
            if (format === 'pdf') {
                const pdf = await renderExportPdf(report);
                return new Response(new Uint8Array(pdf), {
                    headers: {
                        'Content-Type': 'application/pdf',
                        'Content-Disposition': `attachment; filename="${report.filenameBase}.pdf"`,
                        'Cache-Control': 'no-store',
                        'X-Content-Type-Options': 'nosniff',
                    },
                });
            }
            const csvText = renderExportCsv(report);
            return new Response(csvText, {
                headers: {
                    'Content-Type': 'text/csv;charset=utf-8',
                    'Content-Disposition': `attachment; filename="${report.filenameBase}.csv"`,
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff',
                },
            });
        }
        fail('Route not found.', 404);
    }
    catch (cause) { const error=cause as Error & {status?:number;existing_id?:string;existing?:unknown;duplicates?:unknown;duplicate?:boolean};
        if (new URL(req.url).pathname.startsWith('/api/accounts') && error instanceof z.ZodError)
            return json({error:'Invalid account request. Check required fields and use HTTP or HTTPS links without credentials.'},400);
        if (error instanceof z.ZodError)
            return json({ error: error.issues.map(i => i.message).join(' ') }, 400);
        const message = String(error.message ?? '');
        if (message.startsWith('Use h:mm:ss') || message === 'Invalid date')
            return json({ error: message }, 400);
        if (message.includes('dedicated_taken') || message.includes('dedicated_unavailable'))
            return json({error:'This account or employee is unavailable. Check project membership, ownership and rotation.'},409);
        if (message.includes('SQLITE_BUSY') || message.includes('SQLITE_LOCKED'))
            return json({ error: 'Another payment or edit is in progress. Refresh and try again.' }, 409);
        if (message.includes('paid_work_locked') || message.includes('invoice_immutable'))
            return json({ error: 'This work has been paid and is locked. Payment records cannot be edited.' }, 409);
        if (message.includes('time_tracking_disabled'))
            return json({ error: 'Time tracking is disabled for this project. Ask an administrator to enable it in project settings.' }, 403);
        if(message.includes('workforce_denied'))return json({error:'Current signed assignment required.'},403);
        if(message.includes('guideline_required'))return json({error:'Open Home and acknowledge required guidelines before adding new work.'},409);
        if (message.includes('running_timer'))
            return json({ error: 'Stop your timer before submitting this week.' }, 409);
        if (message.includes('failed_task'))
            return json({ error: 'Failed tasks are archived.' }, 409);
        if (message.includes('overlapping_time'))
            return json({ error: 'This time overlaps another entry or running timer.' }, 409);
        if (message.includes('week_locked'))
            return json({ error: 'This timesheet is submitted or approved. Return it before editing.' }, 409);
        if (message.includes('stale_task'))
            return json({ error: 'This task changed. Refresh and try again.' }, 409);
        if (message.includes('pool_task_conflict') || message.includes('pool_reserved')) return json({error:'This task ID is reserved by the task pool or already has a task entry.'},409);
        if (message.includes('claim_identity_locked')) return json({error:'A pooled task must keep its original project, account, task ID and owner.'},409);
        if (message.includes('claim_release_required')) return json({error:'Use the claim Release action for pooled tasks. Completed claims remain in history.'},409);
        if (message.includes('UNIQUE constraint failed'))
            return json({ error: 'This record already exists. Refresh to view the existing entry.', duplicate: message.includes('task_entries') }, 409);
        if (new URL(req.url).pathname.startsWith('/api/accounts') && ![400,401,403,404,409,503].includes(error.status??500))
            return json({error:'Unable to process this account request.'},500);
        if (error.status)
            return json({ error: message, existing_id: error.existing_id, existing: error.existing, duplicates: error.duplicates, duplicate: error.duplicate }, error.status);
        console.error('Workhub request failed:', message.slice(0, 300));
        return json({ error: 'The request could not be completed. Please try again.' }, 500);
    }
}
