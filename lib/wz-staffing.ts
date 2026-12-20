import { pilot } from './p5-local';
import { z } from 'zod';
import { stmt } from './auth';
import { guard, type Context } from './wz-access';
import { needs, type Coverage } from './wz-foundation-contract';

const staffingEdit = z
  .object({
    version: z.number().int().nonnegative(),
    staffing: needs,
  })
  .strict();

export async function saveStaffing(c: Context, input: unknown) {
  guard(c.p && c.manage);
  const b = staffingEdit.parse(input);
  const previous = await c.first('SELECT version FROM wz_staffing WHERE project_id=?', c.p);
  guard((previous?.version ?? 0) === b.version, 'Staffing changed. Refresh before editing.', 409);
  await c.tx.execute(
    stmt(
      'INSERT OR REPLACE INTO wz_staffing VALUES(?,?,?)',
      c.p,
      b.version + 1,
      JSON.stringify(b.staffing),
    ),
  );
  await c.record('staffing', c.p, { version: b.version + 1 });
  return { version: b.version + 1 };
}

// Mirrors the employee password and general-contract requirements inside this transaction.
export const onboarded = `u.active=1 AND u.role='EMPLOYEE'
  AND (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)
  AND NOT EXISTS(SELECT 1 FROM user_onboarding o WHERE o.user_id=u.id AND o.require_password_change=1)
  AND NOT EXISTS(SELECT 1 FROM contract_templates t WHERE NOT EXISTS(
    SELECT 1 FROM contract_assignments a JOIN contract_signatures s ON s.assignment_id=a.id
    WHERE a.template_id=t.id AND a.user_id=u.id))`;

// Read current owner state when the workforce pilot is active. A stale active claim cannot supply membership or a reading receipt.
async function fixtureStates(c: Context) {
  const now = Date.now();
  return c.rows(
    `SELECT f.role, f.person_id, f.employee_id, f.stage, f.passed_test,
    EXISTS(SELECT 1 FROM project_assignments a JOIN users u ON u.id=a.user_id
      WHERE a.project_id=f.project_id AND u.id=f.employee_id AND u.active=1
      AND u.role='EMPLOYEE' AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)) member,
    EXISTS(SELECT 1 FROM users u WHERE u.id=f.employee_id AND ${onboarded})
    AND NOT EXISTS(SELECT 1 FROM wz_posts n
      WHERE n.scope IN ('',f.project_id) AND n.kind='Guideline' AND n.required=1
      AND n.publish<=? AND (n.expires IS NULL OR n.expires>?)
      AND NOT EXISTS(SELECT 1 FROM wz_posts v WHERE v.family=n.family AND v.revision>n.revision AND v.publish<=?)
      AND NOT EXISTS(SELECT 1 FROM wz_receipts r WHERE r.post_id=n.id AND r.user_id=f.employee_id AND r.ack IS NOT NULL)
    ) cleared FROM ${pilot() ? 'p5_current' : 'fixture_assignments'} f WHERE f.project_id=?`,
    now,
    now,
    now,
    c.p,
  );
}

export async function staffing(c: Context) {
  guard(c.p && c.manage);
  const row = await c.first('SELECT * FROM wz_staffing WHERE project_id=?', c.p);
  const requests = needs.parse(JSON.parse(String(row?.needs ?? '[]')));
  const states = await fixtureStates(c);
  const links = new Map(
    states.filter((s) => s.employee_id).map((s) => [s.person_id, s.employee_id]),
  );
  const stages = ['pending', 'signed', 'awaiting', 'ready'] as const;
  const coverage = requests.map((request): Coverage => {
    const people = new Map<string, number>();
    for (const s of states) {
      if (String(s.role).toLowerCase() !== request.role.toLowerCase()) continue;
      const key = String(links.get(s.person_id) || s.person_id);
      // Highest lifecycle stage wins. Conflicting active clearance fails closed.
      const rank =
        s.stage === 'pending'
          ? 0
          : s.stage === 'signed'
            ? 1
            : !s.member
              ? 4
              : s.cleared && s.passed_test === request.qualificationTest
                ? 3
                : 2;
      const prior = people.get(key) ?? -1;
      people.set(
        key,
        prior === 4 || rank === 4
          ? 4
          : prior >= 2 && rank >= 2
            ? Math.min(prior, rank)
            : Math.max(prior, rank),
      );
    }
    const counts = { pending: 0, signed: 0, awaiting: 0, ready: 0 };
    for (const rank of people.values()) if (rank < stages.length) counts[stages[rank]]++;
    return { ...request, ...counts, gap: Math.max(0, request.seats - counts.ready) };
  });
  return { version: Number(row?.version ?? 0), coverage };
}
