import { z } from 'zod';
import { id, sha, stmt, token } from './auth';
import { day, midnight } from './core.mjs';
import { guard, type Context } from './wz-access';
import { needs } from './wz-foundation-contract';
import { callOwner, pilot } from './p5-local';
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
    "SELECT w.* FROM wz_staffing w JOIN wz_links l USING(project_id) JOIN projects j ON j.id=w.project_id WHERE w.project_id=? AND j.status='active'",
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
  const person = await verify(b.applicant);
  const reserved = await c.first(
    "SELECT coalesce(sum(hours),0) hours FROM p5_current WHERE project_id<>? AND person_id=? AND decision='sign'",
    c.p,
    b.applicant,
  );
  guard(person.passed && person.available >= Number(reserved?.hours) + need.hours);
  guard(
    !(await c.first(
      'SELECT 1 FROM p5_people p JOIN p5_exit x ON x.employee=p.employee WHERE p.person=?',
      b.applicant,
    )),
  );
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
  await c.record('offer-approved', offerId, { assignment, version });
  return { assignment, offerId, version };
}
async function remove(c: Context, person: string) {
  await c.tx.execute(
    stmt(
      `DELETE FROM project_assignments WHERE project_id=? AND user_id IN
 (SELECT employee FROM p5_people WHERE person=? AND approved_by IS NOT NULL)
 AND EXISTS(SELECT 1 FROM p5_assignments WHERE project=? AND person=? AND manager IS NOT NULL)`,
      c.p,
      person,
      c.p,
      person,
    ),
  );
}
async function activate(c: Context, input: unknown) {
  const { offerId, projectId } = z.object({ offerId: uuid, projectId: uuid }).strict().parse(input);
  guard(c.p && projectId === c.p && !c.admin && c.manage);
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
  const person = await verify(String(f.person_id));
  const committed = await c.first(
    "SELECT sum(hours) hours FROM p5_current WHERE person_id=? AND decision='sign'",
    f.person_id,
  );
  guard(person.passed && person.available >= Number(committed?.hours));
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
    case 'p5.qualify': {
      guard(c.p && c.manage);
      const b = z
        .object({ applicant, test: z.string().min(1).max(150), passed: z.boolean() })
        .strict()
        .parse(input);
      guard(
        await c.first(
          'SELECT 1 FROM p5_current WHERE project_id=? AND person_id=? AND passed_test=?',
          c.p,
          b.applicant,
          b.test,
        ),
      );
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
      if (!b.passed) await remove(c, b.applicant);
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
      await remove(c, String(a.person));
      await c.tx.execute(
        stmt(
          'UPDATE p5_assignments SET ended=coalesce(ended,?),manager=NULL WHERE id=?',
          Date.now(),
          a.id,
        ),
      );
      const personLink = await c.first(
        'SELECT employee FROM p5_people WHERE person=? AND approved_by IS NOT NULL',
        String(a.person),
      );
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
