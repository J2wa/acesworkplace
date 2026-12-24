import { z } from 'zod';
import { id, sha, stmt, token } from './auth';
import { day, midnight } from './core.mjs';
import { guard, type Context } from './wz-access';
import { needs } from './wz-foundation-contract';
import { callOwner, hasCareersPeer, pilot } from './p5-local';
import { dispatch, exitCompany, verifyExit } from './p5-mail';

const uuid = z.string().uuid();
const applicant = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const issue = z
  .object({
    applicant,
    role: z.string().trim().min(1).max(150),
    version: z.number().int().positive(),
    previous: uuid.nullable(),
    scope: z.string().trim().min(1).max(4000),
    rateCents: z.number().int().positive().safe(),
    currency: z.enum(['PHP', 'USD']),
    unit: z.enum(['hour', 'task', 'video hour']),
    start: z.string().date(),
    end: z.string().date(),
    expires: z.number().int().positive().safe(),
    approved: z.literal(true),
  })
  .strict();
const respondSchema = z.discriminatedUnion('decision', [
  z
    .object({
      decision: z.literal('sign'),
      offerId: uuid,
      digest: z.string().length(64),
      signature: z.string().trim().min(2).max(150),
      agree: z.literal(true),
    })
    .strict(),
  z
    .object({
      decision: z.literal('decline'),
      offerId: uuid,
    })
    .strict(),
]);
const verify = async (person: string) => {
  const r = z
    .object({ personId: applicant, available: z.number().nonnegative(), passed: z.boolean() })
    .strict()
    .parse(await callOwner({ op: 'eligibility', applicant: person }));
  guard(r.personId === person);
  return r;
};
async function issueOffer(c: Context, input: unknown) {
  guard(c.p && c.admin);
  const b = issue.parse(input);
  const row = await c.first(
    `SELECT w.*,
            EXISTS(SELECT 1 FROM wz_links l WHERE l.project_id=w.project_id) AS is_leads_linked
     FROM wz_staffing w
     JOIN projects j ON j.id=w.project_id
     WHERE w.project_id=?
       AND j.status='active'
       AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=j.id)`,
    c.p,
  );
  guard(row && b.version === row.version, 'Refresh staffing.', 409);
  const need = needs.parse(JSON.parse(String(row.needs))).find((r) => r.role === b.role);
  guard(
    need &&
      need.start <= b.start &&
      b.start <= b.end &&
      b.end <= need.end &&
      b.expires <= midnight(b.end) + 86400000 &&
      b.expires > Date.now(),
    'Check the approved dates.',
    400,
  );
  const isLeadsLinked = Number(row.is_leads_linked) === 1;
  guard(
    !(await c.first(
      `SELECT 1 FROM p5_exit WHERE employee=?
       UNION ALL
       SELECT 1 FROM p5_people p JOIN p5_exit x ON x.employee=p.employee WHERE p.person=?`,
      b.applicant,
      b.applicant,
    )),
  );
  if (isLeadsLinked) {
    const person = await verify(b.applicant);
    const reserved = await c.first(
      "SELECT coalesce(sum(hours),0) hours FROM p5_current WHERE project_id<>? AND person_id=? AND decision='sign'",
      c.p,
      b.applicant,
    );
    guard(person.passed && person.available >= Number(reserved?.hours) + need.hours);
  } else {
    const p5Person = await c.first(
      `SELECT p.person, p.employee, p.approved_by, u.active, u.role
       FROM p5_people p
       JOIN users u ON u.id=p.employee
       WHERE p.person=?
         AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)`,
      b.applicant,
    );
    const nativeUser = !p5Person
      ? await c.first(
          `SELECT id, role, active
           FROM users
           WHERE id=?
             AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=users.id)`,
          b.applicant,
        )
      : null;
    if (nativeUser) {
      guard(nativeUser.role === 'EMPLOYEE' && Number(nativeUser.active) === 1);
    } else if (hasCareersPeer()) {
      const person = await verify(b.applicant);
      const reserved = await c.first(
        "SELECT coalesce(sum(hours),0) hours FROM p5_current WHERE project_id<>? AND person_id=? AND decision='sign'",
        c.p,
        b.applicant,
      );
      guard(person.passed && person.available >= Number(reserved?.hours) + need.hours);
    } else {
      guard(
        p5Person &&
          p5Person.approved_by != null &&
          p5Person.role === 'EMPLOYEE' &&
          Number(p5Person.active) === 1,
      );
    }
  }
  const old = await c.first(
    'SELECT * FROM p5_assignments WHERE project=? AND person=?',
    c.p,
    b.applicant,
  );
  guard(
    !old?.ended && (old?.current_offer ?? null) === b.previous,
    'Refresh the current offer.',
    409,
  );
  const assignment = old?.id ?? id(),
    offerId = id();
  const version =
    Number((await c.first('SELECT count(*) n FROM p5_offers WHERE assignment=?', assignment))?.n) +
    1;
  const terms = JSON.stringify({
    scope: b.scope,
    rateCents: b.rateCents,
    currency: b.currency,
    unit: b.unit,
    start: b.start,
    end: b.end,
    expires: b.expires,
    role: b.role,
    hours: need.hours,
    qualification: need.qualificationTest,
  });
  const digest = await sha(JSON.stringify([offerId, assignment, c.p, b.applicant, version, terms]));
  if (old) {
    await remove(c, b.applicant);
    await c.tx.execute(
      stmt(
        'UPDATE p5_assignments SET role=?,current_offer=?,manager=NULL WHERE id=?',
        b.role,
        offerId,
        assignment,
      ),
    );
  } else {
    await c.tx.execute(
      stmt(
        'INSERT INTO p5_assignments VALUES(?,?,?,?,?,NULL,NULL)',
        assignment,
        b.applicant,
        c.p,
        b.role,
        offerId,
      ),
    );
  }
  await c.tx.execute(
    stmt(
      'INSERT INTO p5_offers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      offerId,
      assignment,
      version,
      b.version,
      terms,
      digest,
      c.u.id,
      Date.now(),
      b.expires,
      b.start,
      b.end,
      need.hours,
      need.qualificationTest,
    ),
  );
  await c.record('offer-approved', offerId, {
    assignment,
    version,
    projectSource: isLeadsLinked ? 'leads_linked' : 'direct',
  });
  return { assignment, offerId, version };
}
async function remove(c: Context, person: string) {
  await c.tx.execute(
    stmt(
      `DELETE FROM project_assignments WHERE project_id=?
 AND (
   user_id IN (SELECT employee FROM p5_people WHERE person=? AND approved_by IS NOT NULL)
   OR (NOT EXISTS(SELECT 1 FROM wz_links WHERE project_id=?) AND user_id=?)
 )
 AND EXISTS(SELECT 1 FROM p5_assignments WHERE project=? AND person=? AND manager IS NOT NULL)`,
      c.p,
      person,
      c.p,
      person,
      c.p,
      person,
    ),
  );
}
async function respondDirectOffer(c: Context, input: unknown) {
  guard(!c.admin && !c.p);
  const b = respondSchema.parse(input);
  guard(
    await c.first(
      `SELECT 1 FROM users u
       WHERE u.id=? AND u.role='EMPLOYEE' AND u.active=1
         AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
         AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)`,
      c.u.id,
    ),
  );
  const row = await c.first(
    `SELECT o.*, a.person, a.project, a.current_offer, a.ended,
            d.decision, d.receipt, d.signed_at,
            EXISTS(SELECT 1 FROM wz_links l WHERE l.project_id=a.project) AS is_leads_linked
     FROM p5_offers o
     JOIN p5_assignments a ON a.id=o.assignment
     LEFT JOIN p5_decisions d ON d.offer=o.id
     WHERE o.id=?
       AND (
         a.person=?
         OR EXISTS(SELECT 1 FROM p5_people p WHERE p.person=a.person AND p.employee=? AND p.approved_by IS NOT NULL)
       )`,
    b.offerId,
    c.u.id,
    c.u.id,
  );
  guard(row);
  guard(Number(row.is_leads_linked) === 0, 'Leads-linked project offers must be signed through Careers.', 403);
  if (b.decision === 'sign') {
    guard(row.digest === b.digest, 'Offer terms changed. Refresh and review again.', 409);
  }
  if (row.decision) {
    guard(row.decision === b.decision, 'Offer decision already recorded.', 409);
    return { receiptId: row.receipt, time: row.signed_at };
  }
  const now = Date.now();
  guard(!row.ended && row.current_offer === b.offerId && Number(row.expires) > now, 'Offer is no longer active.', 409);
  const receipt = id();
  const evidence =
    b.decision === 'sign'
      ? JSON.stringify({
          method: 'typed',
          signature: b.signature,
          agree: true,
          identity: 'verified Workzone session',
        })
      : null;
  await c.tx.execute(
    stmt(
      'INSERT INTO p5_decisions VALUES(?,?,?,?,?,?,?,?,?,?)',
      row.id,
      receipt,
      row.person,
      now,
      b.decision,
      evidence,
      row.digest,
      row.project,
      row.assignment,
      row.version,
    ),
  );
  await c.record(
    b.decision === 'sign' ? 'direct-offer-signed' : 'direct-offer-declined',
    b.offerId,
    { assignment: row.assignment, projectId: row.project },
  );
  return { receiptId: receipt, time: now };
}
async function activate(c: Context, input: unknown) {
  const { offerId, projectId } = z.object({ offerId: uuid, projectId: uuid }).strict().parse(input);
  guard(c.p && projectId === c.p);
  const linked = Boolean(await c.first('SELECT 1 FROM wz_links WHERE project_id=?', c.p));
  if (linked) {
    guard(!c.admin && c.manage);
  } else {
    guard(c.manage);
  }
  const f = await c.first(
    `SELECT f.* FROM p5_current f JOIN p5_tests t ON t.person=f.person_id AND t.project=f.project_id
 AND t.test=f.passed_test AND t.passed=1 JOIN p5_offers o ON o.id=f.offer
 JOIN users a ON a.id=o.approver AND a.role='ADMIN' AND a.active=1
 WHERE f.offer=? AND f.project_id=? AND f.decision='sign' AND f.employee_id IS NOT NULL
 AND f.start<=? AND f.end>=? AND f.employee_id<>?`,
    offerId,
    c.p,
    day(),
    day(),
    c.u.id,
  );
  guard(f);
  if (linked || (hasCareersPeer() && String(f.person_id) !== String(f.employee_id))) {
    const person = await verify(String(f.person_id));
    const committed = await c.first(
      "SELECT sum(hours) hours FROM p5_current WHERE person_id=? AND decision='sign'",
      f.person_id,
    );
    guard(person.passed && person.available >= Number(committed?.hours));
  } else {
    guard(
      await c.first(
        `SELECT 1 FROM users u
         WHERE u.id=? AND u.role='EMPLOYEE' AND u.active=1
           AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
           AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)
           AND NOT EXISTS(SELECT 1 FROM p5_people pp WHERE pp.employee=u.id AND (pp.approved_by IS NULL OR pp.restricted=1))`,
        f.employee_id,
      ),
    );
  }
  const existing = await c.first('SELECT 1 FROM p5_members WHERE offer=?', offerId);
  if (!existing) {
    guard(Number(f.expires) > Date.now());
    guard(
      await c.first(
        `SELECT 1 FROM wz_staffing w,json_each(w.needs) n WHERE w.project_id=?
      AND json_extract(n.value,'$.role')=? AND json_extract(n.value,'$.qualificationTest')=?`,
        c.p,
        f.role,
        f.passed_test,
      ),
    );
    guard(
      !(await c.first(
        'SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?',
        c.p,
        f.employee_id,
      )),
    );
    await c.tx.execute(
      stmt('UPDATE p5_assignments SET manager=? WHERE id=?', c.u.id, f.assignment),
    );
    guard(await c.first('SELECT 1 FROM p5_eligible WHERE offer=?', offerId));
    await c.tx.batch([
      stmt('INSERT INTO project_assignments VALUES(?,?)', c.p, f.employee_id),
      stmt(
        "INSERT INTO wz_roles(project_id,user_id,role,can_approve) VALUES(?,?,'Contributor',0)",
        c.p,
        f.employee_id,
      ),
      stmt('UPDATE p5_people SET restricted=0 WHERE person=?', f.person_id),
    ]);
    await c.record('activated', offerId, { assignment: f.assignment });
  }
  return { employeeId: f.employee_id };
}
export async function workforce(c: Context, action: string, input: unknown) {
  guard(pilot(), 'Feature disabled.', 404);
  if (action !== 'p5.exit' && action !== 'p5.retry') {
    guard(
      await c.first("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='p5_membership'"),
      'Workforce enforcement triggers are not installed.',
      503,
    );
  }
  switch (action) {
    case 'p5.linkCode': {
      guard(!c.admin && !c.p);
      z.object({}).strict().parse(input);
      const code = token();
      await c.tx.execute(
        stmt(
          'INSERT OR REPLACE INTO p5_codes VALUES(?,?,?)',
          await sha(code),
          c.u.id,
          Date.now() + 300000,
        ),
      );
      return { code };
    }
    case 'p5.rejectLink': {
      guard(c.admin && !c.p);
      const b = z
        .object({ applicant, employeeId: uuid, confirmed: z.literal(true) })
        .strict()
        .parse(input);
      guard(
        (
          await c.tx.execute(
            stmt(
              'DELETE FROM p5_people WHERE person=? AND employee=? AND approved_by IS NULL',
              b.applicant,
              b.employeeId,
            ),
          )
        ).rowsAffected,
      );
      await c.record('link-rejected', b.employeeId, { applicant: b.applicant });
      return { rejected: true };
    }
    case 'p5.verify': {
      guard(c.admin && !c.p);
      const b = z
        .object({ applicant, employeeId: uuid, confirmed: z.literal(true) })
        .strict()
        .parse(input);
      await verify(b.applicant);
      guard(
        (
          await c.tx.execute(
            stmt(
              `UPDATE p5_people SET approved_by=? WHERE person=? AND employee=? AND approved_by IS NULL
 AND employee IN(SELECT id FROM users WHERE active=1 AND role='EMPLOYEE')`,
              c.u.id,
              b.applicant,
              b.employeeId,
            ),
          )
        ).rowsAffected,
      );
      await c.record('employee-verified', b.employeeId, { applicant: b.applicant });
      return { verified: true };
    }
    case 'p5.issue':
      return issueOffer(c, input);
    case 'p5.respond':
      return respondDirectOffer(c, input);
    case 'p5.qualify': {
      guard(c.p && c.manage);
      const b = z
        .object({ applicant, test: z.string().min(1).max(150), passed: z.boolean() })
        .strict()
        .parse(input);
      const linked = Boolean(await c.first('SELECT 1 FROM wz_links WHERE project_id=?', c.p));
      const inCurrent = Boolean(
        await c.first(
          'SELECT 1 FROM p5_current WHERE project_id=? AND person_id=? AND passed_test=?',
          c.p,
          b.applicant,
          b.test,
        ),
      );
      if (!inCurrent) {
        guard(!linked);
        guard(
          await c.first(
            `SELECT 1 FROM wz_staffing w, json_each(w.needs) n
             WHERE w.project_id=? AND json_extract(n.value,'$.qualificationTest')=?`,
            c.p,
            b.test,
          ),
        );
        guard(
          await c.first(
            `SELECT 1 FROM users u
             WHERE u.role='EMPLOYEE' AND u.active=1
               AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
               AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)
               AND (
                 u.id=?
                 OR EXISTS(SELECT 1 FROM p5_people p WHERE p.person=? AND p.employee=u.id AND p.approved_by IS NOT NULL)
               )`,
            b.applicant,
            b.applicant,
          ),
        );
      }
      await c.tx.execute(
        stmt(
          'INSERT OR REPLACE INTO p5_tests VALUES(?,?,?,?,?)',
          b.applicant,
          c.p,
          b.test,
          c.u.id,
          +b.passed,
        ),
      );
      if (!b.passed) {
        await remove(c, b.applicant);
        if (!linked) {
          const emp = await c.first(
            `SELECT u.id FROM users u
             WHERE u.id=?
                OR EXISTS(SELECT 1 FROM p5_people p WHERE p.person=? AND p.employee=u.id AND p.approved_by IS NOT NULL)
             LIMIT 1`,
            b.applicant,
            b.applicant,
          );
          if (emp?.id) {
            const stillQualified = await c.first(
              `SELECT 1 FROM wz_staffing w, json_each(w.needs) n
               JOIN p5_tests pt ON pt.project=w.project_id
                 AND pt.test=json_extract(n.value,'$.qualificationTest')
                 AND pt.passed=1
                 AND (pt.person=? OR pt.person IN (SELECT person FROM p5_people WHERE employee=? AND approved_by IS NOT NULL))
               WHERE w.project_id=? LIMIT 1`,
              emp.id,
              emp.id,
              c.p,
            );
            if (!stillQualified) {
              await c.tx.execute(
                stmt(
                  'DELETE FROM project_assignments WHERE project_id=? AND user_id=?',
                  c.p,
                  emp.id,
                ),
              );
            }
          }
        }
      }
      await c.record('qualification', c.p, { applicant: b.applicant, passed: b.passed });
      return { saved: true };
    }
    case 'p5.activate':
      return activate(c, input);
    case 'p5.end': {
      guard(c.p && c.manage);
      const b = z
        .object({ assignment: uuid, confirmed: z.literal(true) })
        .strict()
        .parse(input);
      const a = await c.first(
        'SELECT * FROM p5_assignments WHERE project=? AND id=?',
        c.p,
        b.assignment,
      );
      guard(a);
      const linked = Boolean(await c.first('SELECT 1 FROM wz_links WHERE project_id=?', c.p));
      await remove(c, String(a.person));
      await c.tx.execute(
        stmt(
          'UPDATE p5_assignments SET ended=coalesce(ended,?),manager=NULL WHERE id=?',
          Date.now(),
          a.id,
        ),
      );
      const personLink =
        (await c.first(
          'SELECT employee FROM p5_people WHERE person=? AND approved_by IS NOT NULL',
          String(a.person),
        )) ??
        (!linked
          ? await c.first('SELECT id AS employee FROM users WHERE id=?', String(a.person))
          : undefined);
      await c.record('assignment-ended', b.assignment, { projectId: c.p });
      return {
        ended: true,
        ...(personLink?.employee
          ? {
              _notifyRemoved: {
                actorId: c.u.id,
                employeeId: String(personLink.employee),
                projectId: c.p,
              },
            }
          : {}),
      };
    }
    case 'p5.dispatch':
      return dispatch(c, input);
    case 'p5.exit':
      return exitCompany(c, input);
    case 'p5.retry':
      return verifyExit(c, input);
    default:
      guard(false, 'Unknown operation.', 404);
  }
}
