import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import { hashPassword } from '../lib/passwords.mjs';
import { day, midnight } from '../lib/core.mjs';

const dir = mkdtempSync(join(tmpdir(), 'workhub-exports-'));
process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db');
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_PASSWORD_HASH;
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;

const { getClient } = await import('../lib/database');
const { handle } = await import('../lib/api');
const client = getClient();
const origin = 'http://workhub.test';
const today = day();
const oldDate = '2025-01-15';

async function api(path: string, cookie = '', body?: unknown) {
    return handle(
        new Request(`${origin}/api/${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
                Origin: origin,
                Cookie: cookie,
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
    );
}

test('Google Sheets removal and templated XLSX/PDF/CSV exports across all datasets', async () => {
    try {
        for (const f of readdirSync('drizzle').filter(f => f.endsWith('.sql')).sort()) {
            const raw = readFileSync(join('drizzle', f), 'utf8');
            const stmts = raw.split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean);
            const disableFk = raw.startsWith('-- migrate-disable-fk');
            if (disableFk) {
                await client.migrate(stmts);
            } else {
                for (const sql of stmts) await client.execute(sql);
            }
        }

        const pw = randomBytes(16).toString('hex');
        const pwHash = await hashPassword(pw, randomBytes(32).toString('hex'), 600000);
        const now = Date.now();
        const todayStart = midnight(today) + 9 * 3600000;

        for (const [id, name, email, role] of [
            ['admin-1', 'Admin One', 'admin@example.com', 'ADMIN'],
            ['alice', 'Alice Santos', 'alice@example.com', 'EMPLOYEE'],
            ['bob', 'Bob Cruz', 'bob@example.com', 'EMPLOYEE'],
        ]) {
            await client.execute({
                sql: 'INSERT INTO users(id,name,email,password_hash,role,active,created_at) VALUES(?,?,?,?,?,1,?)',
                args: [id, name, email, pwHash, role, now],
            });
        }

        // Direct Workzone project + Leads-linked project
        await client.execute({
            sql: "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-direct','Direct Alpha','Direct internal project','active',40,20000,'#174a99','WORKING_HOUR','')",
            args: [],
        });
        await client.execute({
            sql: "INSERT INTO projects(id,name,description,status,hourly_target,rate_cents,color,pay_basis,spreadsheet_id) VALUES('proj-linked','Leads Beta','Linked project','active',20,5000,'#2563eb','TASK','')",
            args: [],
        });
        await client.execute({
            sql: "INSERT INTO wz_links(handoff,opportunity,project_id,creator,digest,terms,created) VALUES('hf-1','opp-1','proj-linked','admin-1','d1','terms',?)",
            args: [now],
        });
        await client.execute({ sql: "INSERT INTO project_client_rates(project_id,rate_cents) VALUES('proj-direct',35000),('proj-linked',10000)", args: [] });
        await client.execute({ sql: "INSERT INTO accounts(id,project_id,name,active,sheet_tab) VALUES('acc-d','proj-direct','Alpha Main',1,''),('acc-l','proj-linked','Beta Main',1,'')", args: [] });
        for (const [pid, uid] of [['proj-direct', 'alice'], ['proj-direct', 'bob'], ['proj-linked', 'alice']]) {
            await client.execute({ sql: 'INSERT INTO project_assignments(project_id,user_id) VALUES(?,?)', args: [pid, uid] });
        }
        for (const [aid, uid] of [['acc-d', 'alice'], ['acc-d', 'bob'], ['acc-l', 'alice']]) {
            await client.execute({ sql: 'INSERT INTO account_assignments(account_id,user_id) VALUES(?,?)', args: [aid, uid] });
        }

        // Seed tasks including leading zeroes and formula injection strings
        await client.execute({
            sql: `INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,version,created_at,updated_at,pay_basis,rate_cents)
                  VALUES('t-alice-today',?,'proj-direct','acc-d','alice','0001234',0,'APPROVED','=SUM(A1:A5)',1,?,?,'WORKING_HOUR',20000)`,
            args: [today, now, now],
        });
        await client.execute({
            sql: `INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,version,created_at,updated_at,pay_basis,rate_cents)
                  VALUES('t-alice-old',?,'proj-linked','acc-l','alice','0009999',0,'APPROVED','+1+1 old task',1,?,?,'TASK',5000)`,
            args: [oldDate, now, now],
        });
        await client.execute({
            sql: `INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,version,created_at,updated_at,pay_basis,rate_cents)
                  VALUES('t-bob-today',?,'proj-direct','acc-d','bob','0005678',0,'PENDING','Bob secret note',1,?,?,'WORKING_HOUR',20000)`,
            args: [today, now, now],
        });
        await client.execute({
            sql: `INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,notes,version,created_at,updated_at,pay_basis,rate_cents)
                  VALUES('t-legacy-fk',?,'proj-direct','acc-d','alice','0007777',0,'PENDING','legacy sync row',1,?,?,'WORKING_HOUR',20000)`,
            args: [today, now, now],
        });
        // Legacy sync_jobs row to prove deleting a task does not hit an FK error.
        await client.execute({
            sql: "INSERT INTO sync_jobs(task_id,status,attempts,updated_at) VALUES('t-legacy-fk','synced',1,?)",
            args: [now],
        });

        await client.execute({
            sql: `INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis)
                  VALUES('time-alice','proj-direct','alice','t-alice-today',?,?,20000,'manual','Morning block',?,'WORKING_HOUR')`,
            args: [todayStart, todayStart + 2 * 3600000, now],
        });
        await client.execute({
            sql: `INSERT INTO time_entries(id,project_id,user_id,task_id,start_ms,end_ms,rate_cents,source,notes,created_at,pay_basis)
                  VALUES('time-bob','proj-direct','bob','t-bob-today',?,?,20000,'manual','Bob block',?,'WORKING_HOUR')`,
            args: [todayStart, todayStart + 3600000, now],
        });
        await client.execute({
            sql: "INSERT OR REPLACE INTO work_client_rates(kind,work_id,rate_cents) VALUES('time','time-alice',35000),('task','t-alice-old',10000)",
            args: [],
        });

        // Payment invoice for Alice's old task
        await client.execute({ sql: "INSERT INTO payment_batches(id,created_by,created_at) VALUES('batch-1','admin-1',?)", args: [now] });
        await client.execute({
            sql: "INSERT INTO payment_invoices(id,number,batch_id,user_id,employee_name,employee_email,paid_at,total_cents,reference,notes,created_by) VALUES('inv-1','INV-2026-0001','batch-1','alice','Alice Santos','alice@example.com',?,5000,'REF-123','Paid', 'admin-1')",
            args: [now],
        });
        await client.execute({
            sql: "INSERT INTO payment_invoice_items(id,invoice_id,user_id,task_id,time_entry_id,work_date,project_id,project_name,account_id,account_name,task_label,task_status,pay_basis,units,rate_cents,amount_cents) VALUES('item-1','inv-1','alice','t-alice-old',NULL,?,'proj-linked','Leads Beta','acc-l','Beta Main','0009999','APPROVED','TASK',1,5000,5000)",
            args: [oldDate],
        });
        await client.execute({ sql: "INSERT INTO payment_tasks(task_id,invoice_id) VALUES('t-alice-old','inv-1')", args: [] });

        // Workzone operations rows
        await client.execute({
            sql: "INSERT INTO task_pool(id,project_id,account_id,video_id,duration_seconds,notes,status,created_by,created_at) VALUES('pool-1','proj-direct','acc-d','POOL-001',120,'Ready','AVAILABLE','admin-1',?)",
            args: [now],
        });
        await client.execute({
            sql: "INSERT INTO wz_direct_assignment_history(id,batch_id,project_id,user_id,admin_id,project_role,outcome,reason,created_at) VALUES('dah-1','b1','proj-direct','alice','admin-1','Contributor','assigned','Eligible employee',?)",
            args: [now],
        });
        await client.execute({
            sql: "INSERT INTO contract_templates(id,title,pdf_base64,sha256,created_by,created_at) VALUES('tpl-1','NDA Agreement','JVBERi0xLjQK','sha-nda-1','admin-1',?)",
            args: [now],
        });
        await client.execute({
            sql: "INSERT INTO contract_assignments(id,template_id,user_id,assigned_at) VALUES('ca-1','tpl-1','alice',?)",
            args: [now],
        });
        await client.execute({
            sql: "INSERT INTO contract_signatures(assignment_id,signer_name,signer_email,address,method,consent,signed_at,document_sha256,pdf_base64) VALUES('ca-1','Alice Santos','alice@example.com','Manila','typed','I agree',?,'sha-nda-signed','JVBERi0xLjQK')",
            args: [now],
        });
        await client.execute({
            sql: "INSERT INTO wz_recruitment_onboardings(id,applicant_id,workzone_user_id,identity_resolution,status,status_reason,target_project_id,target_project_name,target_project_role,applicant_email,applicant_name,invited_by,created_at,updated_at) VALUES('onb-1','app-1','alice','existing_verified_link','active_assigned','Completed','proj-direct','Direct Alpha','Contributor','alice@example.com','Alice Santos','admin-1',?,?)",
            args: [now, now],
        });
        await client.execute({
            sql: "INSERT INTO audit_log(id,actor_id,entity,entity_id,action,before_json,after_json,created_at) VALUES('aud-1','admin-1','task_entries','t-alice-today','approved',NULL,'{}',?)",
            args: [now],
        });

        const login = async (email: string) => {
            const res = await api('auth/login', '', { email, password: pw });
            assert.equal(res.status, 200, await res.clone().text());
            return res.headers.get('set-cookie')!.split(';')[0];
        };
        const adminCookie = await login('admin@example.com');
        const aliceCookie = await login('alice@example.com');

        // 1. Removed Google Sheets sync & settings endpoints return 404
        assert.equal((await api('sync', adminCookie, {})).status, 404);
        assert.equal((await api('settings', adminCookie, { spreadsheet_id: 'abc' })).status, 404);

        // 2. All 7 datasets export valid templated XLSX with styling, branding, text-safe IDs & formula safety
        const allKinds = ['tasks', 'timesheets', 'payroll', 'profit', 'roster', 'workzone', 'all'];
        for (const kind of allKinds) {
            const res = await api(`export?kind=${kind}&format=xlsx&all_time=1`, adminCookie);
            assert.equal(res.status, 200, `XLSX ${kind} failed: ${res.status}`);
            assert.equal(res.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            const bytes = new Uint8Array(await res.arrayBuffer());
            const files = unzipSync(bytes);
            assert.ok(files['xl/styles.xml'], `Missing xl/styles.xml in ${kind}`);
            assert.ok(files['docProps/core.xml'], `Missing docProps/core.xml in ${kind}`);
            assert.ok(files['xl/workbook.xml'], `Missing xl/workbook.xml in ${kind}`);

            const allSheetXml = Object.entries(files)
                .filter(([path]) => path.startsWith('xl/worksheets/sheet'))
                .map(([, buf]) => strFromU8(buf))
                .join('\n');
            assert.ok(allSheetXml.includes('ACES INTELLIGENCE WORKHUB'), `Missing branding in ${kind}`);
            assert.ok(!allSheetXml.includes('<f>'), `Unexpected formula tag in ${kind}`);

            if (kind === 'tasks' || kind === 'all') {
                assert.ok(allSheetXml.includes('0001234</t>'), `Leading zero task ID lost in ${kind}`);
                assert.ok(allSheetXml.includes('=SUM(A1:A5)</t>'), `Formula-like note not stored as inlineStr in ${kind}`);
            }
            if (kind === 'all') {
                assert.ok(strFromU8(files['xl/workbook.xml']).includes('Executive Summary'));
                assert.ok(Object.keys(files).filter(k => k.startsWith('xl/worksheets/sheet')).length >= 12);
            }
        }

        // 3. All 7 datasets export valid PDF
        for (const kind of allKinds) {
            const res = await api(`export?kind=${kind}&format=pdf&all_time=1`, adminCookie);
            assert.equal(res.status, 200, `PDF ${kind} failed: ${res.status}`);
            assert.equal(res.headers.get('content-type'), 'application/pdf');
            const buf = Buffer.from(await res.arrayBuffer());
            assert.ok(buf.length > 1500, `PDF ${kind} unexpectedly small: ${buf.length}`);
            assert.equal(buf.subarray(0, 5).toString('latin1'), '%PDF-');
            assert.ok(buf.subarray(buf.length - 64).toString('latin1').includes('%%EOF'));
        }

        // 4. CSV works for single datasets with formula-injection escaping; rejected for kind=all
        const csvTasks = await api('export?kind=tasks&format=csv&all_time=1', adminCookie);
        assert.equal(csvTasks.status, 200);
        const csvBytes = new Uint8Array(await csvTasks.arrayBuffer());
        assert.deepEqual([...csvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
        const csvText = new TextDecoder().decode(csvBytes);
        assert.ok(csvText.includes("'=SUM(A1:A5)"));
        assert.ok(csvText.includes('0001234'));
        assert.equal((await api('export?kind=all&format=csv', adminCookie)).status, 400);
        assert.equal((await api('export?kind=bogus&format=xlsx', adminCookie)).status, 400);
        assert.equal((await api('export?kind=tasks&format=docx', adminCookie)).status, 400);

        // 5. RBAC & Employee isolation
        for (const adminKind of ['profit', 'roster', 'workzone', 'all']) {
            assert.equal((await api(`export?kind=${adminKind}&format=xlsx`, aliceCookie)).status, 403);
            assert.equal((await api(`export?kind=${adminKind}&format=pdf`, aliceCookie)).status, 403);
        }
        const empBobCsv = await api('export?kind=tasks&format=csv&employee=bob', aliceCookie);
        assert.equal(empBobCsv.status, 200);
        const empBobCsvText = await empBobCsv.text();
        assert.ok(!empBobCsvText.includes('Bob Cruz'), 'Employee CSV leaked Bob name');
        assert.ok(!empBobCsvText.includes('0005678'), 'Employee CSV leaked Bob task');
        for (const empKind of ['tasks', 'timesheets', 'payroll']) {
            const xRes = await api(`export?kind=${empKind}&format=xlsx&employee=bob&all_time=1`, aliceCookie);
            assert.equal(xRes.status, 200);
            const xFiles = unzipSync(new Uint8Array(await xRes.arrayBuffer()));
            const xXml = Object.entries(xFiles).filter(([k]) => k.startsWith('xl/worksheets/')).map(([, v]) => strFromU8(v)).join('\n');
            assert.ok(!xXml.includes('Bob Cruz'), `Employee ${empKind} leaked Bob's name`);
            assert.ok(!xXml.includes('0005678'), `Employee ${empKind} leaked Bob's task`);
            const pRes = await api(`export?kind=${empKind}&format=pdf&all_time=1`, aliceCookie);
            assert.equal(pRes.status, 200);
        }

        // 6. Date filtering vs all_time=1
        const filteredCsv = await (await api(`export?kind=tasks&format=csv&from=${today}&to=${today}`, adminCookie)).text();
        assert.ok(filteredCsv.includes('0001234'));
        assert.ok(!filteredCsv.includes('0009999'));
        const allTimeCsv = await (await api(`export?kind=tasks&format=csv&from=${today}&to=${today}&all_time=1`, adminCookie)).text();
        assert.ok(allTimeCsv.includes('0001234'));
        assert.ok(allTimeCsv.includes('0009999'));

        // 7. Deleting a task that has a legacy sync_jobs row succeeds cleanly without FK error
        const delRes = await api('tasks/delete', aliceCookie, { id: 't-legacy-fk', version: 1 });
        assert.equal(delRes.status, 200, await delRes.clone().text());
        assert.equal((await client.execute("SELECT 1 FROM task_entries WHERE id='t-legacy-fk'")).rows.length, 0);
        assert.equal((await client.execute("SELECT 1 FROM sync_jobs WHERE task_id='t-legacy-fk'")).rows.length, 0);
    } finally {
        client.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
