// Run inside the existing production build, after the prior release gates and before promotion.
import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { platformUrl } from '../lib/platform-url.ts';
const name = '0030_project_account_claiming.sql';
const source = readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8');
const checksum = createHash('sha256').update(source).digest('hex');
const statements = source
  .split('--> statement-breakpoint')
  .map((s) => s.replace(/^--[^\n]*$/gm, '').trim())
  .filter(Boolean);
const objects = statements.map((s) => {
  const match = /^CREATE (TABLE|VIEW|INDEX|TRIGGER) (\w+)\b/.exec(s);
  if (!match) throw Error('Expected additive schema changes only.');
  return [match[1].toLowerCase(), match[2]];
});
function check(ok, message) {
  if (!ok) throw Error(message);
}
const counts = `SELECT (SELECT count(*) FROM accounts) accounts,
 (SELECT count(*) FROM account_assignments) assignments,
 (SELECT count(*) FROM project_assignments) members,
 (SELECT count(*) FROM work_account_credentials) credentials`;

async function activate(tx, config) {
  const { project, labels } = JSON.parse(config);
  check(
    typeof project === 'string' &&
      project.trim() &&
      Array.isArray(labels) &&
      labels.length === 5 &&
      labels.every((l) => typeof l === 'string' && l.trim()) &&
      new Set(labels).size === 5,
    'Invalid one-time rollout selection.',
  );
  const rows = async (sql, ...args) => (await tx.execute({ sql, args })).rows;
  const projects = await rows(
    `SELECT p.id,l.work_url,l.work_enabled FROM projects p LEFT JOIN project_links l ON l.project_id=p.id
  WHERE lower(trim(p.name))=lower(trim(?)) AND p.status='active'
  AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.id)`,
    project,
  );
  check(
    projects.length === 1,
    'Expected exactly one active rollout project. Matches: ' + projects.length,
  );
  const p = projects[0];
  // A later administrator pause must survive every future deployment.
  const event = 'release-0030-project-account-claiming';
  const prior = await rows('SELECT entity_id FROM audit_log WHERE id=?', event);
  if (prior.length) {
    check(prior[0].entity_id === p.id, 'Release target changed.');
    return 'One-time activation already recorded. Existing admin settings preserved.';
  }
  const inventory = () =>
    rows(
      `SELECT a.id,a.name,a.active,m.user_id,c.ciphertext,
  EXISTS(SELECT 1 FROM project_assignments pa JOIN users u ON pa.user_id=u.id
    WHERE pa.project_id=a.project_id AND pa.user_id=m.user_id AND u.active=1 AND u.role='EMPLOYEE'
    AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)) eligible,
  s.reserved,s.rotation_required
  FROM accounts a LEFT JOIN account_assignments m ON m.account_id=a.id
  LEFT JOIN work_account_credentials c ON c.account_id=a.id
  LEFT JOIN work_account_controls s ON s.account_id=a.id
  WHERE a.project_id=? AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts d WHERE d.account_id=a.id)
  ORDER BY a.id,m.user_id`,
      p.id,
    );
  const records = await inventory();
  const matched = labels.filter((l) => records.some((a) => a.name === l)).length;
  check(
    records.length === 5 && matched === 5,
    'Inventory mismatch. Matching labels: ' + matched + ' of 5. Account/owner rows: ' + records.length,
  );
  const members = records.filter((a) => a.user_id != null);
  check(
    new Set(members.map((m) => m.user_id)).size === members.length && members.every((m) => m.eligible),
    'Conflicting or inactive account owners.',
  );
  check(
    records.every((a) => a.active && !a.reserved && !a.rotation_required),
    'Inactive, reserved or rotation-locked accounts require review.',
  );
  check(
    records.every(
      (a) =>
        typeof a.ciphertext === 'string' &&
        /^[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/]{22}==\.[A-Za-z0-9+/]+=*$/.test(a.ciphertext),
    ),
    'Review missing or malformed encrypted account records.',
  );
  const link =
    p.work_url && !platformUrl(p.work_url)
      ? 'unsafe URL blocked for admin review'
      : p.work_enabled && p.work_url
        ? platformUrl(p.work_url).startsWith('http:')
          ? 'HTTP project link (unencrypted)'
          : 'HTTPS project link'
        : 'no enabled project link';
  await tx.batch([
    {
      sql: 'INSERT INTO project_account_claiming(project_id,enabled) VALUES(?,1) ON CONFLICT(project_id) DO UPDATE SET enabled=1',
      args: [p.id],
    },
    {
      sql: `INSERT INTO audit_log(id,actor_id,entity,entity_id,action,after_json,created_at)
   VALUES(?,NULL,'project_account_claiming',?,'enabled',?,?)`,
      args: [
        event,
        p.id,
        JSON.stringify({ source: 'production_release', migration: 30, verified: 5 }),
        Date.now(),
      ],
    },
  ]);
  check(JSON.stringify(records) === JSON.stringify(await inventory()), 'Account inventory changed.');
  return (
    'All five requested labels verified. ' +
    members.length +
    ' assigned, ' +
    (5 - members.length) +
    ' available. All five encrypted records and owners unchanged. ' +
    link +
    '.'
  );
}

async function releaseAccountGrants(tx) {
  const expected = new Map();
  for (const file of ['0031_additional_work_accounts.sql', '0032_shared_work_accounts.sql', '0033_review_shared_credentials.sql']) {
    const sql = readFileSync(new URL('../drizzle/' + file, import.meta.url), 'utf8');
    const hash = createHash('sha256').update(sql).digest('hex');
    const parts = sql
      .split('--> statement-breakpoint')
      .map((s) => s.replace(/^--[^\n]*$/gm, '').trim())
      .filter(Boolean);
    const previous = await tx.execute({
      sql: 'SELECT checksum FROM workhub_migrations WHERE name=?',
      args: [file],
    });
    if (previous.rows.length) {
      check(previous.rows[0].checksum === hash, 'Checksum mismatch for ' + file);
    } else {
      await tx.batch([
        ...parts,
        {
          sql: 'INSERT INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
          args: [file, hash, Date.now()],
        },
      ]);
    }
    // A later migration can replace a guard. Verify its final definition on every release.
    for (const part of parts) {
      const match = /^CREATE (?:TRIGGER|TABLE|VIEW) (\w+)\b/.exec(part);
      if (match) expected.set(match[1], part);
    }
  }
  const schema = await tx.execute({
    sql:
      'SELECT name,sql FROM sqlite_master WHERE name IN (' +
      [...expected].map(() => '?').join(',') +
      ')',
    args: [...expected.keys()],
  });
  const normalize = (sql) => sql.trim().replace(/;$/, '').replace(/\s+/g, ' ');
  check(
    expected.size === 9 &&
      [...expected].every(([key, sql]) =>
        schema.rows.some((r) => r.name === key && normalize(r.sql) === normalize(sql)),
      ),
    'Incomplete work account grant migrations.',
  );
}

export async function releaseProjectAccounts(db, config) {
  const tx = await db.transaction('write');
  let report = '';
  try {
    const [existing, before] = await tx.batch([
      { sql: 'SELECT checksum FROM workhub_migrations WHERE name=?', args: [name] },
      counts,
    ]);
    if (existing.rows.length)
      check(existing.rows[0].checksum === checksum, 'Migration 0030 checksum mismatch.');
    else
      await tx.batch([
        ...statements,
        {
          sql: 'INSERT INTO workhub_migrations(name,checksum,applied_at) VALUES(?,?,?)',
          args: [name, checksum, Date.now()],
        },
      ]);
    const schema = await tx.execute(
      'SELECT name,type FROM sqlite_master WHERE name IN (' +
        objects.map(([, n]) => "'" + n + "'").join(',') +
        ')',
    );
    check(
      objects.every(([type, n]) => schema.rows.some((r) => r.name === n && r.type === type)),
      'Incomplete migration 0030.',
    );
    if (config) report = await activate(tx, config);
    await releaseAccountGrants(tx);
    check(
      JSON.stringify(before.rows) === JSON.stringify((await tx.execute(counts)).rows),
      'Account or membership totals changed.',
    );
    await tx.commit();
  } catch (e) {
    if (!tx.closed) await tx.rollback();
    throw e;
  } finally {
    tx.close();
  }
  if (config) {
    const state = await db.execute(
      "SELECT enabled FROM project_account_claiming JOIN audit_log ON entity_id=project_id WHERE audit_log.id='release-0030-project-account-claiming'",
    );
    check(state.rows.length === 1, 'Missing activation audit.');
    report += ' Committed self-service flag=' + state.rows[0].enabled;
  }
  return 'Migrations 0030, 0031, 0032 and 0033 verified. ' + report;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href &&
  process.env.VERCEL_ENV === 'production'
) {
  const url = process.env.TURSO_DATABASE_URL,
    config = process.env.WZ_ACCOUNT_ROLLOUT_0030;
  check(/^https:\/\/|^libsql:\/\//.test(url || ''), 'Persistent database required.');
  if (config)
    check(
      /^[a-f0-9]{64}$/i.test(process.env.WORK_ACCOUNT_CREDENTIALS_KEY || ''),
      'Account key not configured.',
    );
  const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  try {
    console.log(await releaseProjectAccounts(db, config));
  } finally {
    db.close();
  }
}
