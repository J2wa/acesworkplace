import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { addDays, day } from '../lib/core.mjs';
const dir = mkdtempSync(join(tmpdir(), 'workzone-'));
const secret = () => randomBytes(30).toString('hex');
const base = 'http://localhost',
  password = secret(),
  owner = 'owner@example.test';
Object.assign(process.env, {
  TURSO_DATABASE_URL: 'file:' + join(dir, 'local.db'),
  BOOTSTRAP_TOKEN: secret(),
  ADMIN_EMAIL: '',
  ADMIN_PASSWORD_HASH: '',
  WORKZONE_OWNER_EMAIL: owner,
});
delete process.env.VERCEL;
const { handle } = await import('../lib/api.ts');
const { getClient } = await import('../lib/database.ts');
const db = getClient();
let checks = 0;
async function request(cookie, endpoint, body, status = 200) {
  const r = await handle(
    new Request(base + '/api/' + endpoint, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
  const result = await r.json();
  assert.equal(r.status, status, endpoint + ' ' + JSON.stringify(result).slice(0, 150));
  checks++;
  return r.headers.has('set-cookie') ? r.headers.get('set-cookie').split(';')[0] : result;
}
const get = (who, p = '', view = 'Home', status = 200) =>
  request(who, 'zone?project=' + p + '&view=' + view, null, status);
const post = (who, p, action, body, status) =>
  request(who, 'zone?project=' + p + '&action=' + action, body, status);
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'pipe' });
try {
  run('scripts/migrate.mjs');
  run('scripts/migrate.mjs');
  await request('', 'auth/setup', {
    name: 'Owner',
    email: owner,
    password,
    bootstrap_token: process.env.BOOTSTRAP_TOKEN,
  });
  process.env.VERIFIED_OWNER_ID = (await db.execute('SELECT id FROM users')).rows[0].id;
  run('scripts/workzone.mjs', '--bind-owner');
  run('scripts/workzone.mjs', '--bind-owner');
  const login = (email) => request('', 'auth/login', { email, password });
  const admin = await login(owner);
  assert((await get(admin)).owner);
  async function add(email, role = 'EMPLOYEE') {
    await request(admin, 'users', { name: email, email, password, role, active: 1 });
    return [
      (await db.execute({ sql: 'SELECT id FROM users WHERE email=?', args: [email] })).rows[0].id,
      await login(email),
    ];
  }
  const [, other] = await add('admin@example.test', 'ADMIN');
  await request(
    other,
    'users',
    {
      id: process.env.VERIFIED_OWNER_ID,
      name: 'Owner',
      email: owner,
      password,
      role: 'ADMIN',
      active: 1,
    },
    403,
  );
  const [mid, manager] = await add('manager@example.test'),
    [eid, employee] = await add('contributor@example.test');
  const create = async (name, employee_ids) =>
    (
      await request(admin, 'projects', {
        name,
        employee_ids,
        status: 'active',
        pay_basis: 'TASK',
        hourly_target: null,
        rate_cents: 800,
        client_rate_cents: 2500,
        task_target: 10,
      })
    ).id;
  const a = await create('Audio', [mid, eid]),
    b = await create('Translation', [mid]),
    hidden = await create('Private', []);
  const assign = (p, role, approve = false) =>
    post(admin, p, 'team', {
      ids: [mid],
      role,
      lead: '',
      target: 5,
      training: 'Ready',
      remove: false,
      approve,
    });
  await assign(a, 'Manager', true);
  await assign(b, 'QA');
  assert((await get(manager, a, 'settings')).manage);
  assert(!(await get(manager, b, 'team')).manage);
  await get(employee, b, 'tasks', 403);
  await get(manager, hidden, 'reports', 403);
  await get(manager, '', 'Executive', 403);
  await post(manager, b, 'settings', { version: 0, data: {} }, 403);
  await post(manager, '', 'validate', {}, 403);
  await request(manager, 'payroll/preview', { filters: {} }, 403);
  await post(manager, a, 'settings', {
    version: 0,
    data: { objectives: 'Check audio', fields: 'Language, Tone', client: 'restricted', threshold: 90 },
  });
  assert.equal((await get(employee, a)).config.client, undefined);
  assert.equal((await get(employee, a)).config.objectives, 'Check audio');
  await post(manager, a, 'settings', { version: 0, data: {} }, 409);
  await post(manager, a, 'settings', {
    version: 1,
    data: { objectives: 'Check audio', fields: 'Language, Tone', client: 'restricted', threshold: 90, work: 'https://work.example.test/tasks', assistant: '' },
  });
  await post(manager, a, 'settings', {
    version: 2,
    data: { ...(await get(manager, a)).config, work: 'http://10.0.0.8:8090/tasks', assistant: '' },
  });
  assert.equal((await get(employee, a)).config.work, 'http://10.0.0.8:8090/tasks');
  const savedLinks = (await db.execute({ sql: 'SELECT work_enabled, work_url, assistant_enabled, assistant_url FROM project_links WHERE project_id=?', args: [a] })).rows[0];
  assert.equal(savedLinks.work_enabled, 1);
  assert.equal(savedLinks.work_url, 'http://10.0.0.8:8090/tasks');
  assert.equal(savedLinks.assistant_enabled, 0);
  await post(manager, a, 'settings', { version: 3, data: { work: 'javascript:alert(1)', assistant: '' } }, 400);
  await post(manager, a, 'settings', { version: 3, data: { work: 'http://user:pass@work.example.test', assistant: '' } }, 400);
  const notice = {
    kind: 'Announcement',
    title: 'New guideline',
    body: 'Check names',
    link: '',
    priority: 'High',
    pinned: true,
    required: true,
    publish: Date.now(),
    expires: null,
    event: null,
    note: '',
  };
  await post(manager, a, 'publish', notice);
  await post(manager, a, 'publish', { ...notice, title: 'Later', publish: Date.now() + 600000 });
  const feed = await get(employee, a, 'announcements');
  assert.equal(feed.posts.length, 1);
  assert.equal(feed.posts[0].title, notice.title);
  await post(employee, a, 'read', { id: feed.posts[0].id, ack: true });
  assert.equal((await get(manager, a, 'announcements')).receipts.length, 1);
  await post(manager, a, 'publish', {
    ...notice,
    kind: 'Guideline',
    file: { name: 'guide.pdf', data: Buffer.from('%PDF-Test').toString('base64') },
  });
  const doc = (await get(employee, a, 'resources')).posts.find((n) => n.filename);
  const download = await handle(
    new Request(base + '/api/zone?project=' + a + '&action=file&id=' + doc.id, {
      headers: { cookie: employee },
    }),
  );
  assert.equal(download.status, 200);
  assert.equal(await download.text(), '%PDF-Test');
  await request(employee, 'zone?project=' + b + '&action=file&id=' + doc.id, null, 403);
  const uploadGuideline = async (who, p, file, expectedStatus = 200) => {
    const form = new FormData();
    form.append('file', file);
    const r = await handle(
      new Request(base + '/api/zone?project=' + p + '&action=guideline', {
        method: 'POST',
        headers: { cookie: who, origin: base },
        body: form,
      }),
    );
    const body = await r.json();
    assert.equal(r.status, expectedStatus, 'guideline upload ' + JSON.stringify(body).slice(0, 150));
    checks++;
    return body;
  };
  const pdfV1 = '%PDF-1.7\n1 0 obj << >> endobj\n%%EOF';
  const uploadedV1 = await uploadGuideline(
    manager,
    a,
    new File([pdfV1], 'Audio Guide v1.pdf', { type: 'application/pdf' }),
  );
  assert.equal(uploadedV1.saved, true);
  assert.equal(uploadedV1.guideline.filename, 'Audio Guide v1.pdf');
  assert.equal(uploadedV1.guideline.size_bytes, Buffer.byteLength(pdfV1));
  for (const v of ['settings', 'resources', 'overview']) {
    const actor = v === 'settings' ? manager : employee;
    const res = await get(actor, a, v);
    assert.equal(res.guideline.filename, 'Audio Guide v1.pdf');
    assert.equal(res.guideline.size_bytes, Buffer.byteLength(pdfV1));
    assert.equal(res.guideline.content, undefined);
    assert(res.guideline.uploaded_at > 0);
    assert(res.guideline.uploaded_by_name);
  }
  const previewPdf = await handle(
    new Request(base + '/api/zone?project=' + a + '&action=guideline', {
      headers: { cookie: employee },
    }),
  );
  assert.equal(previewPdf.status, 200);
  assert.equal(previewPdf.headers.get('content-type'), 'application/pdf');
  assert.match(previewPdf.headers.get('content-disposition') || '', /^inline;/);
  assert.equal(await previewPdf.text(), pdfV1);
  checks++;
  const downloadPdf = await handle(
    new Request(base + '/api/zone?project=' + a + '&action=guideline&download=1', {
      headers: { cookie: employee },
    }),
  );
  assert.equal(downloadPdf.status, 200);
  assert.match(downloadPdf.headers.get('content-disposition') || '', /^attachment;/);
  checks++;
  await request(employee, 'zone?project=' + b + '&action=guideline', null, 403);
  await uploadGuideline(
    employee,
    a,
    new File([pdfV1], 'nope.pdf', { type: 'application/pdf' }),
    403,
  );
  await post(employee, a, 'guideline_remove', {}, 403);
  await uploadGuideline(
    manager,
    a,
    new File(['not a pdf'], 'fake.pdf', { type: 'application/pdf' }),
    400,
  );
  await uploadGuideline(
    manager,
    a,
    new File([pdfV1], 'guide.txt', { type: 'text/plain' }),
    400,
  );
  const oversized = new Uint8Array(4 * 1024 * 1024 + 10);
  oversized.set(Buffer.from('%PDF-'));
  await uploadGuideline(
    manager,
    a,
    new File([oversized], 'big.pdf', { type: 'application/pdf' }),
    413,
  );
  const pdfV2 = '%PDF-1.7\n%updated\n%%EOF';
  const uploadedV2 = await uploadGuideline(
    manager,
    a,
    new File([pdfV2], 'Audio Guide v2.pdf', { type: 'application/pdf' }),
  );
  assert.equal(uploadedV2.guideline.filename, 'Audio Guide v2.pdf');
  const previewV2 = await handle(
    new Request(base + '/api/zone?project=' + a + '&action=guideline', {
      headers: { cookie: employee },
    }),
  );
  assert.equal(previewV2.status, 200);
  assert.equal(await previewV2.text(), pdfV2);
  checks++;
  await post(manager, a, 'guideline_remove', {});
  assert.equal((await get(manager, a, 'settings')).guideline, null);
  await request(employee, 'zone?project=' + a + '&action=guideline', null, 404);
  await post(manager, a, 'template', { name: 'No', config: {} }, 403);
  await post(admin, a, 'template', {
    name: 'Template',
    config: { fields: 'Clip', client: 'secret', rate_cents: 900, work: 'private' },
  });
  assert.deepEqual((await get(admin, a, 'settings')).templates[0].config, { fields: 'Clip' });
  const directory = await get(manager, '', 'Directory');
  assert(directory.people.every((x) => !x.email && !x.code && !x.role));
  const bad = await post(admin, '', 'validate', {
    run: randomUUID(),
    rows: [
      ['', 'not-an-email', '', '', 'missing'],
      ['User', 'user@example.test'],
      ['Other', 'USER@example.test'],
    ],
    mode: 'skip',
    offset: 0,
    fields: [],
  });
  assert(bad.results[0].error.includes('Invalid project'));
  assert(bad.results[2].error.includes('Duplicate email'));
  const imported = [];
  for (const [actor, p, size] of [
    [admin, '', 500],
    [manager, a, 100],
  ]) {
    const run = randomUUID();
    for (let offset = 0; offset < size; offset += 25) {
      const rows = Array.from({ length: 25 }, (_, i) => {
        const n = String(i + offset + 1).padStart(3, '0');
        return p
          ? ['ACES-AUDIO-' + n, eid, 'Tab ' + n, 'Active']
          : [
              'Employee ' + n,
              'worker' + n + '@example.test',
              'E' + n,
              'Audio',
              a + '|' + b,
              'Contributor|QA',
              '',
              'Contract',
              '2026-12-01',
              'Active',
            ];
      });
      const body = { run, rows, offset, mode: 'skip', fields: [] };
      const preview = await post(actor, p, 'validate', body);
      assert(preview.results.every((r) => r.outcome === 'created'));
      const batch = await post(actor, p, 'import', body);
      assert(batch.results.every((r) => r.outcome === 'created'));
      const retry = await post(actor, p, 'import', body);
      assert(retry.results.every((r) => r.replay));
      if (!offset) {
        imported.push(batch.results[0].entity);
        const duplicate = await post(actor, p, 'import', { ...body, run: randomUUID() });
        assert(duplicate.results.every((x) => x.outcome === 'skipped'));
      }
    }
  }
  assert.equal(
    (await db.execute("SELECT count(*) n FROM users WHERE email LIKE 'worker%'")).rows[0].n,
    500,
  );
  assert.equal((await get(manager, a, 'settings')).accounts.length, 100);
  await post(manager, a, 'jobs', {
    labels: ['A1'],
    batch: 'Audio',
    owner: eid,
    due: day(),
    priority: 'High',
  });
  const job = (await get(employee, a, 'tasks')).jobs[0];
  await post(employee, a, 'move', {
    items: [{ id: job.id, version: 1 }],
    stage: 'In Progress',
    owner: '',
  });
  await request(
    employee,
    'tasks',
    {
      project_id: a,
      account_id: imported[1],
      video_id: 'A1',
      status: 'PENDING',
      date: day(),
      minutes: 0,
    },
    409,
  );
  await post(employee, a, 'read', { id: doc.id, ack: true });
  const task = await request(employee, 'tasks', {
    details: [{ name: 'Language', value: 'Tagalog' }],
    project_id: a,
    account_id: imported[1],
    video_id: 'A1',
    status: 'PENDING',
    date: day(),
    minutes: 0,
  });
  const [qaId, qa] = await add('qa@example.test'),
    [qaTwoId, qaTwo] = await add('qa2@example.test');
  await post(admin, a, 'team', {
    ids: [qaId, qaTwoId],
    role: 'QA',
    target: 0,
    training: 'Ready',
    lead: '',
    approve: false,
    remove: false,
  });
  await post(manager, a, 'route', { task: task.id, version: 1, reviewer: qaId });
  const {checkResults} = await import("./qa-results.mjs");
  await checkResults({db,handle,request,post,admin,employee,qa,qaTwo,manager,a,b,task,eid});
  const assigned = (await get(qa, a, 'quality')).queue;
  assert.equal(assigned.length, 1);
  assert.equal(JSON.parse(assigned[0].details)[0].value, 'Tagalog');
  assert.equal((await get(qaTwo, a, 'quality')).queue.length, 0);
  assert((await request(employee, 'zone?action=search&q=guideline')).every((x) => x.id === a));
  assert.equal((await request(qaTwo, 'zone?action=search&q=A1')).length, 0);
  const review = {
    task: task.id,
    score: 99,
    feedback: 'Clear audio',
    decision: 'Approve',
    version: 1,
    category: 'Accuracy',
  };
  await post(qaTwo, a, 'review', { ...review, decision: 'Feedback' }, 403);
  await post(qa, a, 'review', review, 403);
  await post(qa, a, 'review', { ...review, decision: 'Feedback' });
  await post(manager, b, 'review', review, 409);
  await post(manager, a, 'review', review);
  assert.equal((await get(employee, a, 'tasks')).jobs[0].current, 'Approved');
  const report = await get(manager, a, 'reports');
  assert.equal(report.production[0].approved, 1);
  assert(!JSON.stringify(report).includes('rate_cents'));
  assert.equal(report.projects.find((x) => x.id === a).approved, 1);
  assert((await get(admin, '', 'Executive')).production.length);
  await get(employee, a, 'reports', 403);
  const originalFetch = global.fetch;
  let key = '';
  Object.assign(process.env, {
    RESEND_API_KEY: 'fake',
    INVITATION_FROM: 'test@example.test',
    APP_URL: 'https://example.test',
  });
  global.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    key = JSON.parse(init.body).text.split('#')[1];
    return Response.json({ ok: true });
  };
  try {
    await post(admin, '', 'invite', { id: imported[0] });
  } finally {
    global.fetch = originalFetch;
  }
  assert(key);
  await request('', 'auth/activate', { key, password });
  await request('', 'auth/activate', { key, password }, 400);
  assert(!JSON.stringify((await db.execute('SELECT * FROM audit_log')).rows).includes(key));
  await login('worker001@example.test');
  const reversal = randomUUID();
  await post(admin, '', 'import', {
    run: reversal,
    mode: 'skip',
    rows: [
      ['Temporary', 'temporary@example.test'],
      ['Contributor', 'contributor@example.test'],
    ],
    offset: 0,
    fields: [],
  });
  assert.equal((await post(admin, '', 'reverse', { run: reversal })).count, 1);
  assert.equal((await post(admin, '', 'reverse', { run: reversal })).count, 0);
  assert((await get(employee, a, 'tasks')).jobs[0].task);
  await post(admin, a, 'team', {
    ids: [mid],
    remove: true,
    role: 'Contributor',
    target: 0,
    approve: false,
    lead: '',
    training: '',
  });
  await get(manager, a, 'settings', 403);
  assert((await get(manager, b, 'quality')).review);
  // Administrators can allocate minutes once to an existing, pending zero-hour task.
  const allocatedProject = (await request(admin, 'projects', {
    name: 'Allocated hours', employee_ids: [eid], status: 'active',
    pay_basis: 'WORKING_HOUR', hourly_target: 80, rate_cents: 20000,
    color: '#647c45',
  })).id;
  const allocatedAccount = (await request(admin, 'accounts', {
    project_id: allocatedProject, name: 'Allocated account', active: 1, sheet_tab: '', employee_ids: [eid],
  })).id;
  const baseLog = {date: addDays(day(), -1), project_id: allocatedProject,
    account_id: allocatedAccount, user_id: eid, status: 'PENDING', notes: 'Preserve this note',
    duration: '0:00:00', minutes: 0};
  const zeroId = (await request(admin,'tasks',{...baseLog,video_id:'ZERO-HOURS-1'})).id;
  const secondId = (await request(admin,'tasks',{...baseLog,video_id:'ZERO-HOURS-2'})).id;
  const firstEdit = {...baseLog, id:zeroId, video_id:'ZERO-HOURS-1', version:1, minutes:120};
  await request(employee,'tasks',firstEdit,409);
  await request(admin,'tasks',{...firstEdit,status:'APPROVED'},409);
  await request(admin,'tasks',{...firstEdit,video_id:'REPLACED'},409);
  await request(admin,'tasks',firstEdit);
  await request(admin,'tasks',firstEdit,409);
  await request(admin,'tasks',{...firstEdit,version:2},409);
  await request(admin,'tasks',{...firstEdit,id:secondId,video_id:'ZERO-HOURS-2'});
  const logRows = (await db.execute({sql:'SELECT id, user_id, account_id, notes, status, version FROM task_entries WHERE project_id=?',args:[allocatedProject]})).rows;
  assert.equal(logRows.length,2);
  for (const row of logRows) {
    assert.equal(row.user_id,eid);
    assert.equal(row.account_id,allocatedAccount);
    assert.equal(row.notes,'Preserve this note');
    assert.equal(row.status,'PENDING');
    assert.equal(row.version,2);
  }
  const allocations = (await db.execute({sql:'SELECT * FROM time_entries WHERE project_id=? ORDER BY start_ms',args:[allocatedProject]})).rows;
  assert.equal(allocations.length,2);
  for (const row of allocations) {
    assert.equal(row.end_ms-row.start_ms,120*60000);
    assert.equal(row.user_id,eid);
    assert.equal(row.rate_cents,20000);
    assert.match(row.notes,/Admin-assigned.*not exact clock times/);
  }
  assert(allocations[0].end_ms <= allocations[1].start_ms);
  assert.equal((await db.execute({sql:'SELECT COUNT(*) AS n FROM task_hour_reviews WHERE task_id IN (?,?)',args:[zeroId,secondId]})).rows[0].n,0);
  assert.equal((await db.execute({sql:"SELECT COUNT(*) AS n FROM audit_log WHERE action='admin_allocated' AND entity_id IN (?,?)",args:allocations.map(t=>t.id)})).rows[0].n,2);
  // Admin defaults to 'Admin' without explicit wz_roles, and soft-deleted members are excluded from project size.
  const ownerId = (await db.execute({ sql: 'SELECT id FROM users WHERE email=?', args: [owner] })).rows[0].id;
  const [deletedUid] = await add('deleted-member@example.test');
  await db.batch(
    [
      { sql: 'INSERT INTO project_assignments(project_id,user_id) VALUES(?,?)', args: [allocatedProject, deletedUid] },
      {
        sql: "INSERT INTO deleted_records(entity,entity_id,deleted_at,deleted_by,previous_state) VALUES('users',?,?,?,'{}')",
        args: [deletedUid, Date.now(), ownerId],
      },
    ],
    'write',
  );
  const adminAllocProj = (await get(admin, '', 'Home')).projects.find((x) => x.id === allocatedProject);
  const employeeAllocProj = (await get(employee, '', 'Home')).projects.find((x) => x.id === allocatedProject);
  assert.equal(adminAllocProj.my_role, 'Admin');
  assert.equal(adminAllocProj.size, 1);
  assert.equal(employeeAllocProj.my_role, 'Contributor');
  assert.equal(employeeAllocProj.size, 1);
  console.log(
    'PASS',
    checks,
    'Workzone API responses, owner binding, 500 employees, 100 work accounts, permissions, retries, publishing, QA, activation and production reports.',
  );
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
