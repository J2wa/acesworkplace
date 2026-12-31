// Run after pnpm build with node --import tsx tests/qa-results.browser.mjs.
// Like foundation.browser.mjs, this uses the environment's Playwright installation.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
const { chromium } = createRequire(import.meta.url)('playwright');
const dir = mkdtempSync(tmpdir() + '/http-accounts-');
const s = () => randomBytes(32).toString('hex'),
  password = s();
const origin = 'http://127.0.0.1:31984';
const env = {
  PATH: process.env.PATH,
  NODE_ENV: 'production',
  APP_URL: origin,
  TURSO_DATABASE_URL: 'file:' + dir + '/dev.db',
  WORK_ACCOUNT_CREDENTIALS_KEY: s(),
};
Object.assign(process.env, env);
execFileSync(process.execPath, ['scripts/migrate.mjs'], { env });
const { getClient } = await import('../lib/database.ts');
const { hashPassword } = await import('../lib/auth.ts');

const db = getClient();
const passwordHash = await hashPassword(password);
await db.batch(
  [
    {
      sql: "INSERT INTO users(id,name,email,role,password_hash,created_at) VALUES('e','Test','test@example.test','EMPLOYEE',?,?)",
      args: [passwordHash, Date.now()],
    },
    "INSERT INTO projects(id,name) VALUES('a','Audio Review'),('p','TAGALOG SPEECH QA'),('z','Closed')",
    "UPDATE projects SET status='archived' WHERE id='z'",
    "INSERT INTO project_assignments VALUES('a','e'),('z','e')",
    "INSERT INTO project_links VALUES('a',1,'https://example.test/work',0,'')",
    "INSERT INTO project_assignments VALUES('p','e')",
    "INSERT INTO project_account_claiming VALUES('p',1)",
  ],
  'write',
);

await db.batch(
  [
    {
      sql: "INSERT INTO users(id,name,email,role,password_hash,created_at) VALUES('boss','Manager','owner@example.test','ADMIN',?,?)",
      args: [passwordHash, Date.now()],
    },
    "INSERT INTO wz_owner VALUES(1,'boss')",
    "INSERT INTO accounts(id,project_id,name) VALUES('t','p','TL-01')",
    "INSERT INTO account_assignments(account_id,user_id) VALUES('t','e')",
    ...['072181', '586557', '160225', '177551'].map((n) => ({
      sql: "INSERT INTO task_entries(id,date,project_id,account_id,user_id,video_id,duration_seconds,status,created_at,updated_at) VALUES(?,date('now'),'p','t','e',?,60,'APPROVED',?,?)",
      args: [n, n, Date.now(), Date.now()],
    })),
  ],
  'write',
);
let browser;
const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '31984'],
  { env, stdio: ['ignore', 'pipe', 'pipe'] },
);
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Startup timeout')), 15000);
    server.stdout.on('data', (d) => {
      if (/ready/i.test(String(d))) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext();
  await context.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(origin + '/')
      ? r.continue()
      : r.abort(),
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.setDefaultTimeout(20000);
  const login = async (email = 'test@example.test') =>
    assert.equal(
      (
        await context.request.post(origin + '/api/auth/login', {
          headers: { Origin: origin },
          data: { email, password },
        })
      ).status(),
      200,
    );

  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('Private batch feedback');
  const buffer = Buffer.from(await pdf.save());
  const file = (name) => ({ name, mimeType: 'application/pdf', buffer });
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const compact = async () =>
    assert(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().width <= innerWidth,
      ),
    );
  await login('owner@example.test');
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(origin + '/projects/p/tasks');
  await btn('Send result').first().click();
  await dialog.locator('input[type=file]').setInputFiles(file('first.pdf'));
  await dialog.getByLabel('Items reviewed').fill('200');
  await dialog.getByLabel('Confirmed mistakes').fill('3');
  await dialog.getByLabel(/I verified/).check();
  await compact();
  await btn('Save draft').click();
  await btn('Draft').first().click();
  await dialog.getByLabel(/I verified/).check();
  await dialog.getByRole('button', { name: 'Send QA result' }).click();
  await btn('Unread').first().waitFor();
  await page.goto(origin + '/projects/p/quality');
  await btn('Send QA result').click();
  const remaining = await db.execute(
    "SELECT video_id FROM task_entries WHERE id NOT IN (SELECT json_extract(details,'$.batches[0].id') FROM wz_qa_reports)",
  );
  await dialog.locator('input[type=file]').setInputFiles([
    file(
      'qa-' +
        remaining.rows
          .slice(0, 2)
          .map((t) => t.video_id)
          .join('-') +
        '.pdf',
    ),
    file('qa-' + remaining.rows[2].video_id + '.pdf'),
  ]);
  assert.equal(await dialog.getByLabel('Items reviewed').count(), 3);
  await dialog
    .getByLabel(/I verified/)
    .nth(1)
    .waitFor();
  for (const check of await dialog.getByLabel(/I verified/).all()) await check.check();
  await compact();
  await btn('Send 2 reports').click();
  await page.getByText('2 published in Workzone.').waitFor();
  await page.goto(origin + '/projects/a/settings');
  await btn('Enable QA results').click();
  await btn('Disable QA results').waitFor();
  await context.clearCookies();
  await login();
  await page.goto(origin + '/projects/p/quality');
  await page.locator('.qr-report').first().click();
  await dialog.getByText('Page 1 of 1').waitFor();
  await compact();
  await btn('Acknowledge receipt').click();
  await dialog.getByText(/Acknowledged ·/).waitFor();
  await dialog.locator('textarea').fill('Item 10');
  await btn('Submit appeal').click();
  await dialog.getByText('Item 10').waitFor();
  await page.setViewportSize({ width: 1366, height: 768 });
  await compact();
  assert.deepEqual(errors, []);
  console.log(
    'PASS mobile and desktop QA reports, private preview, drafts, bulk, project settings, acknowledgment, appeal',
  );
} finally {
  await browser?.close();
  db.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
