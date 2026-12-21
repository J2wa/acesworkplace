// Optional Playwright smoke test on a copy of the latest local foundation fixture.
import { createRequire } from 'node:module';
import { createClient } from '@libsql/client';
import { readFileSync, copyFileSync, mkdtempSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { hashPassword } from '../lib/passwords.mjs';

// Playwright is supplied by the test environment, outside the application lockfile.
const { chromium } = createRequire(import.meta.url)('playwright');
(async () => {
  const run = readFileSync('.sites-runtime/p2/latest', 'utf8');
  assert.match(run, /^[a-f0-9-]{36}$/);
  const dir = resolve('.sites-runtime/p2', run);
  const path = mkdtempSync(resolve('.sites-runtime/p2/smoke-')) + '/ui.p2.db';
  copyFileSync(dir + '/workzone.p2.db', path);
  const { A, admin, S3, E1 } = JSON.parse(readFileSync(dir + '/mapping.json', 'utf8'));
  const db = createClient({ url: 'file:' + path });
  const creds = new Map();
  for (const id of [admin, S3, E1]) {
    const password = randomUUID();
    await db.execute({
      sql: 'UPDATE users SET password_hash=? WHERE id=?',
      args: [await hashPassword(password), id],
    });
    creds.set(id, { password, email: id.slice(-3) + '@example.test' });
  }
  db.close();
  const base = 'http://localhost:32819';
  const server = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '32819'],
    {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TURSO_DATABASE_URL: 'file:' + path,
        NEXT_TELEMETRY_DISABLED: '1',
        WZ_FOUNDATION_LOCAL: '1',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  let browser;
  try {
    await new Promise((ready, fail) => {
      const timer = setTimeout(() => fail(Error('Local server failed to start')), 15000);
      server.once('exit', () => {
        clearTimeout(timer);
        fail(Error('Local server stopped'));
      });
      server.stdout.on('data', (data) => {
        if (String(data).includes('Ready')) {
          clearTimeout(timer);
          ready();
        }
      });
    });
    browser = await chromium.launch({
      executablePath: process.env.P2_CHROMIUM,
      args: ['--disable-gpu', '--disable-background-networking'],
    });
    for (const id of [S3, admin, E1]) {
      const ctx = await browser.newContext();
      await ctx.route('**/*', (r) =>
        r
          .request()
          .url()
          .startsWith(base + '/')
          ? r.continue()
          : r.abort(),
      );
      const page = await ctx.newPage();
      page.setDefaultTimeout(6500);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.name));
      const login = await ctx.request.post(base + '/api/auth/login', {
        headers: { origin: base },
        data: creds.get(id),
      });
      assert.equal(login.status(), 200);
      await page.goto(base + '/projects/' + A + '/team');
      await page.getByText('Project team', { exact: false }).first().waitFor();
      if (id === E1) {
        assert.equal(await page.getByText('Staffing requests').count(), 0);
        assert.deepEqual(errors, []);
        await ctx.close();
        console.log('PASS employee restrictions');
        continue;
      }
      await page.getByText('1 open of 2').waitFor();
      if (id === S3) {
        await page.getByRole('button', { name: 'Edit Annotator' }).click();
        await page.getByLabel('Seats', { exact: true }).fill('3');
        await page.getByRole('button', { name: 'Save request' }).click();
        await page.getByText('2 open of 3').waitFor();
        await page.getByRole('button', { name: 'Edit Annotator' }).click();
        await page.getByLabel('Seats', { exact: true }).fill('2');
        await page.getByRole('button', { name: 'Save request' }).click();
        await page.getByText('1 open of 2').waitFor();
      } else await page.getByText('Recovery queue', { exact: true }).waitFor();
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 880 });
        await page.waitForTimeout(200);
        const delta = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        console.log(id === admin ? 'admin' : 'manager', width, 'overflow px', delta);
        assert(delta <= 1);
      }
      if (id === admin) {
        await page.goto(base + '/work/Directory');
        await page.getByText('Recovery queue', { exact: true }).waitFor();
        await page.getByText(/Verify exit and revoke manually/).waitFor();
      } else {
        await page.goto(base + '/projects/' + A + '/quality');
        await page.getByText(/QA-approved submissions · 300/).waitFor();
      }
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
