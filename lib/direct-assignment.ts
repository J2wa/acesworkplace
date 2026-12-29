import type { Client, Transaction } from '@libsql/client';
import { z } from 'zod';
import { audit, fail, id, stmt } from './auth';
import { ensureContracts } from './contracts';
import { getClient } from './database';
import { profilePhotoUrl } from './profile';
import { ensureUnifiedSchema } from './unified-schema';

export const DIRECT_ASSIGNMENT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS wz_direct_assignment_history (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    admin_id TEXT NOT NULL REFERENCES users(id),
    project_role TEXT NOT NULL DEFAULT 'Contributor' CHECK(project_role IN ('Contributor','Lead','QA','Manager')),
    outcome TEXT NOT NULL CHECK(outcome IN (
      'assigned',
      'skipped_duplicate',
      'blocked_contracts',
      'blocked_onboarding',
      'blocked_inactive',
      'blocked_ineligible',
      'removed'
    )),
    reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wz_direct_assign_project ON wz_direct_assignment_history(project_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_wz_direct_assign_user ON wz_direct_assignment_history(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_wz_direct_assign_batch ON wz_direct_assignment_history(batch_id)`,
];

let ready: Promise<unknown> | undefined;

export async function ensureDirectAssignmentSchema(): Promise<void> {
  if (!ready) {
    ready = getClient()
      .batch(DIRECT_ASSIGNMENT_SCHEMA, 'write')
      .catch((error) => {
        ready = undefined;
        throw error;
      });
  }
  await ready;
}

export function resetDirectAssignmentSchemaCacheForTest(): void {
  ready = undefined;
}

type DbExecutor = Client | Transaction;

type OptionalTables = {
  hasWzLinks: boolean;
  hasWzStaffing: boolean;
  hasP5People: boolean;
  hasP5Assignments: boolean;
  hasP5Tests: boolean;
  hasP5Exit: boolean;
  hasWzRoles: boolean;
  hasWzStaff: boolean;
  hasUserProfiles: boolean;
  hasWzOnboardings: boolean;
  hasDeletedRecords: boolean;
};

export type ProjectRole = 'Contributor' | 'Lead' | 'QA' | 'Manager';

export type DirectAssignmentCandidateStatus =
  | 'eligible'
  | 'already_assigned'
  | 'blocked_contracts'
  | 'blocked_onboarding'
  | 'blocked_inactive'
  | 'blocked_ineligible';

export type DirectAssignmentOutcome =
  | 'assigned'
  | 'skipped_duplicate'
  | 'blocked_contracts'
  | 'blocked_onboarding'
  | 'blocked_inactive'
  | 'blocked_ineligible'
  | 'removed';

export type MissingContractInfo = {
  templateId: string;
  title: string;
  alreadyRequested: boolean;
};

export type RequiredQualification = {
  role: string;
  qualificationTest: string;
};

export type ProjectEligibility = {
  id: string;
  name: string;
  status: string;
  payBasis: string;
  eligible: boolean;
  blocker: null | 'project_deleted' | 'project_archived' | 'workforce_approval_required';
  reason: string;
  projectSource: 'direct' | 'leads_linked';
  isLeadsLinked: boolean;
  hasStaffingRequirements: boolean;
  requiredQualifications: RequiredQualification[];
  requiresWorkforceApproval: boolean;
};

export type CandidateEvaluation = {
  id: string;
  name: string;
  email: string;
  photo: string | null;
  active: boolean;
  department: string;
  position: string;
  otherProjects: Array<{ id: string; name: string; role: string }>;
  currentProjectRole: string | null;
  status: DirectAssignmentCandidateStatus;
  reason: string;
  signedContractCount: number;
  requiredContractCount: number;
  missingContracts: MissingContractInfo[];
  passedQualifications: string[];
  missingQualifications: string[];
  hasRequiredQualification: boolean;
};

const PENDING_NEW_ONBOARDING_STATUSES = [
  'shortlisted',
  'onboarding_invited',
  'email_verified',
  'contract_pending',
  'ready_for_activation',
];

const applySchema = z
  .object({
    projectId: z.string().trim().min(1).max(100),
    employeeIds: z
      .array(z.string().trim().min(1).max(100))
      .min(1, 'Select at least one employee.')
      .max(200, 'Select up to 200 employees at a time.'),
    projectRole: z.enum(['Contributor', 'Lead', 'QA', 'Manager']).default('Contributor'),
    requestMissingContracts: z.boolean().default(true),
  })
  .strict();

const removeSchema = z
  .object({
    projectId: z.string().trim().min(1).max(100),
    userId: z.string().trim().min(1).max(100),
    confirmed: z.literal(true),
  })
  .strict();

const updateRoleSchema = z
  .object({
    projectId: z.string().trim().min(1).max(100),
    userId: z.string().trim().min(1).max(100),
    projectRole: z.enum(['Contributor', 'Lead', 'QA', 'Manager']),
  })
  .strict();

function requireAdmin(actor: { role: string }): void {
  if (actor.role !== 'ADMIN') {
    fail('Administrator access required.', 403);
  }
}

async function detectOptionalTables(db: DbExecutor): Promise<OptionalTables> {
  const res = await db.execute(
    `SELECT name FROM sqlite_master WHERE type='table' AND name IN (
      'wz_links','wz_staffing','p5_people','p5_assignments','p5_tests','p5_exit','wz_roles','wz_staff','user_profiles','wz_recruitment_onboardings','deleted_records'
    )`,
  );
  const names = new Set(res.rows.map((r) => String(r.name)));
  return {
    hasWzLinks: names.has('wz_links'),
    hasWzStaffing: names.has('wz_staffing'),
    hasP5People: names.has('p5_people'),
    hasP5Assignments: names.has('p5_assignments'),
    hasP5Tests: names.has('p5_tests'),
    hasP5Exit: names.has('p5_exit'),
    hasWzRoles: names.has('wz_roles'),
    hasWzStaff: names.has('wz_staff'),
    hasUserProfiles: names.has('user_profiles'),
    hasWzOnboardings: names.has('wz_recruitment_onboardings'),
    hasDeletedRecords: names.has('deleted_records'),
  };
}

function parseRequiredQualifications(rawNeeds: unknown): RequiredQualification[] {
  if (typeof rawNeeds !== 'string' || !rawNeeds.trim()) return [];
  try {
    const parsed = JSON.parse(rawNeeds);
    if (!Array.isArray(parsed)) return [];
    const list: RequiredQualification[] = [];
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        const qualificationTest =
          typeof (item as Record<string, unknown>).qualificationTest === 'string'
            ? String((item as Record<string, unknown>).qualificationTest).trim()
            : '';
        const role =
          typeof (item as Record<string, unknown>).role === 'string'
            ? String((item as Record<string, unknown>).role).trim()
            : '';
        if (qualificationTest) {
          list.push({ role, qualificationTest });
        }
      }
    }
    return list;
  } catch {
    return [];
  }
}

async function evaluateProjectEligibility(
  db: DbExecutor,
  projectId: string,
  tables: OptionalTables,
): Promise<ProjectEligibility> {
  const deletedExpr = tables.hasDeletedRecords
    ? `EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)`
    : '0';
  const linkedExpr = tables.hasWzLinks
    ? `EXISTS(SELECT 1 FROM wz_links w WHERE w.project_id=p.id)`
    : '0';
  const staffingSelect = tables.hasWzStaffing
    ? `(SELECT ws.needs FROM wz_staffing ws WHERE ws.project_id=p.id LIMIT 1) AS staffing_needs_json`
    : `NULL AS staffing_needs_json`;

  const res = await db.execute(
    stmt(
      `SELECT p.id, p.name, p.status, p.pay_basis,
              ${deletedExpr} AS is_deleted,
              ${linkedExpr} AS is_linked,
              ${staffingSelect}
       FROM projects p
       WHERE p.id=?
       LIMIT 1`,
      projectId,
    ),
  );
  const row = res.rows[0];
  if (!row) {
    fail('Project not found.', 404);
  }

  const isLeadsLinked = Number(row.is_linked) === 1;
  const requiredQualifications = parseRequiredQualifications(row.staffing_needs_json);
  const hasStaffingRequirements = requiredQualifications.length > 0;
  const base = {
    id: String(row.id),
    name: String(row.name),
    status: String(row.status),
    payBasis: String(row.pay_basis ?? 'WORKING_HOUR'),
    projectSource: (isLeadsLinked ? 'leads_linked' : 'direct') as 'direct' | 'leads_linked',
    isLeadsLinked,
    hasStaffingRequirements,
    requiredQualifications,
    requiresWorkforceApproval: isLeadsLinked,
  };

  if (Number(row.is_deleted) === 1) {
    return {
      ...base,
      eligible: false,
      blocker: 'project_deleted',
      reason: 'Restore this deleted project before assigning employees.',
    };
  }
  if (String(row.status) !== 'active') {
    return {
      ...base,
      eligible: false,
      blocker: 'project_archived',
      reason: 'Archived projects cannot accept new employee assignments. Restore the project first.',
    };
  }
  if (isLeadsLinked) {
    return {
      ...base,
      eligible: false,
      blocker: 'workforce_approval_required',
      reason:
        'This is a Leads-linked project (created via ACES Leads handoff). Manage offers, qualifications, and Project Manager activation in Project assignments.',
    };
  }
  return {
    ...base,
    eligible: true,
    blocker: null,
    reason: hasStaffingRequirements
      ? 'Direct Workzone project with project-specific qualification checks. Active, onboarded employees who pass required qualifications can be assigned directly without a Leads handoff.'
      : 'Direct Workzone project. Active, fully onboarded employees can be assigned directly without a Leads handoff or repeated workforce approval.',
  };
}

type EvalContext = {
  templates: Array<{ id: string; title: string }>;
  contractsByUser: Map<string, Map<string, { assigned: boolean; signed: boolean }>>;
  assignedRolesByUser: Map<string, string>;
  otherProjectsByUser: Map<string, Array<{ id: string; name: string; role: string }>>;
  pendingNewOnboardingUsers: Set<string>;
  requiredQualifications: RequiredQualification[];
  passedTestsByUser: Map<string, Set<string>>;
};

async function loadEvaluationContext(
  db: DbExecutor,
  projectId: string,
  tables: OptionalTables,
  requiredQualifications: RequiredQualification[],
  userIds?: string[],
): Promise<EvalContext> {
  const templatesRes = await db.execute(`SELECT id, title FROM contract_templates ORDER BY created_at ASC, id ASC`);
  const templates = templatesRes.rows.map((r) => ({ id: String(r.id), title: String(r.title) }));

  const filterClause =
    userIds && userIds.length > 0 ? ` WHERE user_id IN (${userIds.map(() => '?').join(',')})` : '';
  const filterArgs = userIds && userIds.length > 0 ? userIds : [];

  const contractsRes = await db.execute(
    stmt(
      `SELECT a.user_id, a.template_id, s.signed_at
       FROM contract_assignments a
       LEFT JOIN contract_signatures s ON s.assignment_id = a.id
       ${userIds && userIds.length > 0 ? `WHERE a.user_id IN (${userIds.map(() => '?').join(',')})` : ''}`,
      ...filterArgs,
    ),
  );
  const contractsByUser = new Map<string, Map<string, { assigned: boolean; signed: boolean }>>();
  for (const r of contractsRes.rows) {
    const uid = String(r.user_id);
    let map = contractsByUser.get(uid);
    if (!map) {
      map = new Map();
      contractsByUser.set(uid, map);
    }
    map.set(String(r.template_id), { assigned: true, signed: r.signed_at != null });
  }

  const assignedRolesByUser = new Map<string, string>();
  if (tables.hasWzRoles) {
    const res = await db.execute(
      stmt(
        `SELECT pa.user_id, COALESCE(r.role, 'Contributor') AS project_role
         FROM project_assignments pa
         LEFT JOIN wz_roles r ON r.project_id = pa.project_id AND r.user_id = pa.user_id
         WHERE pa.project_id = ?${userIds && userIds.length > 0 ? ` AND pa.user_id IN (${userIds.map(() => '?').join(',')})` : ''}`,
        projectId,
        ...filterArgs,
      ),
    );
    for (const r of res.rows) {
      assignedRolesByUser.set(String(r.user_id), String(r.project_role));
    }
  } else {
    const res = await db.execute(
      stmt(
        `SELECT user_id FROM project_assignments WHERE project_id = ?${userIds && userIds.length > 0 ? ` AND user_id IN (${userIds.map(() => '?').join(',')})` : ''}`,
        projectId,
        ...filterArgs,
      ),
    );
    for (const r of res.rows) {
      assignedRolesByUser.set(String(r.user_id), 'Contributor');
    }
  }

  const deletedProjGuard = tables.hasDeletedRecords
    ? `AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)`
    : '';
  const roleJoin = tables.hasWzRoles
    ? `LEFT JOIN wz_roles r ON r.project_id = pa.project_id AND r.user_id = pa.user_id`
    : '';
  const roleSelect = tables.hasWzRoles ? `COALESCE(r.role, 'Contributor')` : `'Contributor'`;
  const otherProjRes = await db.execute(
    stmt(
      `SELECT pa.user_id, p.id AS project_id, p.name AS project_name, ${roleSelect} AS project_role
       FROM project_assignments pa
       JOIN projects p ON p.id = pa.project_id
       ${roleJoin}
       WHERE pa.project_id != ? ${deletedProjGuard}${userIds && userIds.length > 0 ? ` AND pa.user_id IN (${userIds.map(() => '?').join(',')})` : ''}
       ORDER BY p.name ASC`,
      projectId,
      ...filterArgs,
    ),
  );
  const otherProjectsByUser = new Map<string, Array<{ id: string; name: string; role: string }>>();
  for (const r of otherProjRes.rows) {
    const uid = String(r.user_id);
    const list = otherProjectsByUser.get(uid) ?? [];
    list.push({ id: String(r.project_id), name: String(r.project_name), role: String(r.project_role) });
    otherProjectsByUser.set(uid, list);
  }

  const pendingNewOnboardingUsers = new Set<string>();
  if (tables.hasWzOnboardings) {
    const statusMarks = PENDING_NEW_ONBOARDING_STATUSES.map(() => '?').join(',');
    const obRes = await db.execute(
      stmt(
        `SELECT DISTINCT workzone_user_id AS user_id
         FROM wz_recruitment_onboardings
         WHERE identity_resolution = 'new_pending_account'
           AND status IN (${statusMarks})${filterClause ? ` AND workzone_user_id IN (${userIds!.map(() => '?').join(',')})` : ''}`,
        ...PENDING_NEW_ONBOARDING_STATUSES,
        ...filterArgs,
      ),
    );
    for (const r of obRes.rows) {
      pendingNewOnboardingUsers.add(String(r.user_id));
    }
  }

  const passedTestsByUser = new Map<string, Set<string>>();
  if (tables.hasP5Tests && requiredQualifications.length > 0) {
    const testsRes = tables.hasP5People
      ? await db.execute(
          stmt(
            `SELECT DISTINCT pt.test, COALESCE(pp.employee, pt.person) AS user_id
             FROM p5_tests pt
             LEFT JOIN p5_people pp ON pp.person = pt.person AND pp.approved_by IS NOT NULL
             WHERE pt.project = ? AND pt.passed = 1`,
            projectId,
          ),
        )
      : await db.execute(
          stmt(
            `SELECT DISTINCT pt.test, pt.person AS user_id
             FROM p5_tests pt
             WHERE pt.project = ? AND pt.passed = 1`,
            projectId,
          ),
        );
    for (const r of testsRes.rows) {
      const uid = String(r.user_id);
      const set = passedTestsByUser.get(uid) ?? new Set<string>();
      set.add(String(r.test));
      passedTestsByUser.set(uid, set);
    }
  }

  return {
    templates,
    contractsByUser,
    assignedRolesByUser,
    otherProjectsByUser,
    pendingNewOnboardingUsers,
    requiredQualifications,
    passedTestsByUser,
  };
}

async function loadUsersForEvaluation(
  db: DbExecutor,
  tables: OptionalTables,
  userIds?: string[],
): Promise<Map<string, Record<string, unknown>>> {
  const deletedExpr = tables.hasDeletedRecords
    ? `EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)`
    : '0';
  const exitedExpr = tables.hasP5Exit
    ? `EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id)`
    : '0';
  const p5Join = tables.hasP5People ? `LEFT JOIN p5_people pp ON pp.employee = u.id` : '';
  const p5Select = tables.hasP5People
    ? `CASE WHEN pp.person IS NULL THEN 0 ELSE 1 END AS has_p5_person,
       pp.approved_by AS p5_approved_by,
       COALESCE(pp.restricted, 0) AS p5_restricted`
    : `0 AS has_p5_person, NULL AS p5_approved_by, 0 AS p5_restricted`;
  const staffJoin = tables.hasWzStaff ? `LEFT JOIN wz_staff ws ON ws.user_id = u.id` : '';
  const staffSelect = tables.hasWzStaff
    ? `COALESCE(ws.department, '') AS department, COALESCE(ws.position, '') AS position, ws.photo AS staff_photo`
    : `'' AS department, '' AS position, NULL AS staff_photo`;
  const profileJoin = tables.hasUserProfiles ? `LEFT JOIN user_profiles up ON up.user_id = u.id` : '';
  const profileSelect = tables.hasUserProfiles ? `up.photo_updated_at AS photo_updated_at` : `NULL AS photo_updated_at`;

  const whereClause =
    userIds && userIds.length > 0
      ? `WHERE u.id IN (${userIds.map(() => '?').join(',')})`
      : `WHERE u.role = 'EMPLOYEE'`;
  const args = userIds && userIds.length > 0 ? userIds : [];

  const res = await db.execute(
    stmt(
      `SELECT u.id, u.name, u.email, u.role, u.active, u.password_hash, u.google_sub,
              ${deletedExpr} AS is_deleted,
              ${exitedExpr} AS is_exited,
              COALESCE(uo.require_password_change, 0) AS require_password_change,
              ${p5Select},
              ${staffSelect},
              ${profileSelect}
       FROM users u
       LEFT JOIN user_onboarding uo ON uo.user_id = u.id
       ${p5Join}
       ${staffJoin}
       ${profileJoin}
       ${whereClause}
       ORDER BY u.name ASC, u.email ASC`,
      ...args,
    ),
  );
  const byId = new Map<string, Record<string, unknown>>();
  for (const r of res.rows) {
    byId.set(String(r.id), r);
  }
  return byId;
}

function evaluateCandidate(
  userId: string,
  row: Record<string, unknown> | undefined,
  ctx: EvalContext,
  targetRole: ProjectRole = 'Contributor',
): CandidateEvaluation {
  const otherProjects = ctx.otherProjectsByUser.get(userId) ?? [];
  const requiredContractCount = ctx.templates.length;
  const userContracts = ctx.contractsByUser.get(userId);
  const missingContracts: MissingContractInfo[] = [];
  let signedContractCount = 0;

  for (const t of ctx.templates) {
    const state = userContracts?.get(t.id);
    if (state?.signed) {
      signedContractCount += 1;
    } else {
      missingContracts.push({
        templateId: t.id,
        title: t.title,
        alreadyRequested: Boolean(state?.assigned),
      });
    }
  }

  const userPassedTests = ctx.passedTestsByUser.get(userId) ?? new Set<string>();
  const allProjectTests = [...new Set(ctx.requiredQualifications.map((q) => q.qualificationTest))];
  const roleMatchingTests = [
    ...new Set(
      ctx.requiredQualifications
        .filter((q) => q.role.toLowerCase() === targetRole.toLowerCase())
        .map((q) => q.qualificationTest),
    ),
  ];
  let passedQualifications: string[] = [];
  let missingQualifications: string[] = [];
  let hasRequiredQualification = true;
  if (allProjectTests.length > 0) {
    if (roleMatchingTests.length > 0) {
      passedQualifications = roleMatchingTests.filter((t) => userPassedTests.has(t));
      missingQualifications = roleMatchingTests.filter((t) => !userPassedTests.has(t));
      hasRequiredQualification = missingQualifications.length === 0;
    } else {
      passedQualifications = allProjectTests.filter((t) => userPassedTests.has(t));
      missingQualifications = passedQualifications.length > 0 ? [] : allProjectTests;
      hasRequiredQualification = passedQualifications.length > 0;
    }
  }

  const photo = row ? profilePhotoUrl(userId, row.photo_updated_at, row.staff_photo) : null;

  if (!row || String(row.role) !== 'EMPLOYEE') {
    return {
      id: userId,
      name: row ? String(row.name) : 'Unknown user',
      email: row ? String(row.email) : '',
      photo,
      active: row ? Number(row.active) === 1 : false,
      department: row ? String(row.department ?? '') : '',
      position: row ? String(row.position ?? '') : '',
      otherProjects,
      currentProjectRole: null,
      status: 'blocked_ineligible',
      reason: 'Only employee accounts can be assigned through direct employee assignment.',
      signedContractCount,
      requiredContractCount,
      missingContracts,
      passedQualifications,
      missingQualifications,
      hasRequiredQualification,
    };
  }

  const base = {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    photo,
    active: Number(row.active) === 1,
    department: String(row.department ?? ''),
    position: String(row.position ?? ''),
    otherProjects,
    signedContractCount,
    requiredContractCount,
    missingContracts,
    passedQualifications,
    missingQualifications,
    hasRequiredQualification,
  };

  // Rule 2: Already assigned to this project (skip duplicate, keep current role)
  const existingRole = ctx.assignedRolesByUser.get(userId);
  if (existingRole) {
    return {
      ...base,
      currentProjectRole: existingRole,
      status: 'already_assigned',
      reason: `Already assigned to this project as ${existingRole}. Existing access and project role are preserved.`,
    };
  }

  // Rule 3: Suspended, deactivated, deleted, or offboarded
  if (Number(row.is_exited) === 1) {
    return {
      ...base,
      currentProjectRole: null,
      status: 'blocked_inactive',
      reason: 'Account is offboarded. Direct assignment is blocked and account status remains unchanged.',
    };
  }
  if (Number(row.is_deleted) === 1) {
    return {
      ...base,
      currentProjectRole: null,
      status: 'blocked_inactive',
      reason: 'Account is deleted. Direct assignment is blocked and account status remains unchanged.',
    };
  }
  if (Number(row.active) !== 1) {
    return {
      ...base,
      currentProjectRole: null,
      status: 'blocked_inactive',
      reason: 'Account is suspended or inactive. Direct assignment is blocked and account status remains unchanged.',
    };
  }

  // Rule 4: Incomplete onboarding / new Careers applicant
  const onboardingReasons: string[] = [];
  if (ctx.pendingNewOnboardingUsers.has(userId)) {
    onboardingReasons.push('new applicant onboarding is still in progress');
  }
  if (Number(row.has_p5_person) === 1) {
    if (row.p5_approved_by == null) {
      onboardingReasons.push('workforce identity approval is pending');
    }
    if (Number(row.p5_restricted) === 1) {
      onboardingReasons.push('account is awaiting final onboarding activation');
    }
  }
  if (!row.password_hash && !row.google_sub) {
    onboardingReasons.push('sign-in credentials are not yet configured');
  }
  if (Number(row.require_password_change) === 1) {
    onboardingReasons.push('employee must set a personal password');
  }
  if (onboardingReasons.length > 0) {
    const detail = onboardingReasons.join('; ');
    return {
      ...base,
      currentProjectRole: null,
      status: 'blocked_onboarding',
      reason: `Complete required onboarding steps before assigning (${detail}).`,
    };
  }

  // Rule 5: Required agreements missing signatures (reuse already signed ones)
  if (missingContracts.length > 0) {
    const titles = missingContracts.map((c) => c.title).join(', ');
    const reuseNote =
      signedContractCount > 0
        ? ` ${signedContractCount} signed agreement${signedContractCount === 1 ? '' : 's'} will be reused.`
        : '';
    return {
      ...base,
      currentProjectRole: null,
      status: 'blocked_contracts',
      reason: `Missing signed agreement${missingContracts.length === 1 ? '' : 's'}: ${titles}.${reuseNote}`,
    };
  }

  // Rule 5b: Project-specific qualifications (only when configured on direct project)
  if (allProjectTests.length > 0 && !hasRequiredQualification) {
    return {
      ...base,
      currentProjectRole: null,
      status: 'blocked_ineligible',
      reason: `Missing required project qualification (${missingQualifications.join(', ')}). Record a qualification pass or complete an internal project offer in Project assignments.`,
    };
  }

  // Rule 6: Active and fully onboarded
  const otherNote =
    otherProjects.length > 0
      ? ` Keeps access to ${otherProjects.length} existing project${otherProjects.length === 1 ? '' : 's'}.`
      : '';
  const contractNote =
    signedContractCount > 0
      ? ` Reuses ${signedContractCount} valid signed agreement${signedContractCount === 1 ? '' : 's'}.`
      : '';
  const qualNote =
    passedQualifications.length > 0
      ? ` Verified project qualification (${passedQualifications.join(', ')}).`
      : '';
  return {
    ...base,
    currentProjectRole: null,
    status: 'eligible',
    reason: `Active and fully onboarded. Ready for immediate access.${otherNote}${contractNote}${qualNote}`,
  };
}

export async function getDirectAssignmentWorkspace(
  actor: { id: string; role: string },
  projectId: string,
  query?: string | null,
  projectRole?: string | null,
) {
  requireAdmin(actor);
  if (!projectId.trim()) fail('Choose a project.', 400);
  const resolvedRole = z
    .enum(['Contributor', 'Lead', 'QA', 'Manager'])
    .catch('Contributor')
    .parse(projectRole ?? 'Contributor');
  await Promise.all([ensureContracts(), ensureUnifiedSchema(), ensureDirectAssignmentSchema()]);

  const client = getClient();
  const tables = await detectOptionalTables(client);
  const project = await evaluateProjectEligibility(client, projectId, tables);
  const [ctx, usersById] = await Promise.all([
    loadEvaluationContext(client, projectId, tables, project.requiredQualifications),
    loadUsersForEvaluation(client, tables),
  ]);

  const allCandidates: CandidateEvaluation[] = [];
  for (const [uid, row] of usersById.entries()) {
    allCandidates.push(evaluateCandidate(uid, row, ctx, resolvedRole));
  }

  const summary = {
    total: allCandidates.length,
    eligible: allCandidates.filter((c) => c.status === 'eligible').length,
    alreadyAssigned: allCandidates.filter((c) => c.status === 'already_assigned').length,
    blockedContracts: allCandidates.filter((c) => c.status === 'blocked_contracts').length,
    blockedOnboarding: allCandidates.filter((c) => c.status === 'blocked_onboarding').length,
    blockedInactive: allCandidates.filter((c) => c.status === 'blocked_inactive').length,
    blockedQualification: allCandidates.filter(
      (c) => c.status === 'blocked_ineligible' && c.missingQualifications.length > 0,
    ).length,
    blockedIneligible: allCandidates.filter((c) => c.status === 'blocked_ineligible').length,
  };

  const q = (query ?? '').trim().toLowerCase();
  const candidates = q
    ? allCandidates.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.department.toLowerCase().includes(q),
      )
    : allCandidates;

  const deletedUserExpr = tables.hasDeletedRecords
    ? `EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)`
    : '0';
  const exitedUserExpr = tables.hasP5Exit
    ? `EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id)`
    : '0';
  const roleJoin = tables.hasWzRoles
    ? `LEFT JOIN wz_roles r ON r.project_id = pa.project_id AND r.user_id = pa.user_id`
    : '';
  const roleSelect = tables.hasWzRoles ? `COALESCE(r.role, 'Contributor')` : `'Contributor'`;
  const teamStaffJoin = tables.hasWzStaff ? `LEFT JOIN wz_staff ws ON ws.user_id = u.id` : '';
  const teamStaffSelect = tables.hasWzStaff ? `ws.photo AS staff_photo` : `NULL AS staff_photo`;
  const teamProfileJoin = tables.hasUserProfiles ? `LEFT JOIN user_profiles up ON up.user_id = u.id` : '';
  const teamProfileSelect = tables.hasUserProfiles ? `up.photo_updated_at AS photo_updated_at` : `NULL AS photo_updated_at`;
  const teamRes = await client.execute(
    stmt(
      `SELECT u.id, u.name, u.email, u.role AS workspace_role, u.active,
              ${deletedUserExpr} AS is_deleted,
              ${exitedUserExpr} AS is_exited,
              ${roleSelect} AS project_role,
              ${teamStaffSelect},
              ${teamProfileSelect},
              EXISTS(
                SELECT 1 FROM time_entries t
                WHERE t.project_id = pa.project_id AND t.user_id = pa.user_id AND t.end_ms IS NULL
              ) AS has_running_timer
       FROM project_assignments pa
       JOIN users u ON u.id = pa.user_id
       ${roleJoin}
       ${teamStaffJoin}
       ${teamProfileJoin}
       WHERE pa.project_id = ?
       ORDER BY u.name ASC, u.email ASC`,
      projectId,
    ),
  );

  const currentTeam = teamRes.rows.map((r) => {
    const uid = String(r.id);
    const otherProjects = ctx.otherProjectsByUser.get(uid) ?? [];
    const isDeleted = Number(r.is_deleted) === 1;
    const isExited = Number(r.is_exited) === 1;
    const active = Number(r.active) === 1 && !isDeleted && !isExited;
    const accessStatus: 'active' | 'inactive' | 'offboarded' | 'deleted' = isDeleted
      ? 'deleted'
      : isExited
        ? 'offboarded'
        : Number(r.active) === 1
          ? 'active'
          : 'inactive';
    return {
      id: uid,
      name: String(r.name),
      email: String(r.email),
      photo: profilePhotoUrl(uid, r.photo_updated_at, r.staff_photo),
      workspaceRole: String(r.workspace_role),
      projectRole: String(r.project_role),
      active,
      isDeleted,
      isExited,
      accessStatus,
      canUpdateRole: project.eligible && tables.hasWzRoles && active,
      canRemove: project.eligible && !project.isLeadsLinked,
      otherProjectsCount: otherProjects.length,
      otherProjects,
      hasRunningTimer: Number(r.has_running_timer) === 1,
    };
  });

  const historyRes = await client.execute(
    stmt(
      `SELECT h.id, h.batch_id, h.project_id, h.user_id, h.admin_id, h.project_role, h.outcome, h.reason, h.created_at,
              u.name AS employee_name, u.email AS employee_email,
              a.name AS admin_name, a.email AS admin_email
       FROM wz_direct_assignment_history h
       LEFT JOIN users u ON u.id = h.user_id
       LEFT JOIN users a ON a.id = h.admin_id
       WHERE h.project_id = ?
       ORDER BY h.created_at DESC, h.id DESC
       LIMIT 100`,
      projectId,
    ),
  );

  const history = historyRes.rows.map((r) => ({
    id: String(r.id),
    batchId: String(r.batch_id),
    projectId: String(r.project_id),
    userId: String(r.user_id),
    employeeName: String(r.employee_name ?? 'Unknown employee'),
    employeeEmail: String(r.employee_email ?? ''),
    adminId: String(r.admin_id),
    adminName: String(r.admin_name ?? 'Administrator'),
    adminEmail: String(r.admin_email ?? ''),
    projectRole: String(r.project_role),
    outcome: String(r.outcome) as DirectAssignmentOutcome,
    reason: String(r.reason ?? ''),
    createdAt: Number(r.created_at),
  }));

  return {
    project,
    projectRole: resolvedRole,
    summary,
    candidates,
    currentTeam,
    history,
  };
}

export async function applyDirectAssignments(
  actor: { id: string; role: string; name?: string; email?: string },
  rawInput: unknown,
) {
  requireAdmin(actor);
  const input = applySchema.parse(rawInput);

  await Promise.all([ensureContracts(), ensureUnifiedSchema(), ensureDirectAssignmentSchema()]);

  const tx = await getClient().transaction('write');
  try {
    const result = await assignWithinTransaction(tx, actor, input);
    await tx.commit();
    return result;
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function checkInviteProject(db: DbExecutor, projectId: string) {
  const project = await evaluateProjectEligibility(db, projectId, await detectOptionalTables(db));
  if (!project.eligible) fail(project.reason, 409);
  return project;
}

// The caller commits membership and invitation redemption as one transaction.
export async function assignWithinTransaction(
    tx: Transaction,
    actor: { id: string; role: string },
    input: z.infer<typeof applySchema>,
) {
    requireAdmin(actor);
    const employeeIds = [...new Set(input.employeeIds)];
    const tables = await detectOptionalTables(tx);
    const project = await evaluateProjectEligibility(tx, input.projectId, tables);
    if (!project.eligible) {
      fail(project.reason, 409);
    }

    const [ctx, usersById] = await Promise.all([
      loadEvaluationContext(tx, input.projectId, tables, project.requiredQualifications, employeeIds),
      loadUsersForEvaluation(tx, tables, employeeIds),
    ]);

    const batchId = id();
    const now = Date.now();
    const summary = {
      selected: employeeIds.length,
      assigned: 0,
      skippedDuplicate: 0,
      blockedContracts: 0,
      blockedOnboarding: 0,
      blockedInactive: 0,
      blockedIneligible: 0,
      contractsRequested: 0,
    };

    const results: Array<{
      userId: string;
      name: string;
      email: string;
      outcome: DirectAssignmentOutcome;
      projectRole: string;
      reason: string;
      requestedContractsCount: number;
      reusedContractsCount: number;
    }> = [];

    for (const userId of employeeIds) {
      const evaluation = evaluateCandidate(userId, usersById.get(userId), ctx, input.projectRole);
      let outcome: DirectAssignmentOutcome;
      let reason = evaluation.reason;
      let roleForRecord = input.projectRole;
      let requestedContractsCount = 0;

      if (evaluation.status === 'eligible') {
        await tx.execute(
          stmt(
            'INSERT OR IGNORE INTO project_assignments(project_id, user_id) VALUES(?, ?)',
            input.projectId,
            userId,
          ),
        );
        if (tables.hasWzRoles) {
          await tx.execute(
            stmt(
              'INSERT OR IGNORE INTO wz_roles(project_id, user_id, role, can_approve) VALUES(?, ?, ?, 0)',
              input.projectId,
              userId,
              input.projectRole,
            ),
          );
        }
        outcome = 'assigned';
        summary.assigned += 1;
      } else if (evaluation.status === 'already_assigned') {
        outcome = 'skipped_duplicate';
        roleForRecord = (evaluation.currentProjectRole as ProjectRole) || input.projectRole;
        summary.skippedDuplicate += 1;
      } else if (evaluation.status === 'blocked_contracts') {
        outcome = 'blocked_contracts';
        summary.blockedContracts += 1;
        if (input.requestMissingContracts) {
          const toRequest = evaluation.missingContracts.filter((c) => !c.alreadyRequested);
          for (const missing of toRequest) {
            await tx.execute(
              stmt(
                'INSERT OR IGNORE INTO contract_assignments(id, template_id, user_id, assigned_at) VALUES(?, ?, ?, ?)',
                id(),
                missing.templateId,
                userId,
                now,
              ),
            );
            requestedContractsCount += 1;
          }
          summary.contractsRequested += requestedContractsCount;
          if (requestedContractsCount > 0) {
            reason += ` Requested ${requestedContractsCount} missing agreement${requestedContractsCount === 1 ? '' : 's'} only.`;
          } else {
            reason += ' Missing agreement request is already pending signature.';
          }
        }
      } else if (evaluation.status === 'blocked_onboarding') {
        outcome = 'blocked_onboarding';
        summary.blockedOnboarding += 1;
      } else if (evaluation.status === 'blocked_inactive') {
        outcome = 'blocked_inactive';
        summary.blockedInactive += 1;
      } else {
        outcome = 'blocked_ineligible';
        summary.blockedIneligible += 1;
      }

      if (usersById.has(userId)) {
        await tx.execute(
          stmt(
            `INSERT INTO wz_direct_assignment_history(
              id, batch_id, project_id, user_id, admin_id, project_role, outcome, reason, created_at
            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            id(),
            batchId,
            input.projectId,
            userId,
            actor.id,
            roleForRecord,
            outcome,
            reason,
            now,
          ),
        );
      }

      results.push({
        userId,
        name: evaluation.name,
        email: evaluation.email,
        outcome,
        projectRole: roleForRecord,
        reason,
        requestedContractsCount,
        reusedContractsCount: evaluation.signedContractCount,
      });
    }

    await tx.execute(
      audit(actor, 'projects', input.projectId, 'direct_assignment_batch', null, {
        batchId,
        projectId: input.projectId,
        projectName: project.name,
        projectRole: input.projectRole,
        requestMissingContracts: input.requestMissingContracts,
        summary,
        results: results.map((r) => ({
          userId: r.userId,
          name: r.name,
          outcome: r.outcome,
          projectRole: r.projectRole,
          requestedContractsCount: r.requestedContractsCount,
        })),
      }),
    );

    const blockedTotal =
      summary.blockedContracts +
      summary.blockedOnboarding +
      summary.blockedInactive +
      summary.blockedIneligible;
    const parts = [
      `${summary.assigned} assigned`,
      summary.skippedDuplicate ? `${summary.skippedDuplicate} skipped (already assigned)` : '',
      blockedTotal ? `${blockedTotal} blocked` : '',
      summary.contractsRequested ? `${summary.contractsRequested} missing agreement(s) requested` : '',
    ].filter(Boolean);

    return {
      saved: true,
      batchId,
      project,
      projectRole: input.projectRole,
      summary,
      results,
      message: `Direct assignment saved: ${parts.join(' · ')}.`,
    };
}

export async function removeDirectAssignment(
  actor: { id: string; role: string; name?: string; email?: string },
  rawInput: unknown,
) {
  requireAdmin(actor);
  const input = removeSchema.parse(rawInput);

  await ensureDirectAssignmentSchema();

  const tx = await getClient().transaction('write');
  try {
    const tables = await detectOptionalTables(tx);
    const projectRes = await tx.execute(
      stmt('SELECT id, name, status FROM projects WHERE id=? LIMIT 1', input.projectId),
    );
    const projectRow = projectRes.rows[0];
    if (!projectRow) fail('Project not found.', 404);

    if (tables.hasWzLinks) {
      const linked = await tx.execute(
        stmt('SELECT 1 FROM wz_links WHERE project_id=? LIMIT 1', input.projectId),
      );
      if (linked.rows.length) {
        fail('Use the Leads-linked project assignments workflow to end assignments on this project.', 409);
      }
    }

    const membership = await tx.execute(
      stmt(
        'SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=? LIMIT 1',
        input.projectId,
        input.userId,
      ),
    );
    if (!membership.rows.length) {
      fail('Employee is not assigned to this project.', 404);
    }

    const runningTimer = await tx.execute(
      stmt(
        'SELECT 1 FROM time_entries WHERE user_id=? AND project_id=? AND end_ms IS NULL LIMIT 1',
        input.userId,
        input.projectId,
      ),
    );
    if (runningTimer.rows.length) {
      fail('Stop the employee’s running timer on this project before removing access.', 409);
    }

    let previousRole = 'Contributor';
    if (tables.hasWzRoles) {
      const roleRes = await tx.execute(
        stmt(
          'SELECT role FROM wz_roles WHERE project_id=? AND user_id=? LIMIT 1',
          input.projectId,
          input.userId,
        ),
      );
      if (roleRes.rows[0]?.role) previousRole = String(roleRes.rows[0].role);
    }

    const userRes = await tx.execute(
      stmt('SELECT name, email FROM users WHERE id=? LIMIT 1', input.userId),
    );
    const employeeName = String(userRes.rows[0]?.name ?? 'Employee');

    await tx.execute(
      stmt(
        'DELETE FROM account_assignments WHERE user_id=? AND account_id IN (SELECT id FROM accounts WHERE project_id=?)',
        input.userId,
        input.projectId,
      ),
    );
    await tx.execute(
      stmt(
        'DELETE FROM project_assignments WHERE project_id=? AND user_id=?',
        input.projectId,
        input.userId,
      ),
    );
    if (tables.hasP5Assignments) {
      if (tables.hasP5People) {
        await tx.execute(
          stmt(
            `UPDATE p5_assignments SET manager=NULL
             WHERE project=? AND (person=? OR person IN (SELECT person FROM p5_people WHERE employee=? AND approved_by IS NOT NULL))`,
            input.projectId,
            input.userId,
            input.userId,
          ),
        );
      } else {
        await tx.execute(
          stmt(
            'UPDATE p5_assignments SET manager=NULL WHERE project=? AND person=?',
            input.projectId,
            input.userId,
          ),
        );
      }
    }

    const now = Date.now();
    const batchId = id();
    const reason =
      'Removed from this project via separate confirmed action. Account, passwords, contracts, work history, invoices, and other projects were preserved.';

    await tx.execute(
      stmt(
        `INSERT INTO wz_direct_assignment_history(
          id, batch_id, project_id, user_id, admin_id, project_role, outcome, reason, created_at
        ) VALUES(?, ?, ?, ?, ?, ?, 'removed', ?, ?)`,
        id(),
        batchId,
        input.projectId,
        input.userId,
        actor.id,
        previousRole,
        reason,
        now,
      ),
    );

    await tx.execute(
      audit(
        actor,
        'projects',
        input.projectId,
        'direct_assignment_removed',
        { userId: input.userId, projectRole: previousRole },
        { userId: input.userId, removed: true, batchId },
      ),
    );

    await tx.commit();

    return {
      saved: true,
      removed: true,
      projectId: input.projectId,
      userId: input.userId,
      message: `Removed ${employeeName} from ${String(projectRow.name)}. Existing account, contracts, work history, and other projects were preserved.`,
    };
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function updateDirectAssignmentRole(
  actor: { id: string; role: string; name?: string; email?: string },
  rawInput: unknown,
) {
  requireAdmin(actor);
  const input = updateRoleSchema.parse(rawInput);

  await Promise.all([ensureContracts(), ensureUnifiedSchema(), ensureDirectAssignmentSchema()]);

  const tx = await getClient().transaction('write');
  try {
    const tables = await detectOptionalTables(tx);
    const project = await evaluateProjectEligibility(tx, input.projectId, tables);
    if (!project.eligible) {
      fail(project.reason, 409);
    }

    const membership = await tx.execute(
      stmt(
        'SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=? LIMIT 1',
        input.projectId,
        input.userId,
      ),
    );
    if (!membership.rows.length) {
      fail('Employee is not assigned to this project.', 404);
    }

    const deletedExpr = tables.hasDeletedRecords
      ? `EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)`
      : '0';
    const exitedExpr = tables.hasP5Exit
      ? `EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id)`
      : '0';
    const userRes = await tx.execute(
      stmt(
        `SELECT u.id, u.name, u.active, ${deletedExpr} AS is_deleted, ${exitedExpr} AS is_exited
         FROM users u WHERE u.id=? LIMIT 1`,
        input.userId,
      ),
    );
    const userRow = userRes.rows[0];
    if (!userRow || Number(userRow.is_deleted) === 1 || Number(userRow.is_exited) === 1 || Number(userRow.active) !== 1) {
      fail('Only active employees can have their project role updated.', 409);
    }

    if (project.requiredQualifications.length > 0) {
      const ctx = await loadEvaluationContext(
        tx,
        input.projectId,
        tables,
        project.requiredQualifications,
        [input.userId],
      );
      const userPassed = ctx.passedTestsByUser.get(input.userId) ?? new Set<string>();
      const roleTests = [
        ...new Set(
          project.requiredQualifications
            .filter((q) => q.role.toLowerCase() === input.projectRole.toLowerCase())
            .map((q) => q.qualificationTest),
        ),
      ];
      const missingTests = roleTests.filter((test) => !userPassed.has(test));
      if (missingTests.length > 0) {
        fail(
          `Missing required project qualification for ${input.projectRole} (${missingTests.join(', ')}).`,
          409,
        );
      }
    }

    let previousRole = 'Contributor';
    if (tables.hasWzRoles) {
      const roleRes = await tx.execute(
        stmt(
          'SELECT role FROM wz_roles WHERE project_id=? AND user_id=? LIMIT 1',
          input.projectId,
          input.userId,
        ),
      );
      if (roleRes.rows[0]?.role) previousRole = String(roleRes.rows[0].role);
      await tx.execute(
        stmt(
          `INSERT INTO wz_roles(project_id, user_id, role, can_approve)
           VALUES(?, ?, ?, 0)
           ON CONFLICT(project_id, user_id) DO UPDATE SET role=excluded.role`,
          input.projectId,
          input.userId,
          input.projectRole,
        ),
      );
    } else {
      fail('Project role storage is not available yet.', 503);
    }

    await tx.execute(
      audit(
        actor,
        'projects',
        input.projectId,
        'direct_assignment_role_updated',
        { userId: input.userId, projectRole: previousRole },
        { userId: input.userId, projectRole: input.projectRole },
      ),
    );

    await tx.commit();

    return {
      saved: true,
      projectId: input.projectId,
      userId: input.userId,
      projectRole: input.projectRole,
      previousRole,
      message: `Updated ${String(userRow.name)}'s role to ${input.projectRole}.`,
    };
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

