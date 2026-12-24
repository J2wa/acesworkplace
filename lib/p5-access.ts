import { fail, one, stmt } from './auth';
import { pilot } from './p5-local';

export async function workforceAccess(
  user: { role: string; id: string },
  path: string,
  req: Request,
) {
  if (!pilot()) return;
  // The admin project endpoint saves settings only under workforce enforcement.
  // Do not reconcile (or otherwise mutate) memberships as a side effect of a settings save.
  if (
    (path === 'projects' && req.method === 'POST') ||
    path === 'projects/direct-assignment' ||
    path === 'projects/direct-assignment/remove' ||
    path === 'projects/direct-assignment/role'
  ) {
    if (user.role !== 'ADMIN') fail('Administrator access required.', 403);
    return;
  }
  // Expired or no longer eligible assignments lose their access before serving snapshots.
  await stmt(`DELETE FROM project_assignments AS m WHERE EXISTS(
 SELECT 1 FROM p5_assignments a LEFT JOIN p5_people p ON p.person=a.person AND p.approved_by IS NOT NULL
 WHERE a.project=m.project_id AND a.manager IS NOT NULL
 AND (
   p.employee=m.user_id
   OR (NOT EXISTS(SELECT 1 FROM wz_links l WHERE l.project_id=a.project) AND a.person=m.user_id)
 )
 AND NOT EXISTS(SELECT 1 FROM p5_eligible f WHERE f.assignment=a.id))`).run();
  if (['users/bulk', 'users', 'auth/setup'].includes(path) && req.method === 'POST')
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
