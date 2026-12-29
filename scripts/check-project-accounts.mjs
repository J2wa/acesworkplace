// Read-only rollout check. Never select or decrypt usernames, passwords, or ciphertext.
import { createClient } from '@libsql/client';
import { platformUrl } from '../lib/platform-url.ts';

const [name, ...labels] = process.argv.slice(2);
if (!name || !labels.length || new Set(labels).size !== labels.length || !process.env.TURSO_DATABASE_URL)
  throw Error('Provide a database URL, one project name and unique expected labels.');
const client = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
try {
  const tx = await client.transaction('read');
  try {
    const projects = (
      await tx.execute({
        sql: `SELECT p.id,l.work_url FROM projects p
      LEFT JOIN project_links l ON l.project_id=p.id WHERE lower(trim(p.name))=lower(trim(?))
      AND p.status='active' AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.id)`,
        args: [name],
      })
    ).rows;
    if (projects.length !== 1)
      throw Error('Expected one active project. Resolve the project selection before enabling.');
    const p = projects[0];
    const hasExtras = (await tx.execute(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='additional_work_accounts'",
    )).rows.length > 0;
    const accounts = (
      await tx.execute({
        sql: `SELECT a.name,a.active,m.user_id,
      ${hasExtras ? 'EXISTS(SELECT 1 FROM additional_work_accounts g WHERE g.account_id=a.id AND g.user_id=m.user_id)' : '0'} additional,
      EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=a.id) configured,
      EXISTS(SELECT 1 FROM project_assignments pa JOIN users u ON u.id=pa.user_id
        WHERE pa.project_id=a.project_id AND pa.user_id=m.user_id AND u.active=1 AND u.role='EMPLOYEE') eligible
      FROM accounts a LEFT JOIN account_assignments m ON m.account_id=a.id
      WHERE a.project_id=? AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=a.id)`,
        args: [p.id],
      })
    ).rows;
    const members = accounts.filter((a) => a.user_id != null);
    if (
      accounts.length !== labels.length ||
      labels.some((label) => !accounts.some((a) => a.name === label))
    )
      throw Error('Unexpected, missing or shared accounts. Resolve the inventory before activation.');
    const primary = members.filter((m) => !m.additional);
    if (
      members.some((m) => !m.eligible) ||
      new Set(primary.map((m) => m.user_id)).size !== primary.length
    )
      throw Error('Resolve inactive, former or duplicate owners before activation.');
    if (accounts.some((a) => !a.configured || !a.active))
      throw Error('Review missing credentials or disabled accounts before activation.');
    if (p.work_url && !platformUrl(p.work_url)) throw Error('Review invalid platform URL.');
    if (platformUrl(p.work_url).startsWith('http:')) console.warn('The work platform uses HTTP.');
    console.log(
      'Verified',
      accounts.length,
      'existing accounts and',
      members.length,
      'existing assignments. No changes made.',
    );
    if (!p.work_url) console.log('Check individual platform links in the admin editor.');
    await tx.commit();
  } finally {
    tx.close();
  }
} finally {
  client.close();
}
