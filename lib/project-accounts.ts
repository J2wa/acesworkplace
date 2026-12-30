import { z } from 'zod';
import { assignWithinTransaction, ensureDirectAssignmentSchema } from './direct-assignment';
import { ensureUnifiedSchema } from './unified-schema';
import { ensureContracts } from './contracts';
import { audit, stmt } from './auth';
import { context, guard, superAdmin, transaction, uid, type Actor } from './wz-access';
import { platformUrl } from './platform-url';

const project = { project_id: uid };
const selected = { ...project, account_id: uid, revision: z.number().int().nonnegative() };
const request = z.discriminatedUnion('action', [
  z.object({ ...project, action: z.literal('list') }).strict(),
  z.object({ ...project, action: z.literal('configure'), enabled: z.boolean() }).strict(),
  z.object({ ...selected, action: z.literal('remove_member'), user_id: uid }).strict(),
  z
    .object({
      ...selected,
      action: z.enum(['claim', 'release', 'reserve', 'unreserve', 'disable', 'enable']),
    })
    .strict(),
  z
    .object({
      ...selected,
      action: z.literal('assign'),
      user_id: uid,
      share: z.literal(true).optional(),
      add_member: z.literal(true).optional(),
      tracking_only: z.literal(true).optional(),
    })
    .strict(),
]);

// A project is the lifetime boundary. Task claims and their expiry never touch these rows.
export async function projectAccounts(u: Actor, input: unknown) {
  const b = request.parse(input);
  if (b.action === 'assign' && b.add_member) {
    guard(u.role === 'ADMIN');
    await Promise.all([ensureContracts(), ensureUnifiedSchema(), ensureDirectAssignmentSchema()]);
  }
  return transaction(b.action !== 'list', async (tx) => {
    const { admin, first, rows, p } = await context(tx, u, b.project_id);
    guard(admin || b.action === 'claim' || b.action === 'list');
    const settings = await first(
      `SELECT c.enabled,l.work_url FROM projects p
      LEFT JOIN project_account_claiming c ON c.project_id=p.id
      LEFT JOIN project_links l ON l.project_id=p.id WHERE p.id=? AND p.status='active'`,
      p,
    );
    guard(settings, 'Project unavailable.', 403);
    if (b.action === 'configure') {
      if (b.enabled) {
        const conflicts = await first(
          `SELECT 1 FROM account_assignments m JOIN accounts a ON m.account_id=a.id
          LEFT JOIN project_assignments pa ON pa.project_id=a.project_id AND pa.user_id=m.user_id
          WHERE a.project_id=? AND (pa.user_id IS NULL OR EXISTS(
            SELECT 1 FROM account_assignments x JOIN accounts y ON x.account_id=y.id
            WHERE y.project_id=a.project_id AND ((x.account_id=a.id AND x.user_id<>m.user_id
              AND NOT EXISTS(SELECT 1 FROM approved_shared_accounts WHERE account_id=a.id))
              OR (x.user_id=m.user_id AND x.account_id<>a.id AND NOT EXISTS(
                SELECT 1 FROM (SELECT account_id,user_id FROM additional_work_accounts
                  UNION ALL SELECT account_id,user_id FROM shared_work_accounts) g
                WHERE g.user_id=m.user_id AND g.account_id IN (a.id,x.account_id)
              ))))) LIMIT 1`,
          p,
        );
        guard(
          !conflicts,
          'Resolve shared, duplicate or former member assignments before enabling claims.',
          409,
        );
      }
      await tx.execute(
        stmt(
          `INSERT INTO project_account_claiming VALUES(?,?)
        ON CONFLICT(project_id) DO UPDATE SET enabled=excluded.enabled`,
          p,
          +b.enabled,
        ),
      );
      await tx.execute(
        audit(u, 'project_account_claiming', p, b.enabled ? 'enabled' : 'paused', null, null),
      );
      return { saved: true };
    }
    if (b.action === 'list') {
      const accounts = await rows(
        `SELECT a.id,a.name,a.active,coalesce(s.revision,0) revision,
          coalesce(s.rotation_required,0) locked,coalesce(s.reserved,0) reserved,
          EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=a.id) configured,
          count(m.user_id) owners, max(m.user_id=?) mine
          ${
            admin
              ? `,group_concat(u.name,', ') owner,
          NOT EXISTS(SELECT 1 FROM dedicated_accounts d WHERE d.id=a.id) tracking_only,
          (SELECT created_at FROM audit_log WHERE entity='account_assignment' AND entity_id=a.id
            AND action='assigned' ORDER BY rowid DESC LIMIT 1) assigned_at`
              : ''
          }
        FROM accounts a LEFT JOIN work_account_controls s ON s.account_id=a.id
        LEFT JOIN account_assignments m ON m.account_id=a.id
        ${admin ? 'LEFT JOIN users u ON u.id=m.user_id' : ''}
        WHERE a.project_id=? AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=a.id)
        GROUP BY a.id ORDER BY a.name COLLATE NOCASE`,
        u.id,
        p,
      );
      const assignees = new Map<string, { id: string; name: string }[]>();
      if (admin) {
        for (const m of await rows(
          `SELECT x.account_id,u.id,u.name FROM account_assignments x JOIN users u ON u.id=x.user_id
          JOIN accounts a ON x.account_id=a.id WHERE a.project_id=? ORDER BY u.name`,
          p,
        )) {
          const key = String(m.account_id);
          const people = assignees.get(key) || [];
          people.push({ id: String(m.id), name: String(m.name) });
          assignees.set(key, people);
        }
      }
      const items = accounts.map((a) => {
        const status = !a.active
          ? 'Disabled'
          : a.owners
            ? 'Claimed'
            : a.locked || a.reserved
              ? 'Reserved'
              : !a.configured
                ? 'Setup required'
                : 'Available';
        const label = { id: a.id, name: a.name, revision: a.revision, status };
        return admin
          ? { ...a, assignees: assignees.get(String(a.id)) || [], mine: false, status }
          : {
              ...label,
              mine: !!a.mine,
              shared: !!a.mine && !!a.configured && Number(a.owners) > 1,
              ...(a.mine && !a.configured ? { tracking_only: true } : {}),
              status:
                a.owners && !a.mine ? 'Claimed' : a.mine && a.locked ? 'Rotation required' : status,
            };
      });
      if (!admin) {
        const owns = await first(
          `SELECT 1 FROM account_assignments m JOIN accounts a ON a.id=m.account_id
          WHERE a.project_id=? AND m.user_id=? LIMIT 1`,
          p,
          u.id,
        );
        return {
          enabled: !!settings.enabled,
          owns: !!owns,
          items: items.filter((a) => settings.enabled || a.mine),
        };
      }
      const canAssignAdditional = await superAdmin(u, tx);
      const members = await rows(
        `SELECT u.id,u.name,u.email,count(a.id) account_count
        FROM project_assignments m JOIN users u ON u.id=m.user_id
        LEFT JOIN account_assignments x ON x.user_id=u.id
        LEFT JOIN accounts a ON a.id=x.account_id AND a.project_id=m.project_id
        WHERE m.project_id=? AND u.active=1 AND u.role='EMPLOYEE'
          AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
        AND NOT EXISTS(SELECT 1 FROM p5_exit e WHERE e.employee=u.id)
        GROUP BY u.id,u.name,u.email HAVING ? OR count(a.id)=0 ORDER BY u.name`,
        p,
        +canAssignAdditional,
      );
      const history = await rows(
        `SELECT h.entity_id id,h.action,h.created_at,actor.name actor,person.name employee
        FROM audit_log h JOIN accounts a ON a.id=h.entity_id LEFT JOIN users actor ON actor.id=h.actor_id
        LEFT JOIN users person ON person.id=json_extract(coalesce(h.after_json,h.before_json),'$.user_id')
        WHERE a.project_id=? AND h.entity IN ('account_assignment','work_account') ORDER BY h.rowid DESC`,
        p,
      );
      return {
        enabled: !!settings.enabled,
        items,
        members,
        canAssignAdditional,
        history,
        unsafe: !!settings.work_url && !platformUrl(String(settings.work_url)),
        http: platformUrl(String(settings.work_url)).startsWith('http:'),
      };
    }

    const a = await first(
      `SELECT a.active,coalesce(s.revision,0) revision,s.reserved,s.rotation_required,
      EXISTS(SELECT 1 FROM work_account_credentials WHERE account_id=a.id) configured,
      NOT EXISTS(SELECT 1 FROM dedicated_accounts d WHERE d.id=a.id) tracking_only,
      (SELECT count(*) FROM account_assignments WHERE account_id=a.id) owned
      FROM accounts a LEFT JOIN work_account_controls s ON s.account_id=a.id
      WHERE a.project_id=? AND a.id=? AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=a.id)`,
      p,
      b.account_id,
    );
    guard(a, 'Account unavailable.', 403);
    guard(a.revision === b.revision, 'The account changed. Refresh and try again.', 409);
    const key = b.account_id;
    let action: string = b.action;
    let employee: string | undefined;
    if (b.action === 'claim' || b.action === 'assign') {
      if (b.action === 'claim')
        guard(!admin && settings.enabled && !a.reserved, 'Claiming is unavailable.', 403);
      // Only credential-free, non-dedicated tracking accounts support the same
      // manual assignment as the account editor. Never relax employee claims.
      const share = b.action === 'assign' && b.share;
      if (share) {
        guard(await superAdmin(u, tx), 'Only the Super Admin can share an account.');
        guard(!a.reserved && !!a.owned, 'Choose an assigned account to share.', 409);
        guard(
          !(await first(
            'SELECT 1 FROM account_assignments WHERE account_id=? AND user_id=?',
            key,
            b.user_id,
          )),
          'This member already has access.',
          409,
        );
        if (a.configured && Number(a.owned) > 1)
          guard(
            await first('SELECT 1 FROM approved_shared_accounts WHERE account_id=?', key),
            'Resolve existing conflicting assignments before sharing.',
            409,
          );
      }
      const tracking = b.action === 'assign' && b.tracking_only;
      guard(
        a.active &&
          (share || !a.owned) &&
          !a.rotation_required &&
          (tracking ? a.tracking_only && !a.configured && !a.reserved : a.configured),
        'Account unavailable. Check ownership, credentials and rotation.',
        409,
      );
      employee = b.action === 'assign' ? b.user_id : u.id;
      if (b.action === 'assign' && b.add_member) {
        // Roll back membership and its audit record if the account cannot be assigned.
        const result = await assignWithinTransaction(tx, u, {
          projectId: p,
          employeeIds: [employee],
          projectRole: 'Contributor',
          requestMissingContracts: false,
        });
        const row = result.results[0];
        guard(
          row.outcome === 'assigned',
          row.outcome === 'skipped_duplicate'
            ? 'Membership changed. Refresh and select the member again.'
            : row.reason,
          409,
        );
      }
      guard(
        await first(
          `SELECT 1 FROM project_assignments m JOIN users u ON u.id=m.user_id
        WHERE m.project_id=? AND m.user_id=? AND u.active=1 AND u.role='EMPLOYEE'
          AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
          AND NOT EXISTS(SELECT 1 FROM p5_exit e WHERE e.employee=u.id)`,
          p,
          employee,
        ),
      );
      const additional = await first(
        `SELECT 1 FROM account_assignments m JOIN accounts a ON a.id=m.account_id
        WHERE a.project_id=? AND m.user_id=? LIMIT 1`,
        p,
        employee,
      );
      if (additional) {
        guard(b.action === 'assign', 'You already have a project account.', 409);
        guard(await superAdmin(u, tx), 'Only a Super Admin can assign an additional account.');
        guard(!tracking, 'Save login credentials before assigning an additional account.', 409);
      }
      if (a.reserved)
        await tx.execute(stmt('UPDATE work_account_controls SET reserved=0 WHERE account_id=?', key));
      if (
        await first(
          "SELECT 1 FROM audit_log WHERE entity='account_assignment' AND entity_id=? AND action='released'",
          key,
        )
      )
        action = b.action === 'assign' ? 'reassigned' : 'reclaimed';
      if (share) {
        action = 'shared';
        await tx.execute(
          stmt(
            'INSERT INTO shared_work_accounts(account_id,user_id,granted_by) VALUES(?,?,?)',
            key,
            employee,
            u.id,
          ),
        );
      } else
        await tx.execute(
          additional
            ? stmt(
                'INSERT INTO additional_work_accounts(account_id,user_id,granted_by) VALUES(?,?,?)',
                key,
                employee,
                u.id,
              )
            : stmt('INSERT INTO account_assignments(account_id,user_id) VALUES(?,?)', key, employee),
        );
    } else if (b.action === 'remove_member') {
      guard(await superAdmin(u, tx), 'Only the Super Admin can remove a shared member.');
      guard(Number(a.owned) > 1, 'Use Release for the last member.', 409);
      employee = b.user_id;
      const result = await tx.execute(
        stmt('DELETE FROM account_assignments WHERE account_id=? AND user_id=?', key, employee),
      );
      guard(result.rowsAffected === 1, 'This member no longer has access.', 409);
    } else if (b.action === 'release') {
      guard(Number(a.owned) <= 1 || !a.configured, 'Remove one shared member at a time.', 409);
      guard(a.owned, 'Account has no owner.', 409);
      await tx.execute(stmt('DELETE FROM account_assignments WHERE account_id=?', key));
    } else if (b.action === 'enable' || b.action === 'disable') {
      await tx.execute(stmt('UPDATE accounts SET active=? WHERE id=?', +(b.action === 'enable'), key));
    } else {
      guard(!a.owned && !a.rotation_required, 'Release the owner and complete rotation first.', 409);
      await tx.execute(
        stmt(
          `INSERT INTO work_account_controls(account_id,reserved,revision) VALUES(?,?,1)
        ON CONFLICT(account_id) DO UPDATE SET reserved=excluded.reserved,revision=revision+1`,
          key,
          +(b.action === 'reserve'),
        ),
      );
    }
    await tx.execute(audit(u, 'work_account', key, action, null, { project_id: p, user_id: employee }));
    return { saved: true };
  });
}
