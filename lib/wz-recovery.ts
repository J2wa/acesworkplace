import { pilot } from './p5-local';
import { queue } from './p5-mail';
import { z } from 'zod';
import { stmt } from './auth';
import { guard, type Context } from './wz-access';
import { localFoundation } from './wz-handoff';
import { onboarded } from './wz-staffing';
import { publication } from './wz-read';

const switches = {
  mailbox: 'WZ_MAILBOX_LOCAL',
  publication: 'WZ_NOTIFY_LOCAL',
  revoke: 'WZ_REVOKE_LOCAL',
};
const review = z
  .object({
    kind: z.enum(['mailbox', 'publication', 'revoke']),
    subjectId: z.string().uuid(),
    confirmed: z.literal(true),
  })
  .strict();

// A review records intent. Dispatch is a separate admin step.
export async function reviewRequest(c: Context, input: unknown) {
  guard(c.admin);
  const { kind, subjectId } = review.parse(input);
  guard(!c.p || kind === 'publication');
  if (kind === 'publication') {
    await publication(c, subjectId);
    guard(await c.first("SELECT 1 FROM wz_posts WHERE id=? AND kind='Announcement'", subjectId));
  } else if (kind === 'mailbox') {
    guard(await c.first(`SELECT 1 FROM users u WHERE u.id=? AND ${onboarded}`, subjectId));
  } else {
    guard(
      await c.first("SELECT 1 FROM users WHERE id=? AND active=0 AND role='EMPLOYEE'", subjectId),
    );
  }
  const retryKey = [kind, c.p || 'company', subjectId].join(':');
  const result =
    process.env[switches[kind]] === '1'
      ? pilot() && kind !== 'revoke'
        ? 'awaiting simulation'
        : 'adapter unavailable'
      : 'disabled';
  await c.tx.execute(
    stmt(
      `INSERT INTO wz_recovery VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(retry_key) DO UPDATE SET result=excluded.result`,
      retryKey,
      kind,
      c.p,
      subjectId,
      c.u.id,
      Date.now(),
      result,
    ),
  );
  if (pilot()) await queue(c, retryKey, kind, subjectId);
  await c.record('integration-review', subjectId, { kind, result });
  return { retryKey, result };
}

export async function recovery(c: Context) {
  guard(c.admin);
  return c.rows(
    `SELECT kind,subject AS subjectId,owner,created,result,
    CASE WHEN kind='revoke' THEN 'Verify exit and revoke manually'
         WHEN kind='mailbox' THEN 'Verify employee and mailbox eligibility'
         ELSE 'Recheck publication and recipients' END AS next
    FROM wz_recovery WHERE scope=? ORDER BY created`,
    c.p,
  );
}

const envelope = z
  .object({
    version: z.literal(1),
    id: z.string().uuid(),
    source: z.enum(['leads', 'careers', 'mail', 'workzone']),
    type: z
      .string()
      .regex(/^[a-z]+\.[a-z]+$/)
      .max(48),
    recordIds: z.array(z.string().uuid()).min(1).max(4),
    sequence: z.number().int().positive().safe(),
    time: z.string().datetime(),
  })
  .strict();
type Event = z.infer<typeof envelope>;

// Internal only. The authenticated receiver pins source, type and ordered record IDs.
// Owner refresh applies a current snapshot in the same transaction, never grants from an event.
export async function reconcile(
  c: Context,
  pinned: Pick<Event, 'source' | 'type' | 'recordIds'>,
  input: unknown,
  refresh: (context: Context, event: Event) => Promise<number | null>,
) {
  return reconcileOwner(c, pinned, input, (ev) => refresh(c, ev));
}

// Narrow service context for the local authenticated receiver, without a synthetic staff actor.
export async function reconcileOwner(
  c: Pick<Context, 'tx' | 'first'>,
  pinned: Pick<Event, 'source' | 'type' | 'recordIds'>,
  input: unknown,
  refresh: (event: Event) => Promise<number | null>,
) {
  guard(localFoundation());
  const e = envelope.parse(input);
  guard(
    e.source === pinned.source &&
      e.type === pinned.type &&
      JSON.stringify(e.recordIds) === JSON.stringify(pinned.recordIds),
  );
  const stream = [e.source, e.type, ...e.recordIds].join(':');
  if (await c.first('SELECT 1 FROM wz_inbox_ids WHERE source=? AND event_id=?', e.source, e.id))
    return 'duplicate';
  const cursor = Number(
    (await c.first('SELECT sequence FROM wz_cursors WHERE stream=?', stream))?.sequence ?? 0,
  );
  if (e.sequence <= cursor) return 'stale';
  const current = await refresh(e);
  guard(
    current !== null && Number.isSafeInteger(current) && current >= e.sequence,
    'Owner state unavailable.',
    503,
  );
  await c.tx.batch([
    stmt('INSERT INTO wz_inbox_ids VALUES(?,?)', e.source, e.id),
    stmt('INSERT OR REPLACE INTO wz_cursors VALUES(?,?)', stream, current),
  ]);
  return e.sequence > cursor + 1 ? 'refetched' : 'applied';
}
