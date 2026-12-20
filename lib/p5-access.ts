import { fail, one, stmt } from './auth';
import { pilot } from './p5-local';

export async function workforceAccess(
  user: { role: string; id: string },
  path: string,
  req: Request,
) {
  if (!pilot()) return;
  // Expired or no longer eligible assignments lose their access before serving snapshots.
  await stmt(`DELETE FROM project_assignments AS m WHERE EXISTS(
 SELECT 1 FROM p5_assignments a JOIN p5_people p ON p.person=a.person AND p.approved_by IS NOT NULL
 WHERE a.project=m.project_id AND p.employee=m.user_id AND a.manager IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM p5_eligible f WHERE f.assignment=a.id))`).run();
  if (['users/bulk', 'projects', 'users', 'auth/setup'].includes(path) && req.method === 'POST')
    fail('Use the workforce approval flow.', 403);
  if (
    user.role !== 'EMPLOYEE' ||
    path === 'auth/password' ||
    path === 'contracts' ||
    path.startsWith('contracts/')
  )
    return;
  if (path === 'zone' && new URL(req.url).searchParams.get('action') === 'p5.linkCode') return;
  if (await one('SELECT 1 FROM p5_people WHERE employee=? AND restricted=1', user.id))
    fail('Onboarding only. Await manager activation.', 403);
}
