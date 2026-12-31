// Run after pnpm build with node --import tsx tests/project-cards.browser.mjs.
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
  password = s(),
  external = s(),
  updated = s();
const origin = 'http://127.0.0.1:31983';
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
const { newAccountCredentialStatement } = await import('../lib/account-credentials.ts');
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
for (const n of ['01', '02', '03', '04', '05']) {
  const id = 't' + n;
  await db.batch(
    [
      { sql: "INSERT INTO accounts(id,project_id,name) VALUES(?,'p',?)", args: [id, 'TL-' + n] },
      newAccountCredentialStatement(id, { username: 'fixture' + n, password: external }),
    ],
    'write',
  );
}
await db.execute("INSERT INTO project_links VALUES('p',1,'http://192.168.1.7:8080/login',0,'')");
let browser;
const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '31983'],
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
  page.setDefaultTimeout(7000);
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
  await login();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const actions = page.getByRole('group', { name: 'Actions for TAGALOG SPEECH QA' });
  const start = actions.getByRole('button', { name: 'Start Working', exact: true });
  const claim = actions.getByRole('button', { name: 'Claim Account & Start Working', exact: true });
  const log = actions.getByRole('button', { name: 'Log a Task', exact: true });
  const projectPage = actions.getByRole('link', { name: 'Project Page', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Work Account' });
  const check = async (locator) => {
    await locator.waitFor();
    assert(
      await locator.evaluate((el) => {
        const b = el.getBoundingClientRect();
        return (
          b.left >= -1 &&
          b.right <= innerWidth + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          !el.parentElement.closest('a,button') &&
          el.offsetHeight >= 44
        );
      }),
      'work action should fit within viewport and have no enclosing link',
    );
  };
  const paths = ['/', '/projects', '/work/Home', '/work/Profile', '/work/Project%20management'];
  for (const width of [1440, 375, 320]) {
    if (width === 375) await page.evaluate(() => localStorage.setItem('aces-theme', 'dark'));
    await page.setViewportSize({ width, height: width > 600 ? 850 : 640 });
    for (const path of paths) {
      console.log('Checking', width, path);
      await page.goto(origin + path);
      if (path === '/') {
        const project = page.getByRole('link', { name: 'Open project TAGALOG SPEECH QA' });
        assert.equal(await project.getAttribute('href'), '/projects/p');
        await page.getByRole('region', { name: 'Work summary' }).waitFor();
        assert.equal(await button('Super Admin').count(), 0);
        await project.hover();
        assert.equal(await project.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
        await project.click();
        await page.waitForURL(origin + '/projects/p');
        await page.getByText('TL-03', { exact: true }).first().waitFor();
        await page.goBack();
        await page.waitForURL(origin + '/');
      }
      const direct = page.getByRole('group', { name: 'Actions for Audio Review' });
      const externalWork = direct.getByRole('link', { name: 'Start Working', exact: true });
      await check(externalWork);
      assert.equal(await externalWork.getAttribute('href'), 'https://example.test/work');
      assert.equal(await externalWork.getAttribute('target'), '_blank');
      assert.equal(await page.getByRole('group', { name: 'Actions for Closed' }).count(), 0);
      if (path === '/projects') {
        const link = page.locator('.z-project-main[href="/projects/p"]');
        const progress = link.locator('.z-progress-label');
        assert(await progress.evaluate(el => {
          const count = el.firstElementChild.getBoundingClientRect();
          const percent = el.lastElementChild.getBoundingClientRect();
          return percent.left > count.right || percent.top >= count.bottom;
        }), 'separate progress and percentage');
        await link.hover();
        assert.equal(await link.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
        await page.mouse.down();
        assert(await link.evaluate(el => el.matches(':active') && getComputedStyle(el).textDecorationLine === 'none'));
        await page.mouse.move(0, 0);
        await page.mouse.up();
        await link.focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        assert(await link.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
        if (width <= 720) {
          const filters = page.locator('.project-filter-toggle');
          assert.equal(await filters.getAttribute('aria-expanded'), 'false');
          await filters.click();
          assert.equal(await filters.getAttribute('aria-expanded'), 'true');
        }
        await button('List view').click();
        await check(projectPage);
        await check(claim);
        await check(log);
        await button('Grid view').click();
      }
      await check(projectPage);
      assert.equal(await projectPage.getAttribute('href'), '/projects/p');
      await check(log);
      await log.click();
      const task = page.getByRole('dialog', { name: 'Log a task' });
      assert.equal(await task.getByRole('combobox', { name: 'Project', exact: true }).inputValue(), 'p');
      await button('Close dialog').click();
      await task.waitFor({ state: 'hidden' });
      await check(claim);
      await claim.click();
      await dialog.getByText('TL-03').waitFor();
      await check(dialog);
      assert.equal(await dialog.getByRole('radio').count(), 5);
      assert(await button('Claim Account').isDisabled());
      assert(
        await button('Claim Account').evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
        'confirmation visible without scrolling',
      );
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert(await claim.evaluate((el) => document.activeElement === el), 'focus returns after Escape');
    }
  }
  await claim.click();
  await dialog.getByText('TL-03').click();
  page.once('dialog', (d) => d.dismiss());
  await button('Claim Account').click();
  assert(await button('Claim Account').isEnabled());
  page.once('dialog', (d) => d.accept());
  await button('Claim Account').click();
  await dialog.getByText('My Work Account · TL-03').waitFor();
  await dialog.getByText(/HTTP connection/).waitFor();
  await check(dialog);
  const workLink = dialog.getByRole('link', { name: 'Open working site' });
  assert.equal(await workLink.getAttribute('href'), 'http://192.168.1.7:8080/login');
  assert.equal(await workLink.getAttribute('target'), '_blank');
  assert.match(await workLink.getAttribute('rel'), /noreferrer/);
  assert.equal(await dialog.getByRole('radio').count(), 0);
  await button('Reveal password').click();
  await button('Hide password').waitFor();
  await button('Update Password').click();
  const passwordInput = dialog.getByLabel('New work site password');
  const confirmInput = dialog.getByLabel('Confirm work site password');
  await passwordInput.fill(updated);
  await confirmInput.fill('different');
  assert(await button('Save Password').isDisabled());
  await confirmInput.fill(updated);
  await check(dialog);
  await button('Save Password').click();
  await dialog.getByText('Password updated in Workzone.').waitFor();
  assert.equal(await passwordInput.count(), 0);
  await button('Reveal password').click();
  await button('Hide password').waitFor();
  assert((await dialog.getByLabel(/Password · hides/).inputValue()) === updated);
  await check(dialog);
  await button('Close work account').click();
  await check(start);
  assert(await start.evaluate((el) => document.activeElement === el), 'focus returns after claim');
  await context.request.post(origin + '/api/auth/logout', { headers: { Origin: origin }, data: {} });
  await login();
  await db.execute(
    "UPDATE project_links SET work_url='https://platform.example.test' WHERE project_id='p'",
  );
  for (const path of paths) {
    await page.goto(origin + path);
    await check(start);
    assert.equal(await claim.count(), 0);
    await start.click();
    await button('Reveal password').waitFor();
    assert.equal(await dialog.getByRole('link').getAttribute('href'), 'https://platform.example.test/');
    await check(dialog);
    await button('Close work account').click();
  }
  // Exercise the transition on the other card surfaces and the all-assigned message.
  for (const [i, path] of [...paths.slice(0, 3), '/projects'].entries()) {
    await context.request.post(origin + '/api/auth/logout', { headers: { Origin: origin }, data: {} });
    const id = 'member' + i;
    const email = id + '@example.test';
    await db.batch(
      [
        {
          sql: "INSERT INTO users(id,name,email,role,password_hash,created_at) VALUES(?,'Test',?,'EMPLOYEE',?,?)",
          args: [id, email, passwordHash, Date.now()],
        },
        { sql: "INSERT INTO project_assignments VALUES('p',?)", args: [id] },
      ],
      'write',
    );
    if (i === 3)
      await db.execute(
        "INSERT INTO work_account_controls(account_id,reserved) VALUES('t05',1) ON CONFLICT(account_id) DO UPDATE SET reserved=1",
      );
    await login(email);
    await page.goto(origin + path);
    await claim.click();
    if (i === 3) {
      await dialog
        .getByText('All accounts are currently assigned. Please contact your project manager.')
        .waitFor();
      assert.equal(await button('Claim Account').count(), 0);
      break;
    }
    await dialog.getByText(['TL-01', 'TL-02', 'TL-04'][i]).click();
    page.once('dialog', (d) => d.accept());
    await button('Claim Account').click();
    await button('Reveal password').waitFor();
    await button('Close work account').click();
    await check(start);
  }
  await page.goto(origin + '/work/Super%20Admin');
  await page.getByRole('region', { name: 'Work summary' }).waitFor();
  assert.equal(await page.locator('.management-panel').count(), 0);
  // Grant a second login at phone width without changing the existing claim.
  await context.request.post(origin + '/api/auth/logout', { headers: { Origin: origin }, data: {} });
  await db.batch([
    {
      sql: "INSERT INTO users(id,name,email,role,password_hash,created_at) VALUES('owner','Owner','owner@example.test','ADMIN',?,?)",
      args: [passwordHash, Date.now()],
    },
    "INSERT INTO wz_owner VALUES(1,'owner')",
  ], 'write');
  await login('owner@example.test');
  await page.setViewportSize({ width: 375, height: 780 });
  await page.goto(origin + '/');
  await button('Super Admin').click();
  const management = page.getByRole('region', { name: 'Project administration' });
  await management.getByRole('searchbox').fill('TAGALOG');
  const projectRow = management.locator('.management-row');
  assert.equal(await projectRow.count(), 1);
  await check(projectRow.getByRole('link', { name: 'Accounts' }));
  assert.equal(await projectRow.getByRole('link', { name: 'Quality' }).getAttribute('href'), '/projects/p/quality');
  await projectRow.getByRole('button', { name: 'Manage Team' }).click();
  await page.getByRole('dialog').waitFor();
  await button('Close dialog').click();
  await projectRow.getByRole('link', { name: 'Accounts' }).click();
  await page.waitForURL(origin + '/projects/p/accounts');
  await page.locator('.z-tabs a[aria-current=page][href="/projects/p/accounts"]').waitFor();
  const panel = page.getByRole('region', { name: 'Account management' });
  await panel.getByRole('button', { name: 'Add account' }).click();
  const editor = page.getByRole('dialog');
  assert.equal(await editor.getByRole('combobox', { name: /^project/i }).inputValue(), 'p');
  assert(await editor.getByRole('combobox', { name: /^project/i }).isDisabled());
  await editor.getByLabel('Account name').fill('Extra login');
  await editor.getByLabel('Website username').fill('fixture-extra');
  await editor.getByLabel('Website password').fill(external);
  await button('Save changes').click();
  const picker = panel.getByRole('region', { name: 'Assign work account' });
  const account = picker.getByRole('combobox', { name: 'Work account', exact: true });
  const extra = account.locator('option').filter({ hasText: 'Extra login' });
  await extra.waitFor({ state: 'attached' });
  await account.selectOption(await extra.getAttribute('value'));
  const assign = picker.getByRole('combobox', { name: 'Member', exact: true });
  await assign.selectOption('e');
  assert.match(await assign.locator('option:checked').innerText(), /1 assigned/);
  await check(panel);
  await button('Assign additional account').click();
  await panel.getByText('Extra login assigned to Test.').waitFor();
  await panel.getByText('Extra login', { exact: true }).first().waitFor();
  assert.equal(await account.inputValue(), '');
  await panel.getByRole('searchbox', { name: 'Search project work accounts' }).fill('Extra login');
  await panel.getByRole('button', { name: 'Edit account' }).click();
  await editor.getByLabel('Account name').fill('Extra edited');
  await button('Save changes').click();
  await panel.getByRole('searchbox', { name: 'Search project work accounts' }).clear();
  await panel.getByText('Extra edited', { exact: true }).first().waitFor();
  await context.request.post(origin + '/api/auth/logout', { headers: { Origin: origin }, data: {} });
  await login();
  await page.goto(origin + '/projects/p');
  await page.getByText('My Work Account · Extra edited').waitFor();
  await page.getByText('My Work Account · TL-03').waitFor();
  assert.equal(await page.getByRole('link', { name: /^accounts$/i }).count(), 0);
  assert.equal(await button('Claim Account').count(), 0);
  assert.equal(await button('Add account').count(), 0);
  await page.goto(origin + '/projects');
  await start.click();
  await dialog.getByText('My Work Account · Extra edited').waitFor();
  await dialog.getByText('My Work Account · TL-03').waitFor();
  await check(dialog);
  assert.deepEqual(errors, []);
  console.log('PASS project card states, layouts, confirmation, login privacy, persistence and focus');
} finally {
  await browser?.close();
  db.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
