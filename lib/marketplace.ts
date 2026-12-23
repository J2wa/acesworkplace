import { z } from 'zod';
import { all, audit, fail, id, one, stmt } from './auth';
import { employeeOnboarding, ensureContracts } from './contracts';
import { day } from './core.mjs';
import { getClient } from './database';
import { ensureUnifiedSchema } from './unified-schema';
import { type Actor, guard, transaction } from './wz-access';

export const MARKETPLACE_STATUSES = [
  'submitted',
  'under_review',
  'shortlisted',
  'accepted',
  'waitlisted',
  'not_selected',
  'withdrawn',
] as const;

export const MARKETPLACE_STATUS_LABELS: Record<string, string> = {
  submitted: 'Submitted',
  under_review: 'Under Review',
  shortlisted: 'Shortlisted',
  accepted: 'Accepted',
  waitlisted: 'Waitlisted',
  not_selected: 'Not Selected',
  withdrawn: 'Withdrawn',
};

const questionSchema = z
  .object({
    id: z.string().trim().min(1).max(60),
    label: z.string().trim().min(1).max(200),
    required: z.boolean().optional().default(false),
  })
  .strict();

const openingUpsertSchema = z
  .object({
    projectId: z.string().trim().min(1).max(100),
    isOpen: z.boolean(),
    roleTitle: z.string().trim().max(150).default(''),
    projectRole: z.enum(['Contributor', 'Lead', 'QA', 'Manager']).default('Contributor'),
    publicDescription: z.string().trim().max(4000).default(''),
    requirements: z.string().trim().max(3000).default(''),
    expectedWorkload: z.string().trim().max(200).default(''),
    totalSlots: z.number().int().min(0).max(10000),
    expectedStartDate: z.string().date().or(z.literal('')).default(''),
    expectedEndDate: z.string().date().or(z.literal('')).default(''),
    applicationDeadline: z.string().date().or(z.literal('')).default(''),
    eligibilityCriteria: z.string().trim().max(1000).default(''),
    visibility: z.enum(['all', 'groups']).default('all'),
    talentGroups: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    questions: z.array(questionSchema).max(10).default([]),
  })
  .strict();

const applySchema = z
  .object({
    projectId: z.string().trim().min(1).max(100),
    availabilityNote: z.string().trim().max(1000).default(''),
    experienceNote: z.string().trim().max(2000).default(''),
    answers: z.record(z.string(), z.string().max(1000)).default({}),
  })
  .strict();

const reviewSchema = z
  .object({
    projectId: z.string().trim().min(1).max(100),
    applicationIds: z.array(z.string().uuid()).min(1).max(50),
    decision: z.enum(['under_review', 'shortlisted', 'accepted', 'waitlisted', 'not_selected']),
    decisionNote: z.string().trim().max(1000).default(''),
  })
  .strict();

function parseJsonArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function parseQuestions(raw: unknown): Array<{ id: string; label: string; required: boolean }> {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((q) => q && typeof q === 'object' && typeof q.id === 'string' && typeof q.label === 'string')
      .map((q) => ({ id: q.id, label: q.label, required: Boolean(q.required) }));
  } catch {
    return [];
  }
}

function matchesTalentGroups(
  visibility: string,
  talentGroups: string[],
  department: unknown,
  skills: unknown,
): boolean {
  if (visibility !== 'groups') return true;
  if (!talentGroups.length) return false;
  const hay = new Set<string>();
  if (typeof department === 'string' && department.trim()) {
    hay.add(department.trim().toLowerCase());
  }
  if (typeof skills === 'string' && skills.trim()) {
    for (const token of skills.split(/[,|]/)) {
      const clean = token.trim().toLowerCase();
      if (clean) hay.add(clean);
    }
  }
  return talentGroups.some((g) => hay.has(g.trim().toLowerCase()));
}

async function isEligibleEmployee(userId: string): Promise<{ ok: boolean; reason?: string }> {
  const u = await one(
    `SELECT u.id, u.role, u.active, u.password_hash, u.google_sub,
            EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id) AS deleted,
            EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id) AS exited,
            EXISTS(SELECT 1 FROM p5_people p WHERE p.employee=u.id AND p.restricted=1) AS restricted
     FROM users u WHERE u.id = ? LIMIT 1`,
    userId,
  );
  if (!u || Number(u.active) !== 1 || Number(u.deleted) === 1) {
    return { ok: false, reason: 'inactive_account' };
  }
  if (Number(u.exited) === 1) return { ok: false, reason: 'exited_account' };
  if (Number(u.restricted) === 1) return { ok: false, reason: 'onboarding_restricted' };
  if (String(u.role) === 'EMPLOYEE') {
    if (!u.password_hash && !u.google_sub) return { ok: false, reason: 'missing_credentials' };
    const ob = await employeeOnboarding({ id: userId, role: 'EMPLOYEE' });
    if (ob.requires_password_change || ob.requires_contract_signature) {
      return { ok: false, reason: 'onboarding_incomplete' };
    }
  }
  return { ok: true };
}

export async function listAdminOpenings() {
  await ensureUnifiedSchema();
  const rows = await all(
    `SELECT p.id AS project_id, p.name AS project_name, p.description AS project_description,
            p.status AS project_status, p.pay_basis, p.rate_cents, p.color,
            coalesce(o.is_open, 0) AS is_open,
            coalesce(o.role_title, '') AS role_title,
            coalesce(o.project_role, 'Contributor') AS project_role,
            coalesce(o.public_description, p.description) AS public_description,
            coalesce(o.requirements, '') AS requirements,
            coalesce(o.expected_workload, '') AS expected_workload,
            coalesce(o.total_slots, 0) AS total_slots,
            coalesce(o.expected_start_date, '') AS expected_start_date,
            coalesce(o.expected_end_date, '') AS expected_end_date,
            coalesce(o.application_deadline, '') AS application_deadline,
            coalesce(o.eligibility_criteria, '') AS eligibility_criteria,
            coalesce(o.visibility, 'all') AS visibility,
            coalesce(o.talent_groups_json, '[]') AS talent_groups_json,
            coalesce(o.questions_json, '[]') AS questions_json,
            o.updated_at,
            (SELECT count(*) FROM wz_project_applications a WHERE a.project_id = p.id) AS total_applications,
            (SELECT count(*) FROM wz_project_applications a WHERE a.project_id = p.id AND a.status IN ('submitted','under_review')) AS pending_applications,
            (SELECT count(*) FROM wz_project_applications a WHERE a.project_id = p.id AND a.status = 'shortlisted') AS shortlisted_applications,
            (SELECT count(*) FROM wz_project_applications a WHERE a.project_id = p.id AND a.status = 'accepted') AS accepted_applications,
            (SELECT count(*) FROM wz_project_applications a WHERE a.project_id = p.id AND a.status = 'waitlisted') AS waitlisted_applications
     FROM projects p
     LEFT JOIN wz_project_openings o ON o.project_id = p.id
     WHERE NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)
     ORDER BY p.status = 'active' DESC, p.name ASC`,
  );
  return {
    openings: rows.map((r) => {
      const totalSlots = Number(r.total_slots ?? 0);
      const accepted = Number(r.accepted_applications ?? 0);
      return {
        projectId: String(r.project_id),
        projectName: String(r.project_name),
        projectStatus: String(r.project_status),
        payBasis: String(r.pay_basis),
        rateCents: Number(r.rate_cents ?? 0),
        color: String(r.color),
        isOpen: Number(r.is_open ?? 0) === 1,
        roleTitle: String(r.role_title || ''),
        projectRole: String(r.project_role || 'Contributor'),
        publicDescription: String(r.public_description || ''),
        requirements: String(r.requirements || ''),
        expectedWorkload: String(r.expected_workload || ''),
        totalSlots,
        acceptedCount: accepted,
        remainingSlots: Math.max(0, totalSlots - accepted),
        expectedStartDate: String(r.expected_start_date || ''),
        expectedEndDate: String(r.expected_end_date || ''),
        applicationDeadline: String(r.application_deadline || ''),
        eligibilityCriteria: String(r.eligibility_criteria || ''),
        visibility: String(r.visibility || 'all'),
        talentGroups: parseJsonArray(r.talent_groups_json),
        questions: parseQuestions(r.questions_json),
        totalApplications: Number(r.total_applications ?? 0),
        pendingApplications: Number(r.pending_applications ?? 0),
        shortlistedApplications: Number(r.shortlisted_applications ?? 0),
        waitlistedApplications: Number(r.waitlisted_applications ?? 0),
        updatedAt: r.updated_at ? Number(r.updated_at) : null,
      };
    }),
  };
}

export async function upsertProjectOpening(actor: Actor, rawInput: unknown) {
  await ensureUnifiedSchema();
  const b = openingUpsertSchema.parse(rawInput);
  if (b.expectedStartDate && b.expectedEndDate && b.expectedStartDate > b.expectedEndDate) {
    fail('Expected start date must be on or before end date.', 400);
  }
  if (b.isOpen && b.totalSlots < 1) {
    fail('Set at least 1 available slot before opening applications.', 400);
  }

  const now = Date.now();
  let newlyOpened = false;
  let projectName = '';

  await transaction(true, async (tx) => {
    const project = (
      await tx.execute(
        stmt(
          `SELECT id, name, status FROM projects
           WHERE id = ? AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=projects.id)`,
          b.projectId,
        ),
      )
    ).rows[0];
    guard(project, 'Project not found.', 404);
    if (b.isOpen) guard(String(project.status) === 'active', 'Only active projects can be opened for applications.', 409);
    projectName = String(project.name);

    const acceptedCount = Number(
      (
        await tx.execute(
          stmt(
            `SELECT count(*) AS n FROM wz_project_applications WHERE project_id=? AND status='accepted'`,
            b.projectId,
          ),
        )
      ).rows[0]?.n ?? 0,
    );
    if (b.totalSlots < acceptedCount) {
      fail(`Total slots cannot be lower than already accepted participants (${acceptedCount}).`, 409);
    }

    const prev = (
      await tx.execute(stmt('SELECT is_open FROM wz_project_openings WHERE project_id=?', b.projectId))
    ).rows[0];
    newlyOpened = b.isOpen && Number(prev?.is_open ?? 0) !== 1;

    await tx.execute(
      stmt(
        `INSERT INTO wz_project_openings(
          project_id, is_open, role_title, project_role, public_description, requirements,
          expected_workload, total_slots, expected_start_date, expected_end_date,
          application_deadline, eligibility_criteria, visibility, talent_groups_json,
          questions_json, updated_by, updated_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(project_id) DO UPDATE SET
          is_open=excluded.is_open,
          role_title=excluded.role_title,
          project_role=excluded.project_role,
          public_description=excluded.public_description,
          requirements=excluded.requirements,
          expected_workload=excluded.expected_workload,
          total_slots=excluded.total_slots,
          expected_start_date=excluded.expected_start_date,
          expected_end_date=excluded.expected_end_date,
          application_deadline=excluded.application_deadline,
          eligibility_criteria=excluded.eligibility_criteria,
          visibility=excluded.visibility,
          talent_groups_json=excluded.talent_groups_json,
          questions_json=excluded.questions_json,
          updated_by=excluded.updated_by,
          updated_at=excluded.updated_at`,
        b.projectId,
        b.isOpen ? 1 : 0,
        b.roleTitle,
        b.projectRole,
        b.publicDescription,
        b.requirements,
        b.expectedWorkload,
        b.totalSlots,
        b.expectedStartDate,
        b.expectedEndDate,
        b.applicationDeadline,
        b.eligibilityCriteria,
        b.visibility,
        JSON.stringify(b.talentGroups),
        JSON.stringify(b.questions),
        actor.id,
        now,
      ),
    );

    if (newlyOpened) {
      // Notify eligible active participants not already assigned to the project.
      const candidates = (
        await tx.execute(
          stmt(
            `SELECT u.id, s.department, s.skills
             FROM users u
             LEFT JOIN wz_staff s ON s.user_id = u.id
             WHERE u.role = 'EMPLOYEE' AND u.active = 1
               AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id)
               AND NOT EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id)
               AND NOT EXISTS(SELECT 1 FROM p5_people p WHERE p.employee=u.id AND p.restricted=1)
               AND NOT EXISTS(SELECT 1 FROM project_assignments pa WHERE pa.project_id=? AND pa.user_id=u.id)`,
            b.projectId,
          ),
        )
      ).rows;
      for (const cand of candidates) {
        if (matchesTalentGroups(b.visibility, b.talentGroups, cand.department, cand.skills)) {
          await tx.execute(
            stmt(
              `INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created)
               VALUES(?,?,'Marketplace',?,'Available projects',?)`,
              String(cand.id),
              b.projectId,
              `New opening: ${projectName}${b.roleTitle ? ` — ${b.roleTitle}` : ''}`,
              now,
            ),
          );
        }
      }
    }

    await tx.execute(
      audit(actor, 'project_opening', b.projectId, prev ? 'updated' : 'created', prev ?? null, {
        isOpen: b.isOpen,
        totalSlots: b.totalSlots,
        visibility: b.visibility,
        projectRole: b.projectRole,
      }),
    );
  });

  return { saved: true, projectId: b.projectId, isOpen: b.isOpen, newlyOpened };
}

export async function listProjectApplicantsForAdmin(projectId: string) {
  await ensureUnifiedSchema();
  const opening = await one(
    `SELECT o.*, p.name AS project_name,
            (SELECT count(*) FROM wz_project_applications a WHERE a.project_id=o.project_id AND a.status='accepted') AS accepted_count
     FROM wz_project_openings o
     JOIN projects p ON p.id = o.project_id
     WHERE o.project_id = ?`,
    projectId,
  );
  if (!opening) {
    const project = await one('SELECT id, name FROM projects WHERE id=?', projectId);
    guard(project, 'Project not found.', 404);
    return {
      projectId,
      projectName: String(project.name),
      isOpen: false,
      totalSlots: 0,
      acceptedCount: 0,
      remainingSlots: 0,
      applicants: [],
    };
  }

  const rows = await all(
    `SELECT a.*, u.name AS user_name, u.email AS user_email, u.active AS user_active,
            s.department, s.skills, s.availability,
            EXISTS(SELECT 1 FROM project_assignments pa WHERE pa.project_id=a.project_id AND pa.user_id=a.user_id) AS already_assigned
     FROM wz_project_applications a
     JOIN users u ON u.id = a.user_id
     LEFT JOIN wz_staff s ON s.user_id = u.id
     WHERE a.project_id = ?
     ORDER BY a.created_at ASC`,
    projectId,
  );

  const applicants = [];
  for (const r of rows) {
    const elig = await isEligibleEmployee(String(r.user_id));
    let answers: Record<string, string> = {};
    try {
      const parsed = JSON.parse(String(r.answers_json || '{}'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) answers = parsed;
    } catch {
      answers = {};
    }
    applicants.push({
      id: String(r.id),
      projectId: String(r.project_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userEmail: String(r.user_email),
      userActive: Number(r.user_active) === 1,
      department: typeof r.department === 'string' ? r.department : '',
      skills: typeof r.skills === 'string' ? r.skills : '',
      status: String(r.status),
      statusLabel: MARKETPLACE_STATUS_LABELS[String(r.status)] || String(r.status),
      availabilityNote: String(r.availability_note || ''),
      experienceNote: String(r.experience_note || ''),
      answers,
      decisionNote: String(r.decision_note || ''),
      alreadyAssigned: Number(r.already_assigned) === 1,
      eligible: elig.ok,
      eligibilityBlocker: elig.reason ?? null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    });
  }

  const totalSlots = Number(opening.total_slots ?? 0);
  const acceptedCount = Number(opening.accepted_count ?? 0);

  return {
    projectId,
    projectName: String(opening.project_name),
    isOpen: Number(opening.is_open ?? 0) === 1,
    totalSlots,
    acceptedCount,
    remainingSlots: Math.max(0, totalSlots - acceptedCount),
    questions: parseQuestions(opening.questions_json),
    applicants,
  };
}

export async function reviewMarketplaceApplications(actor: Actor, rawInput: unknown) {
  await ensureContracts();
  await ensureUnifiedSchema();
  const b = reviewSchema.parse(rawInput);
  const now = Date.now();
  const updated: Array<{ id: string; status: string; userId: string }> = [];
  const conflicts: Array<{ id: string; reason: string }> = [];

  for (const appId of [...new Set(b.applicationIds)]) {
    if (b.decision === 'accepted') {
      const txRes = await transaction(true, async (tx) => {
        const app = (
          await tx.execute(
            stmt(
              `SELECT a.*, p.name AS project_name, p.status AS project_status,
                      o.total_slots, o.project_role
               FROM wz_project_applications a
               JOIN projects p ON p.id = a.project_id
               JOIN wz_project_openings o ON o.project_id = a.project_id
               WHERE a.id = ? AND a.project_id = ? LIMIT 1`,
              appId,
              b.projectId,
            ),
          )
        ).rows[0];
        if (!app) return { ok: false as const, reason: 'not_found' };
        if (String(app.status) === 'withdrawn') return { ok: false as const, reason: 'withdrawn' };
        if (String(app.status) === 'accepted') return { ok: true as const, userId: String(app.user_id), already: true };
        if (String(app.project_status) !== 'active') return { ok: false as const, reason: 'project_inactive' };

        const userRow = (
          await tx.execute(
            stmt(
              `SELECT u.id, u.role, u.active, u.password_hash, u.google_sub,
                      EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id) AS deleted,
                      EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id) AS exited,
                      EXISTS(SELECT 1 FROM p5_people p WHERE p.employee=u.id AND p.restricted=1) AS restricted,
                      (SELECT count(*) FROM contract_templates t WHERE NOT EXISTS (
                        SELECT 1 FROM contract_assignments ca JOIN contract_signatures cs ON cs.assignment_id=ca.id
                        WHERE ca.template_id=t.id AND ca.user_id=u.id
                      )) AS unsigned_contracts
               FROM users u WHERE u.id=? LIMIT 1`,
              app.user_id,
            ),
          )
        ).rows[0];
        if (
          !userRow ||
          Number(userRow.active) !== 1 ||
          Number(userRow.deleted) === 1 ||
          Number(userRow.exited) === 1 ||
          Number(userRow.restricted) === 1 ||
          Number(userRow.unsigned_contracts) > 0 ||
          (String(userRow.role) === 'EMPLOYEE' && !userRow.password_hash && !userRow.google_sub)
        ) {
          return { ok: false as const, reason: 'participant_ineligible' };
        }

        // Atomic capacity check inside the write transaction prevents concurrent oversubscription.
        const atomicUpdate = await tx.execute(
          stmt(
            `UPDATE wz_project_applications
             SET status='accepted', decision_note=?, reviewed_by=?, reviewed_at=?, updated_at=?
             WHERE id=? AND project_id=? AND status NOT IN ('accepted','withdrawn')
               AND (
                 SELECT count(*) FROM wz_project_applications
                 WHERE project_id=? AND status='accepted'
               ) < (
                 SELECT total_slots FROM wz_project_openings WHERE project_id=?
               )`,
            b.decisionNote,
            actor.id,
            now,
            now,
            appId,
            b.projectId,
            b.projectId,
            b.projectId,
          ),
        );
        if (!atomicUpdate.rowsAffected) {
          return { ok: false as const, reason: 'capacity_full' };
        }

        await tx.execute(
          stmt(
            'INSERT OR IGNORE INTO project_assignments(project_id,user_id) VALUES(?,?)',
            b.projectId,
            app.user_id,
          ),
        );
        await tx.execute(
          stmt(
            'INSERT OR IGNORE INTO wz_roles(project_id,user_id,role,can_approve) VALUES(?,?,?,0)',
            b.projectId,
            app.user_id,
            String(app.project_role || 'Contributor'),
          ),
        );
        await tx.execute(
          stmt(
            `INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created)
             VALUES(?,?,'Marketplace',?,'Projects',?)`,
            app.user_id,
            b.projectId,
            `Application accepted: ${app.project_name}`,
            now,
          ),
        );
        await tx.execute(
          audit(actor, 'project_application', appId, 'accepted', { status: app.status }, {
            status: 'accepted',
            projectId: b.projectId,
            userId: app.user_id,
          }),
        );
        return { ok: true as const, userId: String(app.user_id), already: false };
      });
      if (txRes.ok) {
        updated.push({ id: appId, status: 'accepted', userId: txRes.userId });
      } else {
        conflicts.push({ id: appId, reason: txRes.reason });
      }
      continue;
    }

    const app = await one(
      `SELECT a.*, p.name AS project_name FROM wz_project_applications a
       JOIN projects p ON p.id = a.project_id
       WHERE a.id=? AND a.project_id=? LIMIT 1`,
      appId,
      b.projectId,
    );
    if (!app) {
      conflicts.push({ id: appId, reason: 'not_found' });
      continue;
    }
    if (String(app.status) === 'withdrawn' || String(app.status) === 'accepted') {
      conflicts.push({ id: appId, reason: 'invalid_transition' });
      continue;
    }

    await getClient().batch(
      [
        stmt(
          `UPDATE wz_project_applications
           SET status=?, decision_note=?, reviewed_by=?, reviewed_at=?, updated_at=?
           WHERE id=? AND project_id=?`,
          b.decision,
          b.decisionNote,
          actor.id,
          now,
          now,
          appId,
          b.projectId,
        ),
        stmt(
          `INSERT INTO wz_alerts(recipient,scope,kind,title,destination,created)
           VALUES(?,?,'Marketplace',?,'Available projects',?)`,
          app.user_id,
          b.projectId,
          `Application ${MARKETPLACE_STATUS_LABELS[b.decision]}: ${app.project_name}`,
          now,
        ),
        audit(actor, 'project_application', appId, b.decision, { status: app.status }, {
          status: b.decision,
          projectId: b.projectId,
        }),
      ],
      'write',
    );
    updated.push({ id: appId, status: b.decision, userId: String(app.user_id) });
  }

  if (b.applicationIds.length === 1 && updated.length === 0 && conflicts.length === 1) {
    const reason = conflicts[0].reason;
    if (reason === 'capacity_full') fail('All slots for this project are already filled.', 409);
    if (reason === 'participant_ineligible') fail('Participant must be active, onboarded, and have signed contracts before acceptance.', 409);
    if (reason === 'not_found') fail('Application not found.', 404);
    fail('This application cannot transition to the requested status.', 409);
  }

  return { updated, conflicts };
}

/**
 * Participant-facing available project listings.
 * NEVER exposes client_rate_cents, work account credentials, unassigned tasks,
 * or other applicants' information.
 */
export async function listAvailableProjectsForUser(u: Actor) {
  await ensureUnifiedSchema();
  const today = day();
  const staff = await one('SELECT department, skills FROM wz_staff WHERE user_id=?', u.id);
  const rows = await all(
    `SELECT o.project_id, p.name AS project_name, p.pay_basis, p.rate_cents, p.color,
            o.role_title, o.project_role, o.public_description, o.requirements,
            o.expected_workload, o.total_slots, o.expected_start_date, o.expected_end_date,
            o.application_deadline, o.eligibility_criteria, o.visibility,
            o.talent_groups_json, o.questions_json,
            (SELECT count(*) FROM wz_project_applications a WHERE a.project_id = o.project_id AND a.status = 'accepted') AS accepted_count,
            (SELECT status FROM wz_project_applications a WHERE a.project_id = o.project_id AND a.user_id = ? LIMIT 1) AS my_status,
            (SELECT id FROM wz_project_applications a WHERE a.project_id = o.project_id AND a.user_id = ? LIMIT 1) AS my_application_id,
            EXISTS(SELECT 1 FROM project_assignments pa WHERE pa.project_id = o.project_id AND pa.user_id = ?) AS already_assigned
     FROM wz_project_openings o
     JOIN projects p ON p.id = o.project_id
     WHERE o.is_open = 1
       AND p.status = 'active'
       AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)
       AND (o.application_deadline = '' OR o.application_deadline >= ?)
     ORDER BY o.updated_at DESC, p.name ASC`,
    u.id,
    u.id,
    u.id,
    today,
  );

  const projects = rows
    .filter((r) => {
      const groups = parseJsonArray(r.talent_groups_json);
      return matchesTalentGroups(String(r.visibility || 'all'), groups, staff?.department, staff?.skills);
    })
    .map((r) => {
      const totalSlots = Number(r.total_slots ?? 0);
      const accepted = Number(r.accepted_count ?? 0);
      const remainingSlots = Math.max(0, totalSlots - accepted);
      return {
        projectId: String(r.project_id),
        projectName: String(r.project_name),
        roleTitle: String(r.role_title || String(r.project_role || 'Contributor')),
        projectRole: String(r.project_role || 'Contributor'),
        description: String(r.public_description || ''),
        requirements: String(r.requirements || ''),
        payBasis: String(r.pay_basis),
        rateCents: Number(r.rate_cents ?? 0),
        color: String(r.color),
        expectedWorkload: String(r.expected_workload || ''),
        totalSlots,
        remainingSlots,
        expectedStartDate: String(r.expected_start_date || ''),
        expectedEndDate: String(r.expected_end_date || ''),
        applicationDeadline: String(r.application_deadline || ''),
        eligibilityCriteria: String(r.eligibility_criteria || ''),
        questions: parseQuestions(r.questions_json),
        myApplicationStatus: r.my_status ? String(r.my_status) : null,
        myApplicationId: r.my_application_id ? String(r.my_application_id) : null,
        alreadyAssigned: Number(r.already_assigned) === 1,
      };
    })
    .filter((p) => p.remainingSlots > 0 || p.myApplicationStatus !== null || p.alreadyAssigned);

  return { projects };
}

export async function listMyProjectApplications(u: Actor) {
  await ensureUnifiedSchema();
  const rows = await all(
    `SELECT a.id, a.project_id, a.status, a.availability_note, a.experience_note,
            a.decision_note, a.created_at, a.updated_at,
            p.name AS project_name, p.pay_basis, p.rate_cents, p.color,
            o.role_title, o.expected_workload, o.expected_start_date, o.expected_end_date,
            EXISTS(SELECT 1 FROM project_assignments pa WHERE pa.project_id=a.project_id AND pa.user_id=a.user_id) AS assigned
     FROM wz_project_applications a
     JOIN projects p ON p.id = a.project_id
     LEFT JOIN wz_project_openings o ON o.project_id = a.project_id
     WHERE a.user_id = ?
     ORDER BY a.updated_at DESC`,
    u.id,
  );
  return {
    applications: rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      projectName: String(r.project_name),
      roleTitle: String(r.role_title || 'Contributor'),
      payBasis: String(r.pay_basis),
      rateCents: Number(r.rate_cents ?? 0),
      color: String(r.color),
      expectedWorkload: String(r.expected_workload || ''),
      status: String(r.status),
      statusLabel: MARKETPLACE_STATUS_LABELS[String(r.status)] || String(r.status),
      availabilityNote: String(r.availability_note || ''),
      experienceNote: String(r.experience_note || ''),
      decisionNote: String(r.decision_note || ''),
      assigned: Number(r.assigned) === 1,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
  };
}

export async function applyToInternalProject(u: Actor, rawInput: unknown) {
  await ensureContracts();
  await ensureUnifiedSchema();
  const b = applySchema.parse(rawInput);

  const elig = await isEligibleEmployee(u.id);
  guard(elig.ok, 'Your account must be active and fully onboarded before applying to projects.', 403);

  const today = day();
  const now = Date.now();
  const applicationId = id();

  await transaction(true, async (tx) => {
    const opening = (
      await tx.execute(
        stmt(
          `SELECT o.*, p.name AS project_name, p.status AS project_status,
                  (SELECT count(*) FROM wz_project_applications a WHERE a.project_id=o.project_id AND a.status='accepted') AS accepted_count
           FROM wz_project_openings o
           JOIN projects p ON p.id = o.project_id
           WHERE o.project_id = ?
             AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)
           LIMIT 1`,
          b.projectId,
        ),
      )
    ).rows[0];
    guard(
      opening && Number(opening.is_open) === 1 && String(opening.project_status) === 'active',
      'This project is not currently open for applications.',
      403,
    );
    if (opening.application_deadline && String(opening.application_deadline) < today) {
      fail('The application deadline for this project has passed.', 403);
    }
    if (Number(opening.accepted_count) >= Number(opening.total_slots)) {
      fail('All slots for this project are currently filled.', 409);
    }

    const staff = (
      await tx.execute(stmt('SELECT department, skills FROM wz_staff WHERE user_id=?', u.id))
    ).rows[0];
    const groups = parseJsonArray(opening.talent_groups_json);
    guard(
      matchesTalentGroups(String(opening.visibility || 'all'), groups, staff?.department, staff?.skills),
      'You are not eligible for this project opening.',
      403,
    );

    const assigned = (
      await tx.execute(
        stmt('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', b.projectId, u.id),
      )
    ).rows[0];
    if (assigned) fail('You are already assigned to this project.', 409);

    const questions = parseQuestions(opening.questions_json);
    const cleanAnswers: Record<string, string> = {};
    for (const q of questions) {
      const val = (b.answers[q.id] || '').trim();
      if (q.required && !val) fail(`Please answer: ${q.label}`, 400);
      if (val) cleanAnswers[q.id] = val.slice(0, 1000);
    }

    const existing = (
      await tx.execute(
        stmt('SELECT id, status FROM wz_project_applications WHERE project_id=? AND user_id=?', b.projectId, u.id),
      )
    ).rows[0];
    if (existing) {
      if (String(existing.status) !== 'withdrawn') {
        fail('You already have an active application for this project.', 409);
      }
      await tx.execute(
        stmt(
          `UPDATE wz_project_applications
           SET status='submitted', availability_note=?, experience_note=?, answers_json=?,
               decision_note='', reviewed_by=NULL, reviewed_at=NULL, updated_at=?
           WHERE id=? AND user_id=?`,
          b.availabilityNote,
          b.experienceNote,
          JSON.stringify(cleanAnswers),
          now,
          existing.id,
          u.id,
        ),
      );
      await tx.execute(
        audit(u, 'project_application', String(existing.id), 'reapplied', { status: 'withdrawn' }, {
          projectId: b.projectId,
          status: 'submitted',
        }),
      );
      return;
    }

    await tx.execute(
      stmt(
        `INSERT INTO wz_project_applications(
          id, project_id, user_id, status, availability_note, experience_note,
          answers_json, decision_note, reviewed_by, reviewed_at, created_at, updated_at
        ) VALUES(?,?,?,'submitted',?,?,?,'',NULL,NULL,?,?)`,
        applicationId,
        b.projectId,
        u.id,
        b.availabilityNote,
        b.experienceNote,
        JSON.stringify(cleanAnswers),
        now,
        now,
      ),
    );
    await tx.execute(
      audit(u, 'project_application', applicationId, 'submitted', null, {
        projectId: b.projectId,
        status: 'submitted',
      }),
    );
  });

  return { applied: true, projectId: b.projectId, status: 'submitted' };
}

export async function withdrawInternalApplication(u: Actor, rawInput: unknown) {
  await ensureUnifiedSchema();
  const { applicationId } = z.object({ applicationId: z.string().uuid() }).strict().parse(rawInput);
  const now = Date.now();
  await transaction(true, async (tx) => {
    const res = await tx.execute(
      stmt(
        `UPDATE wz_project_applications
         SET status='withdrawn', updated_at=?
         WHERE id=? AND user_id=? AND status IN ('submitted','under_review','shortlisted','waitlisted')
         RETURNING project_id`,
        now,
        applicationId,
        u.id,
      ),
    );
    guard(res.rows.length > 0, 'Only your own pending applications can be withdrawn.', 409);
    await tx.execute(
      audit(u, 'project_application', applicationId, 'withdrawn', null, {
        projectId: res.rows[0].project_id,
      }),
    );
  });
  return { withdrawn: true, applicationId };
}
