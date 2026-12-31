import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { score, suggest } from '../lib/qa-common.ts';

export async function checkResults({
  db,
  handle,
  request,
  post,
  admin,
  employee,
  qa,
  qaTwo,
  manager,
  a,
  b,
  task,
  eid,
}) {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = await pdf.save();
  const base = 'http://localhost/api/zone?project=' + a + '&action=qa.';
  const read = async (cookie, action, status = 200) => {
    const r = await handle(new Request(base + action, { headers: { cookie } }));
    assert.equal(r.status, status, action);
    return r;
  };
  const list = async (cookie) => (await read(cookie, 'list')).json();
  assert.equal((await list(admin)).enabled, false);
  await post(manager, a, 'qa.enable', { enabled: true }, 403);
  await post(admin, a, 'qa.enable', { enabled: true });
  assert.equal((await request(admin, 'zone?project=' + b + '&action=qa.list')).enabled, false);
  const { tasks } = await list(qa);
  assert.equal(tasks.length, 1);
  assert.equal((await list(qaTwo)).tasks.length, 0);
  const batch = { id: task.id, label: 'A1', reviewed: 200, mistakes: 3, replay: 6 };
  assert.equal(score([batch]), '98.50%');
  assert.equal(score([batch, { ...batch, reviewed: 100, mistakes: 0 }]), '99.00%');
  assert.equal(suggest('qa-A1.pdf', tasks).length, 1);
  assert.equal(suggest('qa-A11.pdf', tasks).length, 0);
  assert.equal(suggest('qa-A1.pdf', [...tasks, ...tasks]).length, 0);
  const details = {
    batches: [batch],
    actions: ['Acknowledge receipt', 'Complete corrections'],
    feedback: 'Check item 10',
    deadline: '',
    result: 'Passed',
    notify: true,
    email: false,
    attach: false,
  };
  async function save(cookie, changes = {}, status = 200, attachment = bytes) {
    const form = new FormData();
    form.set(
      'data',
      JSON.stringify({ details, recipient: eid, send: true, confirmed: true, ...changes }),
    );
    if (attachment)
      form.set('file', new Blob([attachment], { type: 'application/pdf' }), 'QA-A1.pdf');
    const res = await handle(
      new Request(base + 'save', {
        method: 'POST',
        headers: { cookie, origin: 'http://localhost' },
        body: form,
      }),
    );
    const result = await res.json();
    assert.equal(res.status, status, JSON.stringify(result));
    return result;
  }
  await save(employee, {}, 403);
  await save(qaTwo, {}, 403);
  await save(qa, { recipient: 'another-person' }, 403);
  await save(qa, { confirmed: false }, 400);
  await save(qa, { details: { ...details, batches: [{ ...batch, mistakes: 199 }] } }, 400);
  await save(qa, {}, 400, 'not a pdf');
  const draft = await save(qa, { send: false, confirmed: false });
  assert.equal((await list(employee)).reports.length, 0);
  await read(employee, 'pdf&id=' + draft.id, 404);
  const { id } = await save(qa, { draft: draft.id }, 200, null);
  await save(qa, {}, 409);
  assert.equal((await list(qaTwo)).reports.length, 0);
  await read(qaTwo, 'pdf&id=' + id, 404);
  const file = await read(employee, 'pdf&id=' + id + '&download=1');
  assert.match(file.headers.get('content-disposition'), /attachment/);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  const change = (cookie, type, status = 200) =>
    post(cookie, a, 'qa.change', { id, type, text: 'Item 10' }, status);
  await change(qa, 'ack', 403);
  await change(employee, 'resolve', 403);
  await change(employee, 'view');
  await change(employee, 'appeal');
  await change(qa, 'resolve');
  await change(employee, 'correct');
  const reminder = async () =>
    Number(
      (await db.execute("SELECT count(*) n FROM wz_alerts WHERE title LIKE 'Reminder · QA%'"))
        .rows[0].n,
    );
  assert.equal(await reminder(), 1);
  assert(
    !(await request(employee, 'zone?project=' + a + '&view=quality')).notices.some((n) =>
      n.title.startsWith('Reminder · QA'),
    ),
  );
  await change(employee, 'ack');
  assert.equal(await reminder(), 0);
  const r = (await list(admin)).reports[0];
  assert(r.viewed && r.acknowledged && r.corrected);
  assert.equal(r.events.length, 2);
  const original = global.fetch;
  process.env.RESEND_API_KEY = 'test';
  try {
    let attempts = 0;
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      const body = JSON.parse(options.body);
      assert.equal(body.to[0], 'contributor@example.test');
      assert.equal(body.attachments[0].content, Buffer.from(bytes).toString('base64'));
      assert.match(body.text, /98.50%/);
      attempts++;
      return new Response('', { status: attempts === 1 ? 503 : 200 });
    };
    const revision = await save(admin, {
      previous: id,
      details: { ...details, email: true, attach: true },
    });
    assert.equal(revision.mail, 'Failed');
    const retry = await post(admin, a, 'qa.change', { id: revision.id, type: 'retry' });
    assert.equal(retry.mail, 'Accepted');
    assert.equal(attempts, 2);
    await change(employee, 'ack', 409);
    const history = (await list(employee)).reports;
    assert.equal(history.length, 2);
    assert.equal(history[0].revision, 2);
    assert(history[1].superseded);
    assert.equal(history[0].acknowledged, null);
  } finally {
    global.fetch = original;
    delete process.env.RESEND_API_KEY;
  }
  assert.equal(
    (await db.execute({ sql: 'SELECT status FROM task_entries WHERE id=?', args: [task.id] }))
      .rows[0].status,
    'PENDING',
  );
  console.log(
    'QA delivery, authorization, scoring, email retry, appeals and version checks passed.',
  );
}
