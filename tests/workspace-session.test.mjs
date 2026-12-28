import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreWorkspace } from '../lib/workspace-session.mjs';

const user = { id: 'employee', role: 'EMPLOYEE' };
const json = (body, status = 200) => Response.json(body, { status });
test('refresh waits for session and workspace before restoring the user', async () => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const calls = [];
  const restoring = restoreWorkspace(async (url, options) => {
    calls.push(url);
    assert.deepEqual(options, { credentials: 'same-origin', cache: 'no-store' });
    if (url === '/api/auth/me') {
      await pending;
      return json({ user });
    }
    return json({ user, tasks: [] });
  });
  assert.deepEqual(calls, ['/api/auth/me']);
  release();
  assert.deepEqual(await restoring, { auth: { user }, data: { user, tasks: [] } });
  assert.deepEqual(calls, ['/api/auth/me', '/api/workspace']);
});
test('confirmed signed-out users see login without requesting workspace', async () => {
  assert.deepEqual(
    await restoreWorkspace(async (url) => {
      assert.equal(url, '/api/auth/me');
      return json({ user: null });
    }),
    { auth: { user: null }, data: null },
  );
});
test('expiry between session check and workspace opens login', async () => {
  const result = await restoreWorkspace(async (url) =>
    url === '/api/auth/me' ? json({ user }) : json({ error: 'Expired' }, 401),
  );
  assert.equal(result.auth.user, null);
  assert.equal(result.data, null);
});
test('temporary server or network failures do not become a signed-out result', async () => {
  await assert.rejects(
    restoreWorkspace(async () => {
      throw new TypeError('Offline');
    }),
  );
  await assert.rejects(restoreWorkspace(async () => json({ error: 'Unavailable' }, 503)));
  await assert.rejects(
    restoreWorkspace(async (url) => (url === '/api/auth/me' ? json({ user }) : json({}, 503))),
  );
});
test('malformed responses do not become a signed-out result', async () => {
  await assert.rejects(restoreWorkspace(async () => json({ error: 'Unexpected' })));
  await assert.rejects(
    restoreWorkspace(async (url) =>
      url === '/api/auth/me' ? json({ user }) : json({ user: { id: 'other' } }),
    ),
  );
});

test('transient session and snapshot errors retry without switching to sign-in', async () => {
  const responses = [new TypeError('offline'), json({ user }), json({}, 503), json({ user, tasks: [] })];
  const result = await restoreWorkspace(
    async () => {
      const r = responses.shift();
      if (r instanceof Error) throw r;
      return r;
    },
    '/api/workspace',
    async () => {},
  );
  assert.deepEqual(result.data.user, user);
  let calls = 0;
  await assert.rejects(
    restoreWorkspace(async () => (++calls === 1 ? json({ user }) : json({}, 403))),
    /HTTP 403/,
  );
  assert.equal(calls, 2);
  await assert.rejects(
    restoreWorkspace(async (url) => (url.endsWith('me') ? json({ user }) : json(null))),
  );
});

test('only the server-bound administrator and preview target may differ on refresh', async () => {
  const admin = { id: 'real', role: 'ADMIN' };
  for (const mode of ['employee', 'generic']) {
    const preview = { active: true, mode, realAdmin: admin, targetUser: user };
    const restore = (auth, patch = {}) =>
      restoreWorkspace(async (url) =>
        url.endsWith('me')
          ? json({ user: auth })
          : json({ user, employee_preview: { ...preview, ...patch } }),
      );
    assert.deepEqual((await restore(admin)).data.user, user);
    await assert.rejects(restore(user));
    await assert.rejects(restore(admin, { realAdmin: { id: 'other' } }));
    await assert.rejects(restore(admin, { targetUser: { id: 'other' } }));
  }
});
