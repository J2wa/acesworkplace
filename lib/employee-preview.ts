import { z } from 'zod';
import { all, audit, cookie, fail, one, sha, stmt } from './auth';
import { day } from './core.mjs';
import { getClient } from './database';
import { isEmployeePreviewEnabled } from './feature-flags';
import { ensureUnifiedSchema } from './unified-schema';
import { computeProfileCompletion } from './profile';
import { type Actor, superAdmin } from './wz-access';

export type PreviewContext = {
  mode: 'generic' | 'employee';
  sessionTokenHash: string;
  realAdmin: Actor;
  effectiveUser: Actor & { name: string; active: number };
};

export async function getActivePreview(req: Request, realUser: Actor): Promise<PreviewContext | null> {
  if (!isEmployeePreviewEnabled()) return null;
  if (!(await superAdmin(realUser))) return null;
  const raw = cookie(req, 'aces_session');
  if (!raw) return null;
  await ensureUnifiedSchema();
  const sessionTokenHash = await sha(raw);
  const now = Date.now();
  const row = await one(
    `SELECT session_token_hash, super_admin_id, mode, target_user_id, expires_at
     FROM wz_preview_sessions
     WHERE session_token_hash = ? AND super_admin_id = ? AND expires_at > ?
     LIMIT 1`,
    sessionTokenHash,
    realUser.id,
    now,
  );
  if (!row) return null;

  if (String(row.mode) === 'generic') {
    return {
      mode: 'generic',
      sessionTokenHash,
      realAdmin: realUser,
      effectiveUser: {
        id: 'preview-synthetic-employee',
        name: 'Sample Employee (Synthetic)',
        email: 'employee.preview@synthetic.local',
        role: 'EMPLOYEE',
        active: 1,
      },
    };
  }

  if (!row.target_user_id) return null;
  const target = await one(
    `SELECT id, name, email, role, active
     FROM users
     WHERE id = ? AND role = 'EMPLOYEE'
       AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=users.id)
     LIMIT 1`,
    row.target_user_id,
  );
  if (!target) return null;

  return {
    mode: 'employee',
    sessionTokenHash,
    realAdmin: realUser,
    effectiveUser: {
      id: String(target.id),
      name: String(target.name),
      email: String(target.email),
      role: 'EMPLOYEE',
      active: Number(target.active),
    },
  };
}

export async function listPreviewEmployees(realUser: Actor) {
  if (!isEmployeePreviewEnabled()) fail('This feature is not enabled.', 404);
  if (!(await superAdmin(realUser))) fail('Super administrator access required.', 403);
  const rows = await all(
    `SELECT u.id, u.name, u.email, u.active, coalesce(s.department, '') AS department
     FROM users u
     LEFT JOIN wz_staff s ON s.user_id = u.id
     WHERE u.role = 'EMPLOYEE'
       AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)
     ORDER BY u.active DESC, u.name ASC`,
  );
  return {
    employees: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      email: String(r.email),
      active: Number(r.active) === 1,
      department: String(r.department || ''),
    })),
  };
}

const enterPreviewSchema = z
  .object({
    mode: z.enum(['generic', 'employee']),
    targetUserId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export async function enterPreview(req: Request, realUser: Actor, rawInput: unknown) {
  if (!isEmployeePreviewEnabled()) fail('This feature is not enabled.', 404);
  if (!(await superAdmin(realUser))) fail('Super administrator access required.', 403);
  const raw = cookie(req, 'aces_session');
  if (!raw) fail('Your session has expired. Please sign in.', 401);
  const b = enterPreviewSchema.parse(rawInput);
  await ensureUnifiedSchema();

  let targetUserId: string | null = null;
  let targetSummary = {
    id: 'preview-synthetic-employee',
    name: 'Sample Employee (Synthetic)',
    email: 'employee.preview@synthetic.local',
    role: 'EMPLOYEE',
  };

  if (b.mode === 'employee') {
    if (!b.targetUserId) fail('Select an employee to preview.', 400);
    const target = await one(
      `SELECT id, name, email, role FROM users
       WHERE id = ? AND role = 'EMPLOYEE'
         AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=users.id)
       LIMIT 1`,
      b.targetUserId,
    );
    if (!target) fail('Selected employee was not found.', 404);
    targetUserId = String(target.id);
    targetSummary = {
      id: String(target.id),
      name: String(target.name),
      email: String(target.email),
      role: 'EMPLOYEE',
    };
  }

  const sessionTokenHash = await sha(raw);
  const now = Date.now();
  await getClient().batch(
    [
      stmt(
        `INSERT INTO wz_preview_sessions(session_token_hash, super_admin_id, mode, target_user_id, started_at, expires_at)
         VALUES(?,?,?,?,?,?)
         ON CONFLICT(session_token_hash) DO UPDATE SET
           mode=excluded.mode,
           target_user_id=excluded.target_user_id,
           started_at=excluded.started_at,
           expires_at=excluded.expires_at`,
        sessionTokenHash,
        realUser.id,
        b.mode,
        targetUserId,
        now,
        now + 2 * 60 * 60 * 1000,
      ),
      audit(realUser, 'employee_preview', targetSummary.id, 'preview_entered', null, {
        mode: b.mode,
        targetUserId,
        realAdminId: realUser.id,
      }),
    ],
    'write',
  );

  return {
    active: true,
    mode: b.mode,
    targetUser: targetSummary,
    realAdmin: { id: realUser.id, email: realUser.email },
  };
}

export async function exitPreview(req: Request, realUser: Actor) {
  if (!isEmployeePreviewEnabled()) fail('This feature is not enabled.', 404);
  if (!(await superAdmin(realUser))) fail('Super administrator access required.', 403);
  const raw = cookie(req, 'aces_session');
  if (!raw) fail('Your session has expired. Please sign in.', 401);
  await ensureUnifiedSchema();
  const sessionTokenHash = await sha(raw);
  const existing = await one(
    'SELECT mode, target_user_id FROM wz_preview_sessions WHERE session_token_hash=? AND super_admin_id=?',
    sessionTokenHash,
    realUser.id,
  );
  await getClient().batch(
    [
      stmt(
        'DELETE FROM wz_preview_sessions WHERE session_token_hash=? AND super_admin_id=?',
        sessionTokenHash,
        realUser.id,
      ),
      audit(
        realUser,
        'employee_preview',
        existing?.target_user_id ? String(existing.target_user_id) : 'preview-synthetic-employee',
        'preview_exited',
        existing ?? null,
        { realAdminId: realUser.id },
      ),
    ],
    'write',
  );
  return { active: false };
}

export function genericPreviewSnapshot(realAdmin: Actor & { name?: string }, capabilities: {
  unifiedRecruitment: boolean;
  projectMarketplace: boolean;
  employeePreview: boolean;
}) {
  const today = day();
  const synUser = {
    id: 'preview-synthetic-employee',
    name: 'Sample Employee (Synthetic)',
    email: 'employee.preview@synthetic.local',
    role: 'EMPLOYEE',
    active: 1,
    photo: null,
  };
  const synProjectId = 'syn-proj-audio-01';
  const synAccountId = 'syn-acct-01';
  const synTaskId = 'syn-task-01';
  const now = Date.now();
  return {
    task_pool: [],
    user: synUser,
    users: [synUser],
    profile_completion: computeProfileCompletion(null),
    projects: [
      {
        id: synProjectId,
        name: 'Sample Audio QA (Synthetic)',
        description: 'Synthetic project used for read-only Employee Preview.',
        status: 'active',
        hourly_target: 20,
        task_target: null,
        rate_cents: 18500,
        color: '#2563eb',
        pay_basis: 'WORKING_HOUR',
        employee_approval_enabled: 0,
        time_tracking_enabled: 1,
        work_enabled: 0,
        work_url: '',
        assistant_enabled: 0,
        assistant_url: '',
        claiming_enabled: 0,
        claim_deadline_hours: 24,
        claim_max_active: 1,
      },
    ],
    accounts: [
      {
        id: synAccountId,
        project_id: synProjectId,
        name: 'sample-account-01',
        active: 1,
        sheet_tab: 'Sample Tab',
        deleted_at: null,
      },
    ],
    assignments: [{ project_id: synProjectId, user_id: synUser.id }],
    account_assignments: [{ account_id: synAccountId, user_id: synUser.id }],
    tasks: [
      {
        id: synTaskId,
        date: today,
        project_id: synProjectId,
        account_id: synAccountId,
        user_id: synUser.id,
        video_id: 'SYN-000101',
        duration_seconds: 0,
        status: 'APPROVED',
        notes: 'Synthetic completed sample task.',
        version: 1,
        pay_basis: 'WORKING_HOUR',
        rate_cents: 18500,
        spent_seconds: 7200,
        hours_status: 'APPROVED',
        created_at: now - 3600_000,
        updated_at: now - 1800_000,
      },
    ],
    times: [
      {
        id: 'syn-time-01',
        project_id: synProjectId,
        user_id: synUser.id,
        task_id: synTaskId,
        start_ms: now - 10800_000,
        end_ms: now - 3600_000,
        rate_cents: 18500,
        source: 'timer',
        notes: 'Synthetic session',
        pay_basis: 'WORKING_HOUR',
        created_at: now - 10800_000,
      },
    ],
    sheets: [],
    invoices: [],
    invoice_items: [],
    sync: [],
    settings: {},
    super_admin: false,
    capabilities: {
      unifiedRecruitment: false,
      projectMarketplace: capabilities.projectMarketplace,
      employeePreview: false,
    },
    employee_preview: {
      active: true,
      mode: 'generic',
      targetUser: synUser,
      realAdmin: { id: realAdmin.id, name: realAdmin.name ?? '', email: realAdmin.email },
    },
  };
}

export function genericPreviewZone(view: string | null) {
  return {
    projects: [
      {
        id: 'syn-proj-audio-01',
        name: 'Sample Audio QA (Synthetic)',
        description: 'Synthetic project used for read-only Employee Preview.',
        status: 'active',
        color: '#2563eb',
        pay_basis: 'WORKING_HOUR',
        size: 1,
        approved: 1,
        pending: 0,
        hours: 2,
      },
    ],
    space: null,
    posts: [],
    settings: { seen: 0 },
    inbox: [],
    jobs: [],
    recent: [],
    notices: [],
    seen: 0,
    owner: false,
    view: view || 'Home',
    team: [],
    config: {},
    version: 0,
  };
}

export function genericPreviewMarketplace() {
  return {
    projects: [
      {
        projectId: 'syn-open-01',
        projectName: 'Sample Transcript Review (Synthetic)',
        roleTitle: 'Contributor',
        projectRole: 'Contributor',
        description: 'Synthetic open marketplace project for read-only preview.',
        requirements: 'Detail-oriented review experience.',
        payBasis: 'WORKING_HOUR',
        rateCents: 19000,
        color: '#0f766e',
        expectedWorkload: '10–15 hrs/week',
        totalSlots: 5,
        remainingSlots: 3,
        expectedStartDate: day(),
        expectedEndDate: '',
        applicationDeadline: '',
        eligibilityCriteria: 'Active participants',
        questions: [],
        myApplicationStatus: null,
        myApplicationId: null,
        alreadyAssigned: false,
      },
    ],
    applications: [],
  };
}

export function genericPreviewContracts() {
  return {
    contracts: [],
    consent: '',
    requires_password_change: false,
    template_published: false,
  };
}
