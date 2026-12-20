import { workforce } from './p5-workforce';
import { pilot } from './p5-local';
import { verifyExit } from './p5-mail';
import { z } from 'zod';
import { context, guard, transaction, type Context, type Actor } from './wz-access';
import { createLinked, linkedStatus, localFoundation } from './wz-handoff';
import { staffing, saveStaffing } from './wz-staffing';
import { recovery, reviewRequest } from './wz-recovery';

// Serialize short writes within the local process. The transaction and unique handoff
// key remain authoritative after a restart or when another process holds the file.
let tail = Promise.resolve();
export async function foundationAction(
  req: Request,
  actor: Actor,
  project: string,
  action: string,
) {
  guard(localFoundation(), 'Feature disabled.', 404);
  guard(req.method === 'POST', 'POST required.', 405);
  const input = await req.json().catch(() => null);
  const run = () =>
    transaction(action !== 'p2.status', async (tx) => {
      const c = await context(tx, actor, project);
      guard(
        !(await c.first(
          "SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=?",
          actor.id,
        )),
      );
      if (action.startsWith('p5.')) return workforce(c, action, input);
      switch (action) {
        case 'p2.appoint':
          return createLinked(c, input, true);
        case 'p2.create':
          return createLinked(c, input, false);
        case 'p2.status':
          return linkedStatus(c, input);
        case 'p2.staffing':
          return saveStaffing(c, input);
        case 'p2.review':
          return reviewRequest(c, input);
        default:
          return guard(false, 'Unknown operation.', 404);
      }
    });
  const result = tail.then(run);
  tail = result.then(
    () => {},
    () => {},
  );
  try {
    let data = await result;
    if (action === 'p5.exit' && data && 'exitId' in data) {
      const decision = data;
      data = await transaction(true, async (tx) =>
        verifyExit(await context(tx, actor, ''), decision),
      );
    }
    return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    // Never echo malformed terms, SQL errors, unknown keys or adapter messages.
    if (error instanceof z.ZodError)
      return Response.json({ error: 'Check required fields and formats.' }, { status: 400 });
    if (error instanceof Error && 'status' in error) throw error;
    return Response.json(
      { error: 'Owner or local store unavailable. Retry with the same key.' },
      { status: 503 },
    );
  }
}

export async function foundationPage(c: Context, view: string | null) {
  if (!localFoundation()) return {};
  if (c.p && view === 'quality' && (c.review || c.lead)) {
    const metrics = await c.first(
      `SELECT json_extract(terms,'$.volume') volume,
      json_extract(terms,'$.unit') unit,accepted_audio_seconds audioSeconds,
      (SELECT COUNT(*) FROM task_entries t WHERE t.project_id=l.project_id AND EXISTS(
        SELECT 1 FROM wz_reviews r WHERE r.task_id=t.id AND r.version=t.version
        AND r.decision='Approve')) qaApproved
      FROM wz_links l WHERE l.project_id=?`,
      c.p,
    );
    return metrics ? { metrics } : {};
  }
  const team = c.p && view === 'team';
  return {
    ...(pilot()
      ? {
          workforce: true,
          ...(team && c.manage
            ? {
                assignments: await c.rows(
                  `SELECT a.id,a.person,a.role,a.current_offer offer,f.stage,f.passed_test,a.ended
        FROM p5_assignments a LEFT JOIN p5_current f ON f.assignment=a.id WHERE a.project=?`,
                  c.p,
                ),
              }
            : {}),
          ...(!c.p && c.admin && view === 'Directory'
            ? {
                pendingLinks: await c.rows(
                  'SELECT person,employee FROM p5_people WHERE approved_by IS NULL',
                ),
                revocations: await c.rows('SELECT * FROM p5_revocations'),
              }
            : {}),
        }
      : {}),
    ...(team && c.manage ? { staffing: await staffing(c) } : {}),
    ...(c.admin && (team || (!c.p && view === 'Directory')) ? { recovery: await recovery(c) } : {}),
  };
}
