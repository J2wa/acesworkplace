import { z } from 'zod';
import { id, sha, stmt } from '@/lib/auth';
import { reconcileOwner } from '@/lib/wz-recovery';
import { transaction } from '@/lib/wz-access';
import { callOwner, check, denied, receive, reply } from '@/lib/p5-local';

const actor = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const commands = z.discriminatedUnion('op', [
  z.object({ op: z.literal('availability'), ref: z.string().uuid(), event: z.unknown() }).strict(),
  z.object({ op: z.literal('commitments'), actor, applicant: actor }).strict(),
  z.object({ op: z.literal('mine'), actor }).strict(),
  z.object({ op: z.literal('link'), actor, code: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z
    .object({
      op: z.literal('sign'),
      actor,
      offerId: z.string().uuid(),
      digest: z.string().length(64),
      signature: z.string().trim().min(2).max(150),
      agree: z.literal(true),
    })
    .strict(),
  z.object({ op: z.literal('decline'), actor, offerId: z.string().uuid() }).strict(),
]);
export async function POST(req: Request) {
  try {
    const b = commands.parse(
      await receive(
        req,
        async (nonce, at) =>
          !!(await stmt('INSERT OR IGNORE INTO p5_nonces VALUES(?,?)', nonce, at).run())
            .rowsAffected,
      ),
    );
    if (b.op === 'availability') {
      const status = await transaction(true, async (tx) => {
        const first = async (sql: string, ...args: unknown[]) =>
          (await tx.execute(stmt(sql, ...args))).rows[0];
        return reconcileOwner(
          { tx, first },
          { source: 'careers', type: 'availability.changed', recordIds: [b.ref] },
          b.event,
          async () => {
            const snapshot = z
              .object({
                sequence: z.number().int().positive(),
                matching: z.union([z.literal(0), z.literal(1)]),
              })
              .strict()
              .parse(await callOwner({ op: 'availability', ref: b.ref }));
            await tx.execute(
              stmt(
                'INSERT OR REPLACE INTO p5_profile_status VALUES(?,?)',
                b.ref,
                snapshot.matching,
              ),
            );
            return snapshot.sequence;
          },
        );
      });
      return reply({ status });
    }
    if (b.op === 'commitments') {
      check((await callOwner({ op: 'recruiter', actor: b.actor })).authorized === true);
      return reply(
        await stmt(
          "SELECT coalesce(sum(hours),0) hours FROM p5_current WHERE person_id=? AND decision='sign'",
          b.applicant,
        ).first(),
      );
    }
    const person = await callOwner({ op: 'eligibility', applicant: b.actor });
    check(person.personId === b.actor);
    const result = await transaction(b.op !== 'mine', async (tx) => {
      const rows = async (sql: string, ...args: unknown[]) =>
        (await tx.execute(stmt(sql, ...args))).rows;
      const now = Date.now();
      if (b.op === 'link') {
        const user = (
          await rows(
            `DELETE FROM p5_codes WHERE digest=? AND expires>? AND employee IN
 (SELECT id FROM users WHERE active=1 AND role='EMPLOYEE') RETURNING employee`,
            await sha(b.code),
            now,
          )
        )[0];
        check(user);
        check(
          !(
            await rows(
              'SELECT 1 FROM p5_people WHERE person=? OR employee=?',
              b.actor,
              user.employee,
            )
          )[0],
          409,
        );
        await rows(
          `INSERT INTO p5_people SELECT ?,?,NULL,NOT EXISTS(SELECT 1 FROM project_assignments WHERE user_id=?)`,
          b.actor,
          user.employee,
          user.employee,
        );
        return { linked: false, state: 'awaiting admin verification' };
      }
      if (b.op === 'mine') {
        const offers = await rows(
          `SELECT o.id offerId,p.name project,o.digest,o.version,o.terms,
 coalesce(d.decision,CASE WHEN o.expires<=? THEN 'expired' ELSE 'pending' END) stage
 FROM p5_assignments a JOIN projects p ON p.id=a.project JOIN p5_offers o ON o.id=a.current_offer
 LEFT JOIN p5_decisions d ON d.offer=o.id WHERE a.person=? AND a.ended IS NULL`,
          now,
          b.actor,
        );
        return { offers: offers.map((o) => ({ ...o, terms: JSON.parse(String(o.terms)) })) };
      }
      const row = (
        await rows(
          `SELECT o.*,a.person,a.project,a.current_offer,a.ended,d.decision,d.receipt,d.signed_at
 FROM p5_offers o JOIN p5_assignments a ON a.id=o.assignment LEFT JOIN p5_decisions d ON d.offer=o.id
 WHERE o.id=? AND a.person=?`,
          b.offerId,
          b.actor,
        )
      )[0];
      check(row);
      if (b.op === 'sign') check(row.digest === b.digest, 409);
      if (row.decision) {
        check(row.decision === b.op, 409);
        return { receiptId: row.receipt, time: row.signed_at };
      }
      check(!row.ended && row.current_offer === b.offerId && Number(row.expires) > now, 409);
      const receipt = id();
      const evidence =
        b.op === 'sign'
          ? JSON.stringify({
              method: 'typed',
              signature: b.signature,
              agree: true,
              identity: 'verified Careers session',
            })
          : null;
      await rows(
        'INSERT INTO p5_decisions VALUES(?,?,?,?,?,?,?,?,?,?)',
        row.id,
        receipt,
        b.actor,
        now,
        b.op,
        evidence,
        row.digest,
        row.project,
        row.assignment,
        row.version,
      );
      return { receiptId: receipt, time: now };
    });
    return reply(result);
  } catch (e) {
    return denied(e);
  }
}
