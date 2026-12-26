import { createHash, createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  all,
  audit,
  config,
  constantEqual,
  id,
  loginResponse,
  one,
  sha,
  stmt,
  hashPassword,
  fail,
} from './auth';
import { ensureContracts, employeeOnboarding } from './contracts';
import { getClient } from './database';
import { ensureDirectAssignmentSchema } from './direct-assignment';
import { isLiveOnboardingMailEnabled, isUnifiedRecruitmentEnabled } from './feature-flags';
import {
  DEFAULT_CAREERS_URL,
  DEFAULT_RECRUITMENT_REPLY_TO,
  renderOnboardingEmail,
  sanitizeAdminWelcomeNote,
  type OnboardingEmailTemplateType,
} from './onboarding-email-templates';
import { parsePeerOrigin } from './service-origins';
import { ensureUnifiedSchema } from './unified-schema';
import { type Actor, guard, transaction } from './wz-access';
import { reserved } from './wz-owner.mjs';

const ONBOARDING_TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours
const ACTIVE_STATUS_SQL = `status NOT IN ('active_assigned','expired','failed','withdrawn','cancelled')`;
const PROJECT_ROLES = ['Contributor', 'Lead', 'QA', 'Manager'] as const;
const TERMINAL_OR_FAILED = new Set(['expired', 'failed', 'withdrawn', 'cancelled']);

export const ONBOARDING_STATUS_LABELS: Record<string, string> = {
  shortlisted: 'Shortlisted',
  onboarding_invited: 'Onboarding invited',
  email_verified: 'Email verified',
  contract_pending: 'Contract pending',
  ready_for_activation: 'Ready for activation',
  active_assigned: 'Active / Assigned',
  expired: 'Expired',
  failed: 'Failed',
  withdrawn: 'Withdrawn',
  cancelled: 'Cancelled',
};

export const WORKZONE_ACCOUNT_STATUSES = [
  'no_existing_account',
  'existing_active_account',
  'pending_onboarding',
  'inactive_account',
  'existing_requires_binding',
  'ambiguous_or_unavailable',
] as const;

export type WorkzoneAccountStatus = (typeof WORKZONE_ACCOUNT_STATUSES)[number];

export const WORKZONE_ACCOUNT_STATUS_LABELS: Record<WorkzoneAccountStatus, string> = {
  no_existing_account: 'No existing account',
  existing_active_account: 'Existing active account',
  pending_onboarding: 'Pending onboarding',
  inactive_account: 'Inactive account',
  existing_requires_binding: 'Existing account requires identity binding',
  ambiguous_or_unavailable: 'Ambiguous match / unable to verify',
};

type OnboardingConsent = 'current' | 'missing' | 'withdrawn';

type CareersApplicantRecord = {
  portalApplication?: boolean;
  onboardingConsent?: OnboardingConsent;
  applications?: {
    applicationId: string;
    status: string;
    jobTitle?: string;
    portalApplication?: boolean;
    onboardingConsent?: OnboardingConsent;
  }[];
  applicantId: string;
  fullName: string;
  email: string;
  appliedRole: string | null;
  applicationId: string | null;
  applicationStatus: string | null;
  submittedAt: string | null;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  banned: boolean;
  consent: {
    state: string;
    current: boolean;
    privacyNoticeVersion: string | null;
    decidedAt: string | null;
    withdrawnAt: string | null;
  };
  availability: {
    timeZone: string | null;
    availableHoursPerWeek: number | null;
    confirmedAt: string | null;
    vetting: string;
    skills: string[];
    languages: string[];
  };
  ambiguousIdentity: boolean;
  onboarding: Record<string, unknown> | null;
  blockers: string[];
  eligibleForOnboarding: boolean;
};

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, Math.min(6, local.length - visible.length)))}@${domain}`;
}

export function verifyCareersServiceRequest(req: Request): {
  ok: true;
  delegatedActorId: string | null;
} | { ok: false; response: Response } {
  const configured = process.env.WORKZONE_CAREERS_SERVICE_TOKEN?.trim();
  if (!configured || configured.length < 24) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Careers recruitment service is not configured.', code: 'service_unconfigured' },
        { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
      ),
    };
  }
  const serviceHeader = (req.headers.get('x-aces-service') || '').trim().toLowerCase();
  if (serviceHeader !== 'careers') {
    return {
      ok: false,
      response: Response.json(
        { error: 'Unauthorized service caller.', code: 'invalid_service_identity' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
      ),
    };
  }
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Service authentication required.', code: 'missing_service_token' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      ),
    };
  }
  const presented = authHeader.slice('Bearer '.length).trim();
  const digestA = createHash('sha256').update(presented).digest('hex');
  const digestB = createHash('sha256').update(configured).digest('hex');
  if (!presented || !constantEqual(digestA, digestB)) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Invalid service credentials.', code: 'invalid_service_token' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      ),
    };
  }
  const rawActor = (req.headers.get('x-aces-actor-id') || '').trim();
  const delegatedActorId = /^[a-zA-Z0-9_-]{2,80}$/.test(rawActor) ? rawActor : null;
  return { ok: true, delegatedActorId };
}

function careersConfig() {
  const origin = parsePeerOrigin(process.env.CAREERS_ORIGIN);
  const token = process.env.CAREERS_WORKZONE_SERVICE_TOKEN?.trim() || '';
  if (!origin || token.length < 24) {
    fail('Careers recruitment integration is not configured.', 503);
  }
  return { origin, token };
}

type CareersCallError = Error & { status?: number; httpStatus?: number; code?: string };

function careersCallError(message: string, status: number, httpStatus?: number, code?: string): CareersCallError {
  const err = new Error(message) as CareersCallError;
  err.status = status;
  err.httpStatus = httpStatus;
  err.code = code;
  return err;
}

async function callCareers<T>(
  path: string,
  method: 'GET' | 'POST',
  actorId: string,
  body?: unknown,
): Promise<T> {
  const { origin, token } = careersConfig();
  let res: Response;
  try {
    res = await fetch(`${origin}${path}`, {
      method,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: {
        'x-aces-service': 'workzone',
        'x-aces-actor-id': actorId,
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw careersCallError('ACES Careers service is currently unavailable. Please retry.', 503, 0, 'network_error');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) {
    const mapped = res.status === 404 ? 404 : res.status === 403 ? 403 : res.status === 409 ? 409 : 503;
    const code = typeof data?.code === 'string' && /^[a-z0-9_]{2,64}$/i.test(data.code) ? data.code : `http_${res.status}`;
    throw careersCallError(
      data?.error || 'ACES Careers rejected the request.',
      mapped,
      res.status,
      code,
    );
  }
  return data;
}

type IdentityResolution =
  | {
      resolution: 'new_pending_account';
      existingWorkzoneUserId: null;
      existingOnboardingStatus: string | null;
      blockers: string[];
    }
  | {
      resolution: 'existing_verified_link';
      existingWorkzoneUserId: string;
      existingWorkzoneEmail: string;
      existingOnboardingStatus: string | null;
      blockers: string[];
    }
  | {
      resolution: 'conflict_ambiguous';
      existingWorkzoneUserId: string | null;
      existingOnboardingStatus: string | null;
      blockers: string[];
    }
  | {
      resolution: 'blocked';
      existingWorkzoneUserId: string | null;
      existingOnboardingStatus: string | null;
      blockers: string[];
    };

// This field is sourced only from the authenticated Careers read. The admin
// supplies an application ID, never its source or a consent override.
function isPortalApplication(record: CareersApplicantRecord) {
  return record.portalApplication === true && Boolean(record.applicationId) &&
    ['submitted', 'reviewing', 'shortlisted', 'hired', 'not_selected'].includes(record.applicationStatus ?? '');
}

// The top-level decision belongs only to Careers' default application.
// A different selection must use its own decision, including withdrawals.
function selectApplication(person: CareersApplicantRecord, applicationId: string) {
  if (person.applicationId === applicationId) return person;
  const chosen = person.applications?.find(a => a.applicationId === applicationId);
  if (!chosen) fail('Select an application belonging to this candidate.', 409);
  return {
    ...person,
    applicationId,
    applicationStatus: chosen.status,
    appliedRole: chosen.jobTitle ?? null,
    portalApplication: chosen.portalApplication === true,
    onboardingConsent: chosen.onboardingConsent,
  };
}

function onboardingConsent(person: CareersApplicantRecord): OnboardingConsent {
  if (person.consent.state === 'withdrawn') return 'withdrawn';
  // Older Careers responses have no scoped field. Keep their original check.
  if (person.onboardingConsent === undefined) return person.consent.current === true ? 'current' : 'missing';
  return person.onboardingConsent;
}

async function recheckOnboarding(ob: Record<string, unknown>, actorId: string) {
  const { applicant } = await callCareers<{ applicant: CareersApplicantRecord }>(
    `/api/v1/workzone/recruitment/applicants/${encodeURIComponent(String(ob.applicant_id))}`,
    'GET', actorId,
  );
  const selected = selectApplication(applicant, String(ob.application_id));
  guard(selected.applicantId === ob.applicant_id && !selected.banned && !selected.ambiguousIdentity &&
    (isPortalApplication(selected) || selected.applicationStatus === 'shortlisted') &&
    selected.email.trim().toLowerCase() === String(ob.applicant_email).trim().toLowerCase(),
    'Recheck the applicant, email and application in Careers.', 409);
  guard(isPortalApplication(selected) || onboardingConsent(selected) === 'current', 'Onboarding consent is missing, outdated or withdrawn.', 409);
  return selected;
}

async function resolveApplicantIdentity(applicant: CareersApplicantRecord): Promise<IdentityResolution> {
  const blockers: string[] = [];
  if (applicant.banned) blockers.push('account_banned');
  if (!isPortalApplication(applicant)) {
    const consent = onboardingConsent(applicant);
    if (consent === 'withdrawn') blockers.push('consent_withdrawn');
    else if (consent !== 'current') blockers.push('consent_missing_or_legacy');
    if (applicant.applicationStatus !== 'shortlisted') blockers.push('not_shortlisted');
  }
  if (applicant.ambiguousIdentity) blockers.push('ambiguous_identity');

  const activeOnboarding = await one(
    `SELECT id, status FROM wz_recruitment_onboardings WHERE applicant_id=? AND ${ACTIVE_STATUS_SQL} LIMIT 1`,
    applicant.applicantId,
  );
  if (activeOnboarding) {
    blockers.push('duplicate_active_onboarding');
  }

  // Check established verified identity binding first.
  const binding = await one(
    `SELECT p.employee, p.approved_by, p.restricted, u.email, u.role, u.active,
            (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL) AS has_login,
            EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id) AS deleted,
            EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id) AS exited
     FROM p5_people p
     JOIN users u ON u.id = p.employee
     WHERE p.person = ?
     LIMIT 1`,
    applicant.applicantId,
  );

  if (binding) {
    if (!binding.approved_by) {
      blockers.push('pending_identity_link_approval');
      return {
        resolution: 'conflict_ambiguous',
        existingWorkzoneUserId: String(binding.employee),
        existingOnboardingStatus: activeOnboarding ? String(activeOnboarding.status) : null,
        blockers,
      };
    }
    if (
      Number(binding.active) !== 1 || Number(binding.restricted) !== 0 || !Number(binding.has_login) ||
      reserved(String(binding.email)) || String(binding.email).trim().toLowerCase() !== applicant.email.trim().toLowerCase() ||
      Number(binding.deleted) === 1 ||
      Number(binding.exited) === 1 ||
      String(binding.role) !== 'EMPLOYEE'
    ) {
      blockers.push('linked_account_unavailable');
      return {
        resolution: 'blocked',
        existingWorkzoneUserId: String(binding.employee),
        existingOnboardingStatus: activeOnboarding ? String(activeOnboarding.status) : null,
        blockers,
      };
    }
    return {
      resolution: blockers.length === 0 ? 'existing_verified_link' : 'blocked',
      existingWorkzoneUserId: String(binding.employee),
      existingWorkzoneEmail: String(binding.email),
      existingOnboardingStatus: activeOnboarding ? String(activeOnboarding.status) : null,
      blockers,
    };
  }

  // Never silently link or merge accounts solely because email strings match!
  const normalizedEmail = applicant.email.trim().toLowerCase();
  if (reserved(normalizedEmail)) {
    blockers.push('reserved_or_admin_email_conflict');
    return {
      resolution: 'conflict_ambiguous',
      existingWorkzoneUserId: null,
      existingOnboardingStatus: activeOnboarding ? String(activeOnboarding.status) : null,
      blockers,
    };
  }

  const emailMatch = await one(
    `SELECT id, role, active FROM users WHERE lower(trim(email)) = ? LIMIT 1`,
    normalizedEmail,
  );
  if (emailMatch) {
    blockers.push(
      String(emailMatch.role) === 'ADMIN'
        ? 'reserved_or_admin_email_conflict'
        : 'existing_email_unlinked_requires_binding',
    );
    return {
      resolution: 'conflict_ambiguous',
      existingWorkzoneUserId: String(emailMatch.id),
      existingOnboardingStatus: activeOnboarding ? String(activeOnboarding.status) : null,
      blockers,
    };
  }

  if (blockers.length > 0) {
    return {
      resolution: 'blocked',
      existingWorkzoneUserId: null,
      existingOnboardingStatus: activeOnboarding ? String(activeOnboarding.status) : null,
      blockers,
    };
  }

  return {
    resolution: 'new_pending_account',
    existingWorkzoneUserId: null,
    existingOnboardingStatus: null,
    blockers: [],
  };
}

// A matching address only permits an administrator to review the pair.
async function reviewableEmployee(person: CareersApplicantRecord) {
  const email = person.email.trim().toLowerCase();
  if (!person.emailVerified || person.banned || person.ambiguousIdentity || reserved(email) ||
      (!isPortalApplication(person) && !person.applications?.some(a => a.portalApplication === true && a.applicationId) &&
        onboardingConsent(person) !== 'current')) return null;
  const rows = await all(
    `SELECT u.id,u.name,u.email FROM users u
     WHERE lower(trim(u.email))=? AND u.role='EMPLOYEE' AND u.active=1
       AND (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL)
       AND NOT EXISTS(SELECT 1 FROM users other WHERE other.id<>u.id AND lower(trim(other.email))=lower(trim(u.email)))
       AND NOT EXISTS(SELECT 1 FROM p5_people WHERE person=? OR employee=u.id)
       AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
       AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)
       AND NOT EXISTS(SELECT 1 FROM wz_recruitment_onboardings WHERE (applicant_id=? OR workzone_user_id=u.id) AND ${ACTIVE_STATUS_SQL})`,
    email,person.applicantId,person.applicantId);
  const match = rows[0];
  return match ? {id:String(match.id),name:String(match.name),email:String(match.email)} : null;
}

export async function approveEmployeeLink(
  actor: Actor,
  input: unknown,
  opts?: { delegatedActorId?: string | null },
) {
  guard(actor.role==='ADMIN');
  const b=z.object({applicantId:z.string().min(1).max(100).regex(/^[\w-]+$/),
    employeeId:z.string().min(1).max(100), email:z.string().email(),
    employeeName:z.string().max(250), applicantName:z.string().max(250), confirmed:z.literal(true)}).strict().parse(input);
  await ensureUnifiedSchema();
  const {applicant}=await callCareers<{applicant:CareersApplicantRecord}>(
    '/api/v1/workzone/recruitment/applicants/'+encodeURIComponent(b.applicantId),'GET',actor.id);
  const candidate=await reviewableEmployee(applicant);
  const normalizedEmail = b.email.trim().toLowerCase();
  guard(candidate && applicant.applicantId===b.applicantId && applicant.fullName===b.applicantName &&
    candidate.id===b.employeeId && candidate.name===b.employeeName && candidate.email.trim().toLowerCase()===normalizedEmail,
    'The identities changed or could not be verified. Refresh Recruitment.',409);
  await transaction(true,async tx=>{
    const inserted=await tx.execute(stmt(
      `INSERT OR IGNORE INTO p5_people(person,employee,approved_by,restricted)
       SELECT ?,u.id,?,0 FROM users u WHERE u.id=? AND lower(trim(u.email))=lower(trim(?)) AND u.name=? AND u.active=1 AND u.role='EMPLOYEE'
        AND (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL)
        AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='ADMIN' AND active=1)
        AND NOT EXISTS(SELECT 1 FROM users other WHERE other.id<>u.id AND lower(trim(other.email))=lower(trim(u.email)))
        AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)
        AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
        AND NOT EXISTS(SELECT 1 FROM wz_recruitment_onboardings WHERE (applicant_id=? OR workzone_user_id=u.id) AND ${ACTIVE_STATUS_SQL})`,
      b.applicantId,actor.id,b.employeeId,normalizedEmail,b.employeeName,actor.id,b.applicantId));
    guard(inserted.rowsAffected===1,'An account is already linked or unavailable.',409);
    await tx.execute(audit(actor,'recruitment_link',b.applicantId,'employee_link_approved',null,{
      employeeId:b.employeeId,
      ...(opts?.delegatedActorId ? { delegatedActorId: opts.delegatedActorId } : {}),
    }));
  });
  return {linked:true};
}

export async function approveEmployeeLinkFromService(
  delegatedActorId: string | null,
  input: unknown,
) {
  await ensureUnifiedSchema();
  const adminId = await resolveInvitingAdminId(delegatedActorId);
  const adminRow = await one(
    `SELECT id, role, email FROM users WHERE id=? AND role='ADMIN' AND active=1 LIMIT 1`,
    adminId,
  );
  guard(adminRow, 'No active Workzone administrator is available to approve this link.', 503);
  return approveEmployeeLink(
    {
      id: String(adminRow.id),
      role: String(adminRow.role),
      email: String(adminRow.email),
    },
    input,
    { delegatedActorId },
  );
}

const accountDetectionInputSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        key: z.string().trim().min(1).max(160),
        applicantId: z
          .string()
          .trim()
          .regex(/^[a-zA-Z0-9_-]{1,100}$/)
          .nullable()
          .optional(),
        email: z.string().max(254).nullable().optional(),
        careersAmbiguousIdentity: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(100),
  mode: z.enum(['auto', 'manual', 'batch']).optional().default('auto'),
  source: z.enum(['applications', 'talent_bench', 'recruiter_contacts']).optional(),
});

export type DetectedWorkzoneAccountSummary = {
  workzoneUserId: string;
  displayName: string;
  maskedEmail: string;
  accountActive: boolean;
  hasLoginCredentials: boolean;
  role: 'EMPLOYEE';
  onboardingStatus: string | null;
  onboardingId: string | null;
  assignedProjectCount: number;
  assignedProjects: Array<{ projectId: string; name: string; role: string }>;
  signedContractCount: number;
  unsignedContractCount: number;
  linkReviewEligible: boolean;
};

export type DetectedWorkzoneAccountItem = {
  key: string;
  applicantId: string | null;
  status: WorkzoneAccountStatus;
  statusLabel: string;
  reasonCode: string;
  verifiedBinding: boolean;
  canOnboardNew: boolean;
  canReviewExisting: boolean;
  workzoneAccount: DetectedWorkzoneAccountSummary | null;
};

function makeEmptyAccountCounts(): Record<WorkzoneAccountStatus, number> {
  return {
    no_existing_account: 0,
    existing_active_account: 0,
    pending_onboarding: 0,
    inactive_account: 0,
    existing_requires_binding: 0,
    ambiguous_or_unavailable: 0,
  };
}

function minimalWorkzoneSummary(
  row: {
    id: string;
    name: string;
    email: string;
    active: boolean;
    hasLogin: boolean;
    onboardingStatus: string | null;
    onboardingId: string | null;
    linkReviewEligible: boolean;
  },
): DetectedWorkzoneAccountSummary {
  return {
    workzoneUserId: row.id,
    displayName: row.name,
    maskedEmail: maskEmail(row.email),
    accountActive: row.active,
    hasLoginCredentials: row.hasLogin,
    role: 'EMPLOYEE',
    onboardingStatus: row.onboardingStatus,
    onboardingId: row.onboardingId,
    assignedProjectCount: 0,
    assignedProjects: [],
    signedContractCount: 0,
    unsignedContractCount: 0,
    linkReviewEligible: row.linkReviewEligible,
  };
}

export async function detectWorkzoneAccountsBatch(
  delegatedActorId: string | null,
  rawInput: unknown,
) {
  await ensureContracts();
  await ensureUnifiedSchema();
  const parsed = accountDetectionInputSchema.parse(rawInput);
  const batchId = id();
  const results: DetectedWorkzoneAccountItem[] = [];
  const counts = makeEmptyAccountCounts();

  const totalTemplateRow = await one(`SELECT count(*) AS n FROM contract_templates`);
  const totalTemplates = Number(totalTemplateRow?.n ?? 0);

  for (const item of parsed.items) {
    const applicantId = item.applicantId ?? null;
    const rawEmail = typeof item.email === 'string' ? item.email.trim().toLowerCase() : '';
    const emailCheck = rawEmail ? z.string().email().safeParse(rawEmail) : null;
    const normalizedEmail = emailCheck?.success ? rawEmail : '';

    const push = (
      status: WorkzoneAccountStatus,
      reasonCode: string,
      opts: {
        verifiedBinding?: boolean;
        canOnboardNew?: boolean;
        canReviewExisting?: boolean;
        workzoneAccount?: DetectedWorkzoneAccountSummary | null;
      } = {},
    ) => {
      counts[status]++;
      results.push({
        key: item.key,
        applicantId,
        status,
        statusLabel: WORKZONE_ACCOUNT_STATUS_LABELS[status],
        reasonCode,
        verifiedBinding: Boolean(opts.verifiedBinding),
        canOnboardNew: Boolean(opts.canOnboardNew),
        canReviewExisting: Boolean(opts.canReviewExisting),
        workzoneAccount: opts.workzoneAccount ?? null,
      });
    };

    if (item.careersAmbiguousIdentity === true) {
      push('ambiguous_or_unavailable', 'careers_ambiguous_identity');
      continue;
    }

    if ((rawEmail && !normalizedEmail) || (!applicantId && !normalizedEmail)) {
      push('ambiguous_or_unavailable', 'invalid_lookup_input');
      continue;
    }

    let resolved = false;

    if (applicantId) {
      const binding = await one(
        `SELECT p.employee, p.approved_by, p.restricted, u.name, u.email, u.role, u.active,
                (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL) AS has_login,
                EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id) AS deleted,
                EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id) AS exited
         FROM p5_people p
         JOIN users u ON u.id = p.employee
         WHERE p.person = ?
         LIMIT 1`,
        applicantId,
      );

      const activeObByApplicant = await one(
        `SELECT id, status, identity_resolution
         FROM wz_recruitment_onboardings
         WHERE applicant_id = ? AND ${ACTIVE_STATUS_SQL}
         ORDER BY updated_at DESC
         LIMIT 1`,
        applicantId,
      );

      if (binding) {
        resolved = true;
        const bindingEmail = String(binding.email).trim().toLowerCase();
        const bindingUserId = String(binding.employee);
        const bindingName = String(binding.name);
        const bindingActive = Number(binding.active) === 1;
        const bindingHasLogin = Number(binding.has_login) === 1;
        const bindingRestricted = Number(binding.restricted) === 1;
        const bindingDeleted = Number(binding.deleted) === 1;
        const bindingExited = Number(binding.exited) === 1;

        if (String(binding.role) !== 'EMPLOYEE' || reserved(bindingEmail)) {
          push('ambiguous_or_unavailable', 'reserved_or_admin_account');
          continue;
        }

        if (!binding.approved_by) {
          push('existing_requires_binding', 'pending_identity_link_approval', {
            verifiedBinding: false,
            canOnboardNew: false,
            canReviewExisting: true,
            workzoneAccount: minimalWorkzoneSummary({
              id: bindingUserId,
              name: bindingName,
              email: bindingEmail,
              active: bindingActive && !bindingDeleted && !bindingExited,
              hasLogin: bindingHasLogin,
              onboardingStatus: activeObByApplicant ? String(activeObByApplicant.status) : null,
              onboardingId: activeObByApplicant ? String(activeObByApplicant.id) : null,
              linkReviewEligible: false,
            }),
          });
          continue;
        }

        if (normalizedEmail && normalizedEmail !== bindingEmail) {
          push('ambiguous_or_unavailable', 'verified_binding_email_mismatch', {
            verifiedBinding: true,
            canOnboardNew: false,
            canReviewExisting: false,
            workzoneAccount: null,
          });
          continue;
        }

        if (!bindingActive || bindingDeleted || bindingExited) {
          const reasonCode = bindingDeleted
            ? 'deleted_user'
            : bindingExited
              ? 'exited_employee'
              : 'inactive_user';
          push('inactive_account', reasonCode, {
            verifiedBinding: true,
            canOnboardNew: false,
            canReviewExisting: true,
            workzoneAccount: minimalWorkzoneSummary({
              id: bindingUserId,
              name: bindingName,
              email: bindingEmail,
              active: false,
              hasLogin: bindingHasLogin,
              onboardingStatus: activeObByApplicant ? String(activeObByApplicant.status) : null,
              onboardingId: activeObByApplicant ? String(activeObByApplicant.id) : null,
              linkReviewEligible: false,
            }),
          });
          continue;
        }

        const activeOb =
          activeObByApplicant ??
          (await one(
            `SELECT id, status, identity_resolution
             FROM wz_recruitment_onboardings
             WHERE workzone_user_id = ? AND ${ACTIVE_STATUS_SQL}
             ORDER BY updated_at DESC
             LIMIT 1`,
            bindingUserId,
          ));

        if (
          activeOb &&
          (String(activeOb.identity_resolution) === 'new_pending_account' ||
            bindingRestricted ||
            !bindingHasLogin)
        ) {
          push('pending_onboarding', `active_onboarding_${String(activeOb.status)}`, {
            verifiedBinding: true,
            canOnboardNew: false,
            canReviewExisting: true,
            workzoneAccount: minimalWorkzoneSummary({
              id: bindingUserId,
              name: bindingName,
              email: bindingEmail,
              active: true,
              hasLogin: bindingHasLogin,
              onboardingStatus: String(activeOb.status),
              onboardingId: String(activeOb.id),
              linkReviewEligible: false,
            }),
          });
          continue;
        }

        if (bindingRestricted || !bindingHasLogin) {
          const latestOb = await one(
            `SELECT id, status FROM wz_recruitment_onboardings
             WHERE workzone_user_id = ?
             ORDER BY updated_at DESC
             LIMIT 1`,
            bindingUserId,
          );
          if (latestOb && TERMINAL_OR_FAILED.has(String(latestOb.status))) {
            push('inactive_account', 'onboarding_incomplete_inactive', {
              verifiedBinding: true,
              canOnboardNew: false,
              canReviewExisting: true,
              workzoneAccount: minimalWorkzoneSummary({
                id: bindingUserId,
                name: bindingName,
                email: bindingEmail,
                active: true,
                hasLogin: bindingHasLogin,
                onboardingStatus: String(latestOb.status),
                onboardingId: String(latestOb.id),
                linkReviewEligible: false,
              }),
            });
          } else {
            push('pending_onboarding', 'pending_account_setup', {
              verifiedBinding: true,
              canOnboardNew: false,
              canReviewExisting: true,
              workzoneAccount: minimalWorkzoneSummary({
                id: bindingUserId,
                name: bindingName,
                email: bindingEmail,
                active: true,
                hasLogin: bindingHasLogin,
                onboardingStatus: latestOb ? String(latestOb.status) : null,
                onboardingId: latestOb ? String(latestOb.id) : null,
                linkReviewEligible: false,
              }),
            });
          }
          continue;
        }

        const projectRows = await all(
          `SELECT pa.project_id, p.name, coalesce(r.role, 'Contributor') AS role
           FROM project_assignments pa
           JOIN projects p ON p.id = pa.project_id
           LEFT JOIN wz_roles r ON r.project_id = pa.project_id AND r.user_id = pa.user_id
           WHERE pa.user_id = ?
             AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)
           ORDER BY p.name ASC`,
          bindingUserId,
        );
        const signedRow = await one(
          `SELECT count(DISTINCT ca.template_id) AS n
           FROM contract_assignments ca
           JOIN contract_signatures cs ON cs.assignment_id = ca.id
           JOIN contract_templates t ON t.id = ca.template_id
           WHERE ca.user_id = ?`,
          bindingUserId,
        );
        const signedContractCount = Number(signedRow?.n ?? 0);
        const unsignedContractCount = Math.max(0, totalTemplates - signedContractCount);

        push('existing_active_account', 'verified_active_employee', {
          verifiedBinding: true,
          canOnboardNew: false,
          canReviewExisting: true,
          workzoneAccount: {
            workzoneUserId: bindingUserId,
            displayName: bindingName,
            maskedEmail: maskEmail(bindingEmail),
            accountActive: true,
            hasLoginCredentials: true,
            role: 'EMPLOYEE',
            onboardingStatus: activeOb ? String(activeOb.status) : null,
            onboardingId: activeOb ? String(activeOb.id) : null,
            assignedProjectCount: projectRows.length,
            assignedProjects: projectRows.map((p) => ({
              projectId: String(p.project_id),
              name: String(p.name),
              role: String(p.role),
            })),
            signedContractCount,
            unsignedContractCount,
            linkReviewEligible: false,
          },
        });
        continue;
      }

      if (activeObByApplicant) {
        resolved = true;
        push('pending_onboarding', `active_onboarding_${String(activeObByApplicant.status)}`, {
          verifiedBinding: false,
          canOnboardNew: false,
          canReviewExisting: true,
          workzoneAccount: null,
        });
        continue;
      }
    }

    if (resolved) continue;

    if (!normalizedEmail) {
      push('ambiguous_or_unavailable', 'missing_email');
      continue;
    }

    if (reserved(normalizedEmail)) {
      push('ambiguous_or_unavailable', 'reserved_or_admin_account');
      continue;
    }

    const matches = await all(
      `SELECT u.id, u.name, u.email, u.role, u.active,
              (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL) AS has_login,
              EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id) AS deleted,
              EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=u.id) AS exited,
              p.person AS bound_person,
              p.approved_by AS bound_approved_by,
              p.restricted AS bound_restricted
       FROM users u
       LEFT JOIN p5_people p ON p.employee = u.id
       WHERE lower(trim(u.email)) = ?`,
      normalizedEmail,
    );

    if (matches.length === 0) {
      const emailOb = await one(
        `SELECT id, status FROM wz_recruitment_onboardings
         WHERE lower(trim(applicant_email)) = ? AND ${ACTIVE_STATUS_SQL}
         ORDER BY updated_at DESC
         LIMIT 1`,
        normalizedEmail,
      );
      if (emailOb) {
        push('pending_onboarding', 'active_onboarding_email_match', {
          verifiedBinding: false,
          canOnboardNew: false,
          canReviewExisting: true,
          workzoneAccount: null,
        });
      } else {
        push('no_existing_account', 'no_match', {
          verifiedBinding: false,
          canOnboardNew: true,
          canReviewExisting: false,
          workzoneAccount: null,
        });
      }
      continue;
    }

    if (matches.length > 1) {
      push('ambiguous_or_unavailable', 'multiple_email_matches');
      continue;
    }

    const u = matches[0];
    const userId = String(u.id);
    const userName = String(u.name);
    const userEmail = String(u.email).trim().toLowerCase();
    const userActive = Number(u.active) === 1;
    const userHasLogin = Number(u.has_login) === 1;
    const userDeleted = Number(u.deleted) === 1;
    const userExited = Number(u.exited) === 1;
    const boundPerson = u.bound_person ? String(u.bound_person) : null;
    const boundRestricted = Number(u.bound_restricted ?? 0) === 1;

    if (String(u.role) !== 'EMPLOYEE') {
      push('ambiguous_or_unavailable', 'reserved_or_admin_account');
      continue;
    }

    if (boundPerson && applicantId && boundPerson !== applicantId) {
      push('ambiguous_or_unavailable', 'bound_to_different_applicant');
      continue;
    }

    if (!userActive || userDeleted || userExited) {
      const reasonCode = userDeleted
        ? 'deleted_user'
        : userExited
          ? 'exited_employee'
          : 'inactive_user';
      push('inactive_account', reasonCode, {
        verifiedBinding: false,
        canOnboardNew: false,
        canReviewExisting: true,
        workzoneAccount: minimalWorkzoneSummary({
          id: userId,
          name: userName,
          email: userEmail,
          active: false,
          hasLogin: userHasLogin,
          onboardingStatus: null,
          onboardingId: null,
          linkReviewEligible: false,
        }),
      });
      continue;
    }

    const activeOb = await one(
      `SELECT id, status, identity_resolution
       FROM wz_recruitment_onboardings
       WHERE workzone_user_id = ? AND ${ACTIVE_STATUS_SQL}
       ORDER BY updated_at DESC
       LIMIT 1`,
      userId,
    );

    if (
      activeOb &&
      (String(activeOb.identity_resolution) === 'new_pending_account' ||
        !userHasLogin ||
        boundRestricted)
    ) {
      push('pending_onboarding', `active_onboarding_${String(activeOb.status)}`, {
        verifiedBinding: false,
        canOnboardNew: false,
        canReviewExisting: true,
        workzoneAccount: minimalWorkzoneSummary({
          id: userId,
          name: userName,
          email: userEmail,
          active: true,
          hasLogin: userHasLogin,
          onboardingStatus: String(activeOb.status),
          onboardingId: String(activeOb.id),
          linkReviewEligible: false,
        }),
      });
      continue;
    }

    if (!userHasLogin || boundRestricted) {
      const latestOb = await one(
        `SELECT id, status FROM wz_recruitment_onboardings
         WHERE workzone_user_id = ?
         ORDER BY updated_at DESC
         LIMIT 1`,
        userId,
      );
      if (latestOb && TERMINAL_OR_FAILED.has(String(latestOb.status))) {
        push('inactive_account', 'onboarding_incomplete_inactive', {
          verifiedBinding: false,
          canOnboardNew: false,
          canReviewExisting: true,
          workzoneAccount: minimalWorkzoneSummary({
            id: userId,
            name: userName,
            email: userEmail,
            active: true,
            hasLogin: userHasLogin,
            onboardingStatus: String(latestOb.status),
            onboardingId: String(latestOb.id),
            linkReviewEligible: false,
          }),
        });
      } else {
        push('pending_onboarding', 'pending_account_setup', {
          verifiedBinding: false,
          canOnboardNew: false,
          canReviewExisting: true,
          workzoneAccount: minimalWorkzoneSummary({
            id: userId,
            name: userName,
            email: userEmail,
            active: true,
            hasLogin: userHasLogin,
            onboardingStatus: latestOb ? String(latestOb.status) : null,
            onboardingId: latestOb ? String(latestOb.id) : null,
            linkReviewEligible: false,
          }),
        });
      }
      continue;
    }

    push('existing_requires_binding', 'unlinked_email_match', {
      verifiedBinding: false,
      canOnboardNew: false,
      canReviewExisting: true,
      workzoneAccount: minimalWorkzoneSummary({
        id: userId,
        name: userName,
        email: userEmail,
        active: true,
        hasLogin: true,
        onboardingStatus: activeOb ? String(activeOb.status) : null,
        onboardingId: null,
        linkReviewEligible: Boolean(applicantId && !boundPerson && !activeOb),
      }),
    });
  }

  const auditAdmin = await one(
    `SELECT id FROM users WHERE role='ADMIN' AND active=1 ORDER BY created_at ASC LIMIT 1`,
  );
  await stmt(
    `INSERT INTO audit_log(id,actor_id,entity,entity_id,action,before_json,after_json,created_at)
     VALUES(?,?,?,?,?,?,?,?)`,
    id(),
    auditAdmin ? String(auditAdmin.id) : null,
    'recruitment_account_detection',
    batchId,
    'account_status_batch_checked',
    null,
    JSON.stringify({
      delegatedActorId,
      mode: parsed.mode,
      source: parsed.source ?? null,
      requestedCount: parsed.items.length,
      counts,
    }),
    Date.now(),
  ).run();

  return {
    batchId,
    checkedAt: new Date().toISOString(),
    counts,
    items: results,
  };
}

export async function listActiveRecruitmentProjects() {
  await ensureUnifiedSchema();
  return all(
    `SELECT p.id, p.name, p.status,
            json_extract(s.data, '$.category') AS category
     FROM projects p
     LEFT JOIN wz_spaces s ON s.scope = p.id
     WHERE p.status = 'active'
       AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)
     ORDER BY p.name ASC`,
  );
}

export async function listCareersApplicantsForAdmin(actor: Actor, sp: URLSearchParams) {
  await ensureUnifiedSchema();
  const qs = new URLSearchParams();
  for (const key of [
    'search',
    'applicationStatus',
    'consentState',
    'emailVerified',
    'onboardingStatus',
    'sort',
    'page',
    'limit',
  ]) {
    const val = sp.get(key);
    if (val) qs.set(key, val);
  }
  const careers = await callCareers<{
    total: number;
    page: number;
    limit: number;
    items: CareersApplicantRecord[];
  }>(`/api/v1/workzone/recruitment/applicants?${qs.toString()}`, 'GET', actor.id);

  const enriched = await Promise.all(
    careers.items.map(async (item) => {
      const resolved = await resolveApplicantIdentity(item);
      return {
        ...item,
        linkCandidate: resolved.blockers.includes('existing_email_unlinked_requires_binding')
          ? await reviewableEmployee(item) : null,
        workzoneResolution: resolved.resolution,
        existingWorkzoneUserId: resolved.existingWorkzoneUserId,
        workzoneBlockers: resolved.blockers,
        canSelectForOnboarding:
          resolved.resolution === 'new_pending_account' ||
          resolved.resolution === 'existing_verified_link',
      };
    }),
  );

  return {
    total: careers.total,
    page: careers.page,
    limit: careers.limit,
    items: enriched,
    projects: await listActiveRecruitmentProjects(),
  };
}

export async function listWorkzoneOnboardings() {
  await ensureUnifiedSchema();
  const rows = await all(
    `SELECT o.*,
            u.name AS workzone_user_name,
            u.email AS workzone_user_email,
            (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL) AS has_credentials,
            (SELECT count(*) FROM contract_templates t
              WHERE NOT EXISTS (
                SELECT 1 FROM contract_assignments ca
                JOIN contract_signatures cs ON cs.assignment_id = ca.id
                WHERE ca.template_id = t.id AND ca.user_id = o.workzone_user_id
              )) AS unsigned_contracts,
            (SELECT state FROM wz_onboarding_mail_outbox m
              WHERE m.onboarding_id = o.id ORDER BY m.created_at DESC LIMIT 1) AS latest_mail_state,
            (SELECT delivery_mode FROM wz_onboarding_mail_outbox m
              WHERE m.onboarding_id = o.id ORDER BY m.created_at DESC LIMIT 1) AS latest_mail_mode,
            (SELECT subject FROM wz_onboarding_mail_outbox m
              WHERE m.onboarding_id = o.id ORDER BY m.created_at DESC LIMIT 1) AS latest_mail_subject,
            (SELECT last_error FROM wz_onboarding_mail_outbox m
              WHERE m.onboarding_id = o.id ORDER BY m.created_at DESC LIMIT 1) AS latest_mail_error,
            (SELECT mock_link_preview FROM wz_onboarding_mail_outbox m
              WHERE m.onboarding_id = o.id ORDER BY m.created_at DESC LIMIT 1) AS mock_link_preview,
            (SELECT count(*) FROM wz_onboarding_events_outbox e
              WHERE e.onboarding_id = o.id AND e.state IN ('pending','failed')) AS pending_sync_events,
            (SELECT count(*) FROM wz_onboarding_events_outbox e
              WHERE e.onboarding_id = o.id AND e.state = 'failed' AND e.last_error LIKE 'rejected_%') AS rejected_sync_events,
            (SELECT last_error FROM wz_onboarding_events_outbox e
              WHERE e.onboarding_id = o.id AND e.state = 'failed' ORDER BY e.updated_at DESC LIMIT 1) AS latest_sync_error
     FROM wz_recruitment_onboardings o
     JOIN users u ON u.id = o.workzone_user_id
     ORDER BY o.updated_at DESC
     LIMIT 100`,
  );
  return {
    items: rows.map((r) => ({
      ...r,
      // Only expose mock link previews in non-hosted local mock environments.
      mock_link_preview:
        !process.env.VERCEL && !isLiveOnboardingMailEnabled() ? r.mock_link_preview : null,
      unsigned_contracts: Number(r.unsigned_contracts ?? 0),
      has_credentials: Number(r.has_credentials ?? 0) === 1,
      pending_sync_events: Number(r.pending_sync_events ?? 0),
      rejected_sync_events: Number(r.rejected_sync_events ?? 0),
      latest_mail_subject: r.latest_mail_subject ? String(r.latest_mail_subject) : null,
      latest_mail_error: r.latest_mail_error ? String(r.latest_mail_error) : null,
      latest_sync_error: r.latest_sync_error ? String(r.latest_sync_error) : null,
      label: ONBOARDING_STATUS_LABELS[String(r.status)] || String(r.status),
    })),
  };
}

const previewInputSchema = z
  .object({
    applicantIds: z.array(z.string().trim().min(1).max(100)).min(1).max(25),
    targetProjectId: z.string().trim().min(1).max(100).nullable().optional(),
    targetProjectRole: z.enum(PROJECT_ROLES).optional().default('Contributor'),
    applicationMap: z.record(z.string(), z.string().max(120)).optional(),
    adminNote: z.string().max(600).nullable().optional(),
  })
  .strict();

const confirmInputSchema = previewInputSchema.extend({
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  confirmed: z.literal(true),
});

export type EmailPreviewMetadata = {
  templateType: OnboardingEmailTemplateType;
  templateLabel: string;
  recipient: string;
  recipientName: string;
  sender: string;
  replyTo: string;
  subject: string;
  projectName: string | null;
  projectRole: string | null;
  adminNote: string | null;
  ctaLabel: string;
  linkPolicyNote: string;
  html: string;
  text: string;
};

async function resolveTargetProject(projectId: string | null | undefined) {
  if (!projectId) return null;
  const project = await one(
    `SELECT id, name, status FROM projects
     WHERE id = ? AND status = 'active'
       AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=projects.id)`,
    projectId,
  );
  if (!project) fail('Select an active, non-deleted target project.', 400);
  return { id: String(project.id), name: String(project.name) };
}

async function hasUnsignedProjectOffer(
  applicantId: string,
  workzoneUserId: string,
  projectId: string | null | undefined,
): Promise<boolean> {
  if (!projectId) return false;
  const row = await one(
    `SELECT 1 FROM p5_assignments a
     WHERE a.project = ?
       AND a.ended IS NULL
       AND a.current_offer IS NOT NULL
       AND (
         a.person = ?
         OR a.person = ?
         OR a.person IN (SELECT person FROM p5_people WHERE employee = ? AND approved_by IS NOT NULL)
       )
       AND NOT EXISTS (
         SELECT 1 FROM p5_decisions d
         WHERE d.offer = a.current_offer AND d.decision = 'sign'
       )
     LIMIT 1`,
    projectId,
    applicantId,
    workzoneUserId,
    workzoneUserId,
  );
  return Boolean(row);
}

type ExistingEmployeeGates = {
  unsignedContracts: number;
  unsignedContractTitles: string[];
  missingProjectAgreement: boolean;
  requiresAgreement: boolean;
  missingAgreementReasons: string[];
  missingAgreementSummary: string | null;
  passwordChangeRequired: boolean;
  capacityBlocked: boolean;
  qualificationBlocked: boolean;
  workforceApprovalRequired: boolean;
  directAssignmentEligible: boolean;
};

async function evaluateExistingEmployeeGates(
  applicantId: string,
  workzoneUserId: string,
  project: { id: string; name: string } | null,
  targetProjectRole: string,
): Promise<ExistingEmployeeGates> {
  const missingTemplates = await all(
    `SELECT t.title FROM contract_templates t
     WHERE NOT EXISTS (
       SELECT 1 FROM contract_assignments a
       JOIN contract_signatures s ON s.assignment_id = a.id
       WHERE a.user_id = ? AND a.template_id = t.id
     )
     ORDER BY t.created_at ASC, t.id ASC`,
    workzoneUserId,
  );
  const unsignedContractTitles = missingTemplates.map((r) => String(r.title));
  const unsignedContracts = unsignedContractTitles.length;

  const missingAgreementReasons: string[] = [];
  if (unsignedContracts > 0) {
    missingAgreementReasons.push(
      unsignedContractTitles.length
        ? unsignedContractTitles.join(', ')
        : `${unsignedContracts} unsigned contractor agreement(s)`,
    );
  }

  let missingProjectAgreement = false;
  let capacityBlocked = false;
  let qualificationBlocked = false;
  let workforceApprovalRequired = false;

  const pwRow = await one(
    'SELECT require_password_change FROM user_onboarding WHERE user_id = ? LIMIT 1',
    workzoneUserId,
  );
  const passwordChangeRequired = Number(pwRow?.require_password_change ?? 0) === 1;

  if (project) {
    const enforcement = Boolean(
      await one("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='p5_membership'"),
    );
    const isLeadsLinked = Boolean(await one('SELECT 1 FROM wz_links WHERE project_id=?', project.id));

    if (isLeadsLinked) {
      const eligible = Boolean(
        await one(
          'SELECT 1 FROM p5_eligible WHERE project_id=? AND employee_id=? AND person_id=?',
          project.id,
          workzoneUserId,
          applicantId,
        ),
      );
      if (!eligible || targetProjectRole !== 'Contributor') {
        missingProjectAgreement = true;
        workforceApprovalRequired = true;
        missingAgreementReasons.push(
          `Signed project-specific agreement and workforce approval for ${project.name}`,
        );
      }
    } else {
      const unsignedOffer = await hasUnsignedProjectOffer(applicantId, workzoneUserId, project.id);
      if (unsignedOffer) {
        missingProjectAgreement = true;
        missingAgreementReasons.push(`Project-specific agreement for ${project.name}`);
      }
      if (enforcement) {
        const hasStaffingNeeds = Boolean(
          await one(
            'SELECT 1 FROM wz_staffing w, json_each(w.needs) WHERE w.project_id=? LIMIT 1',
            project.id,
          ),
        );
        if (hasStaffingNeeds) {
          const eligibleOffer = Boolean(
            await one(
              'SELECT 1 FROM p5_eligible WHERE project_id=? AND employee_id=?',
              project.id,
              workzoneUserId,
            ),
          );
          const passedTest = Boolean(
            await one(
              `SELECT 1 FROM wz_staffing w, json_each(w.needs) n
               JOIN p5_tests pt ON pt.project=w.project_id
                 AND pt.test=json_extract(n.value,'$.qualificationTest')
                 AND pt.passed=1
                 AND (
                   pt.person=?
                   OR pt.person=?
                   OR pt.person IN (SELECT person FROM p5_people WHERE employee=? AND approved_by IS NOT NULL)
                 )
               WHERE w.project_id=? LIMIT 1`,
              workzoneUserId,
              applicantId,
              workzoneUserId,
              project.id,
            ),
          );
          if (!eligibleOffer && !passedTest) {
            qualificationBlocked = true;
          }
        }
      }
    }

    const opening = await one(
      'SELECT total_slots FROM wz_project_openings WHERE project_id=? AND is_open=1',
      project.id,
    );
    if (opening && Number(opening.total_slots) > 0) {
      const filled = Number(
        (
          await one(
            `SELECT count(*) AS n FROM wz_project_applications WHERE project_id=? AND status='accepted'`,
            project.id,
          )
        )?.n ?? 0,
      );
      if (filled >= Number(opening.total_slots)) {
        capacityBlocked = true;
      }
    }
  }

  const requiresAgreement = unsignedContracts > 0 || missingProjectAgreement;
  const missingAgreementSummary = missingAgreementReasons.length
    ? missingAgreementReasons.join('; ')
    : null;
  const directAssignmentEligible = Boolean(
    project &&
      !requiresAgreement &&
      !capacityBlocked &&
      !qualificationBlocked &&
      !passwordChangeRequired &&
      !workforceApprovalRequired,
  );

  return {
    unsignedContracts,
    unsignedContractTitles,
    missingProjectAgreement,
    requiresAgreement,
    missingAgreementReasons,
    missingAgreementSummary,
    passwordChangeRequired,
    capacityBlocked,
    qualificationBlocked,
    workforceApprovalRequired,
    directAssignmentEligible,
  };
}

function buildPreviewHash(
  actorId: string,
  targetProjectId: string | null,
  targetProjectRole: string,
  adminNote: string | null,
  items: {
    applicantId: string;
    applicationId: string | null;
    email: string;
    resolution: string;
    existingWorkzoneUserId: string | null;
    reuseVerified: boolean;
    unsignedContracts: number;
    requiresAgreement: boolean;
    directAssignmentEligible: boolean;
    portalApplication: boolean;
  }[],
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        actorId,
        targetProjectId,
        targetProjectRole,
        adminNote ?? null,
        items.map((i) => [
          i.applicantId,
          i.applicationId,
          i.email,
          i.resolution,
          i.existingWorkzoneUserId,
          i.reuseVerified,
          i.unsignedContracts,
          i.requiresAgreement,
          i.directAssignmentEligible,
          i.portalApplication,
        ]),
      ]),
    )
    .digest('hex');
}

function allowLocalRelayForStaging(): boolean {
  return !process.env.VERCEL && !process.env.VERCEL_ENV && process.env.WORKZONE_ALLOW_LOCAL_RELAY === 'true';
}

function allowLocalResendForStaging(): boolean {
  return !process.env.VERCEL && !process.env.VERCEL_ENV && process.env.WORKZONE_ALLOW_LOCAL_RESEND === 'true';
}

function recruitmentReplyToEmail(): string {
  return config('CAREERS_RECRUITMENT_REPLY_TO') || DEFAULT_RECRUITMENT_REPLY_TO;
}

function emailLogoUrl(): string {
  const careers = parsePeerOrigin(process.env.CAREERS_ORIGIN);
  if (careers && allowLocalRelayForStaging()) return `${careers}/aces-logo.png`;
  return `${careers || DEFAULT_CAREERS_URL}/aces-logo.png`;
}

function previewSenderEmail(): string {
  const from = config('INVITATION_FROM');
  if (from) return from;
  if (config('WORKZONE_ONBOARDING_RELAY_SECRET')) {
    return `ACES Intelligence Recruitment <${recruitmentReplyToEmail()}>`;
  }
  return `ACES Intelligence Recruitment <${recruitmentReplyToEmail()}>`;
}

function resolveDeliveryChannel(): 'careers_relay' | 'workzone_resend' | 'mock_outbox' | 'paused' {
  if (!canIssueInvitation()) return 'paused';
  if (!isLiveOnboardingMailEnabled()) return 'mock_outbox';
  if (config('WORKZONE_ONBOARDING_RELAY_SECRET')) return 'careers_relay';
  return 'workzone_resend';
}

// Hosted mock delivery cannot hand a candidate a usable link. Keep previews
// available, but never create an inaccessible account or revoke a working link.
function canIssueInvitation(): boolean {
  if (process.env.VERCEL_ENV === 'preview') return false;
  if (process.env.VERCEL_ENV !== 'production') return true;
  if (config('WORKZONE_ONBOARDING_RELAY_SECRET')) return isLiveOnboardingMailEnabled() && relayReady();
  return Boolean(isLiveOnboardingMailEnabled() && config('RESEND_API_KEY') &&
    config('INVITATION_FROM') && onboardingBaseUrl().startsWith('https://'));
}

function requireInvitationDelivery() {
  if (!canIssueInvitation()) fail('Invitation delivery is paused. No account or link was changed.', 409);
}

/**
 * Strictly read-only preview of onboarding / assignment changes and exact rendered emails.
 * Never writes DB rows, never mints live tokens, and never sends email.
 */
export async function previewOnboardingBatch(actorId: string, rawInput: unknown) {
  await ensureContracts();
  await ensureUnifiedSchema();
  const b = previewInputSchema.parse(rawInput);
  const adminNote = sanitizeAdminWelcomeNote(b.adminNote);
  const project = await resolveTargetProject(b.targetProjectId);
  if (project && await one("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='p5_membership'")) {
    const isLeadsLinked = Boolean(await one('SELECT 1 FROM wz_links WHERE project_id=?', project.id));
    if (isLeadsLinked) {
      guard(b.targetProjectRole === 'Contributor', 'Select Contributor for a Leads-linked assignment.', 409);
    }
  }
  const uniqueIds = [...new Set(b.applicantIds)].sort();
  const sender = previewSenderEmail();
  const replyTo = recruitmentReplyToEmail();
  const careersOrigin = parsePeerOrigin(process.env.CAREERS_ORIGIN) || DEFAULT_CAREERS_URL;
  const workzoneOrigin = onboardingBaseUrl();
  const logoUrl = emailLogoUrl();

  const items = [];
  for (const applicantId of uniqueIds) {
    if (applicantId.includes('@')) fail('Use stable applicant IDs only.', 400);
    let record: CareersApplicantRecord;
    try {
      const resp = await callCareers<{ applicant: CareersApplicantRecord }>(
        `/api/v1/workzone/recruitment/applicants/${encodeURIComponent(applicantId)}`,
        'GET',
        actorId,
      );
      record = resp.applicant;
    } catch {
      items.push({
        applicantId,
        fullName: 'Unavailable',
        email: '',
        eligible: false,
        reuseVerified: false,
        unsignedContracts: 0,
        requiresAgreement: false,
        directAssignmentEligible: false,
        missingAgreementReasons: [] as string[],
        resolution: 'blocked' as const,
        existingWorkzoneUserId: null,
        emailVerified: false,
        portalApplication: false,
        consentCurrent: false,
        blockers: ['careers_record_unavailable'],
        applicationId: null,
        appliedRole: null,
        emailPreview: null as EmailPreviewMetadata | null,
      });
      continue;
    }
    const selected = b.applicationMap?.[applicantId];
    guard(record.applicantId === applicantId, 'Careers returned a different applicant.', 409);
    if (selected !== undefined) record = selectApplication(record, selected);
    const resolved = await resolveApplicantIdentity(record);
    const existing = resolved.resolution === 'existing_verified_link';
    let unsignedContracts = 0;
    let requiresAgreement = false;
    let directAssignmentEligible = false;
    let missingAgreementReasons: string[] = [];
    let missingAgreementSummary: string | null = null;
    if (existing && resolved.existingWorkzoneUserId) {
      if (!project) resolved.blockers.push('select_additional_project');
      if (project && await one('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', project.id, resolved.existingWorkzoneUserId)) {
        resolved.blockers.push('already_assigned_to_project');
      }
      if (!isPortalApplication(record) && await one("SELECT 1 FROM wz_recruitment_onboardings WHERE applicant_id=? AND application_id=? AND status='active_assigned'", record.applicantId, record.applicationId)) {
        resolved.blockers.push('application_already_activated');
      }
      const gates = await evaluateExistingEmployeeGates(
        record.applicantId,
        resolved.existingWorkzoneUserId,
        project,
        b.targetProjectRole,
      );
      unsignedContracts = gates.unsignedContracts;
      requiresAgreement = gates.requiresAgreement;
      directAssignmentEligible = gates.directAssignmentEligible;
      missingAgreementReasons = gates.missingAgreementReasons;
      missingAgreementSummary = gates.missingAgreementSummary;
    }
    const eligible =
      !resolved.blockers.length &&
      !!record.applicationId &&
      (resolved.resolution === 'new_pending_account' ||
        resolved.resolution === 'existing_verified_link');
    const reuseVerified = existing && record.emailVerified;

    let emailPreview: EmailPreviewMetadata | null = null;
    if (eligible) {
      const templateType: OnboardingEmailTemplateType = !reuseVerified
        ? 'new_applicant_invitation'
        : directAssignmentEligible
          ? 'existing_employee_assignment'
          : 'existing_employee_agreement_required';
      const rendered = renderOnboardingEmail({
        templateType,
        recipientName: record.fullName,
        recipientEmail: record.email,
        targetProjectName: project?.name ?? null,
        targetProjectRole: project ? b.targetProjectRole : null,
        actionUrl:
          templateType === 'new_applicant_invitation'
            ? '#preview-secure-onboarding-link'
            : workzoneOrigin,
        adminNote,
        missingAgreementSummary,
        senderEmail: sender,
        replyToEmail: replyTo,
        logoUrl,
        careersUrl: careersOrigin,
        workzoneUrl: workzoneOrigin,
        isPreview: true,
      });
      emailPreview = {
        templateType: rendered.templateType,
        templateLabel: rendered.templateLabel,
        recipient: record.email.trim().toLowerCase(),
        recipientName: record.fullName,
        sender: rendered.sender,
        replyTo: rendered.replyTo,
        subject: rendered.subject,
        projectName: project?.name ?? null,
        projectRole: project ? b.targetProjectRole : null,
        adminNote,
        ctaLabel: rendered.ctaLabel,
        linkPolicyNote: rendered.linkPolicyNote,
        html: rendered.html,
        text: rendered.text,
      };
    }

    items.push({
      applicantId: record.applicantId,
      fullName: record.fullName,
      email: record.email,
      eligible,
      reuseVerified,
      unsignedContracts,
      requiresAgreement,
      directAssignmentEligible,
      missingAgreementReasons,
      resolution: resolved.resolution,
      existingWorkzoneUserId: resolved.existingWorkzoneUserId,
      emailVerified: record.emailVerified,
      portalApplication: isPortalApplication(record),
      consentCurrent: onboardingConsent(record) === 'current',
      blockers: resolved.blockers,
      applicationId: b.applicationMap?.[applicantId] ?? record.applicationId,
      appliedRole: record.appliedRole,
      emailPreview,
    });
  }

  const eligibleItems = items.filter((i) => i.eligible);
  const previewHash = buildPreviewHash(
    actorId,
    project?.id ?? null,
    b.targetProjectRole,
    adminNote,
    eligibleItems,
  );
  const canSendEmail = canIssueInvitation();
  const deliveryChannel = resolveDeliveryChannel();

  return {
    previewHash,
    canIssueInvitation: canSendEmail || (eligibleItems.length > 0 && eligibleItems.every((i) => i.reuseVerified)),
    deliveryChannel,
    adminNote,
    targetProjectId: project?.id ?? null,
    targetProjectName: project?.name ?? null,
    targetProjectRole: b.targetProjectRole,
    eligibleCount: eligibleItems.length,
    blockedCount: items.length - eligibleItems.length,
    skippedCount: items.length - eligibleItems.length,
    items,
  };
}

function onboardingBaseUrl(): string {
  const raw = config('APP_URL') || 'http://localhost:3000';
  try {
    return new URL(raw).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

function relayEndpointUrl(): string | null {
  const careers = parsePeerOrigin(process.env.CAREERS_ORIGIN);
  if (careers === 'https://careers.acesintelligence.xyz') {
    return 'https://careers.acesintelligence.xyz/api/v1/workzone/recruitment/invitation';
  }
  if (careers && allowLocalRelayForStaging()) {
    try {
      const u = new URL(careers);
      if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
        return `${u.origin}/api/v1/workzone/recruitment/invitation`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function resendEmailsUrl(): string {
  if (allowLocalResendForStaging()) {
    const raw = config('RESEND_API_BASE_URL');
    if (raw) {
      try {
        const u = new URL(raw);
        if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
          return `${u.origin}/emails`;
        }
      } catch {
        // fall through to real Resend endpoint
      }
    }
  }
  return 'https://api.resend.com/emails';
}

function relayReady() {
  const endpoint = relayEndpointUrl();
  const base = onboardingBaseUrl();
  const validBase =
    base === 'https://workplace.acesintelligence.xyz' ||
    (allowLocalRelayForStaging() && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base));
  return Boolean(
    config('WORKZONE_ONBOARDING_RELAY_SECRET').length >= 43 &&
      config('CAREERS_WORKZONE_SERVICE_TOKEN').trim().length >= 24 &&
      endpoint &&
      validBase,
  );
}

function issueKey(mailId: string, live: boolean) {
  const nonce = randomBytes(32).toString('hex');
  const secret = config('WORKZONE_ONBOARDING_RELAY_SECRET');
  const rawToken = live && secret
    ? createHmac('sha256', secret).update('link/v1:' + mailId + ':' + nonce).digest('hex')
    : nonce;
  return { nonce, rawToken };
}

type DeliverOnboardingMailInput = {
  mailRowId: string;
  recipientEmail: string;
  recipientName: string;
  templateType: OnboardingEmailTemplateType;
  linkUrl: string;
  nonce: string;
  applicantId: string;
  applicationId: string | null;
  targetProjectName?: string | null;
  targetProjectRole?: (typeof PROJECT_ROLES)[number] | null;
  adminNote?: string | null;
  missingAgreementSummary?: string | null;
};

async function deliverOnboardingMail(input: DeliverOnboardingMailInput): Promise<{
  state: 'mock_sent' | 'sent' | 'failed';
  error?: string;
  providerId?: string;
}> {
  const {
    mailRowId,
    recipientEmail,
    recipientName,
    templateType,
    linkUrl,
    nonce,
    applicantId,
    applicationId,
    targetProjectName,
    targetProjectRole,
    adminNote,
    missingAgreementSummary,
  } = input;
  const live = isLiveOnboardingMailEnabled();
  const key = config('RESEND_API_KEY');
  const from = config('INVITATION_FROM');
  const now = Date.now();
  if (!live) {
    await stmt(
      `UPDATE wz_onboarding_mail_outbox
       SET state='mock_sent', attempts=attempts+1, updated_at=?
       WHERE id=? AND state='queued'`,
      now,
      mailRowId,
    ).run();
    return { state: 'mock_sent' };
  }
  const cleanNote = sanitizeAdminWelcomeNote(adminNote);
  const secret = config('WORKZONE_ONBOARDING_RELAY_SECRET');
  if (secret) {
    let failure = 'relay_unconfigured';
    let providerId = '';
    const endpoint = relayEndpointUrl();
    if (relayReady() && endpoint && applicationId) {
      // Only the disposable test runner uses the pilot identity. Public deployments
      // never accept an override for the recipient, link host or delivery mode.
      const pilot =
        !process.env.VERCEL &&
        !process.env.VERCEL_ENV &&
        process.env.TURSO_DATABASE_URL?.startsWith('file:') === true &&
        applicantId === 'pilot-candidate' &&
        applicationId === 'pilot-application';
      const body = JSON.stringify({
        mailId: mailRowId,
        nonce,
        applicantId,
        applicationId,
        email: recipientEmail,
        issuedAt: now,
        pilot,
        templateType,
        ...(recipientName ? { recipientName: recipientName.slice(0, 120) } : {}),
        ...(targetProjectName ? { targetProjectName: targetProjectName.slice(0, 160) } : {}),
        ...(targetProjectRole ? { targetProjectRole } : {}),
        ...(cleanNote ? { adminNote: cleanNote } : {}),
        ...(missingAgreementSummary
          ? { missingAgreementSummary: missingAgreementSummary.slice(0, 300) }
          : {}),
      });
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          body,
          signal: AbortSignal.timeout(pilot ? 43000 : 15000),
          headers: {
            'Content-Type': 'application/json',
            'x-aces-service': 'workzone',
            'x-aces-mail-proof': createHmac('sha256', secret).update('request/v1:' + body).digest('hex'),
            Authorization: 'Bearer ' + config('CAREERS_WORKZONE_SERVICE_TOKEN').trim(),
          },
        });
        const result = await response.json().catch(() => ({}));
        if (response.ok && z.string().uuid().safeParse(result.id).success) {
          providerId = result.id;
        } else {
          failure = 'relay_http_' + response.status;
        }
      } catch {
        failure = 'relay_unavailable';
      }
    }
    if (!providerId) {
      await stmt(
        "UPDATE wz_onboarding_mail_outbox SET state='failed', attempts=attempts+1, last_error=?, updated_at=? WHERE id=?",
        failure,
        Date.now(),
        mailRowId,
      ).run();
      return { state: 'failed', error: failure };
    }
    await stmt(
      "UPDATE wz_onboarding_mail_outbox SET state='sent', provider_id=?, attempts=attempts+1, last_error=NULL, updated_at=? WHERE id=?",
      providerId,
      Date.now(),
      mailRowId,
    ).run();
    return { state: 'sent', providerId };
  }

  const workzoneOrigin = onboardingBaseUrl();
  const validActionUrl =
    templateType === 'new_applicant_invitation' ? linkUrl : workzoneOrigin;
  const allowLocalAction =
    allowLocalResendForStaging() &&
    /^http:\/\/(127\.0\.0\.1|localhost):\d+/.test(validActionUrl);
  if (!key || !from || (!validActionUrl.startsWith('https://') && !allowLocalAction)) {
    await stmt(
      `UPDATE wz_onboarding_mail_outbox
       SET state='failed', attempts=attempts+1, last_error='mail_unconfigured', updated_at=?
       WHERE id=?`,
      now,
      mailRowId,
    ).run();
    return { state: 'failed', error: 'mail_unconfigured' };
  }

  const careersOrigin = parsePeerOrigin(process.env.CAREERS_ORIGIN) || DEFAULT_CAREERS_URL;
  const rendered = renderOnboardingEmail({
    templateType,
    recipientName,
    recipientEmail,
    targetProjectName: targetProjectName ?? null,
    targetProjectRole: targetProjectRole ?? null,
    actionUrl: validActionUrl,
    adminNote: cleanNote,
    missingAgreementSummary: missingAgreementSummary ?? null,
    senderEmail: from,
    replyToEmail: recruitmentReplyToEmail(),
    logoUrl: emailLogoUrl(),
    careersUrl: careersOrigin,
    workzoneUrl: workzoneOrigin,
  });

  try {
    const res = await fetch(resendEmailsUrl(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `workzone-onboard/${mailRowId}`,
      },
      body: JSON.stringify({
        from,
        to: [recipientEmail],
        reply_to: rendered.replyTo,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      await stmt(
        `UPDATE wz_onboarding_mail_outbox
         SET state='failed', attempts=attempts+1, last_error=?, updated_at=?
         WHERE id=?`,
        `http_${res.status}`,
        Date.now(),
        mailRowId,
      ).run();
      return { state: 'failed', error: `http_${res.status}` };
    }
    const payload = (await res.json().catch(() => ({}))) as { id?: string };
    await stmt(
      `UPDATE wz_onboarding_mail_outbox
       SET state='sent', provider_id=?, attempts=attempts+1, last_error=NULL, updated_at=?
       WHERE id=?`,
      payload.id ?? null,
      Date.now(),
      mailRowId,
    ).run();
    return { state: 'sent', providerId: payload.id ?? undefined };
  } catch {
    await stmt(
      `UPDATE wz_onboarding_mail_outbox
       SET state='failed', attempts=attempts+1, last_error='network_error', updated_at=?
       WHERE id=?`,
      Date.now(),
      mailRowId,
    ).run();
    return { state: 'failed', error: 'network_error' };
  }
}

export async function flushOnboardingEventsOutbox(actorId: string, limit = 25) {
  await ensureUnifiedSchema();
  const rows = await all(
    `SELECT * FROM wz_onboarding_events_outbox
     WHERE state IN ('pending','failed')
       AND (last_error IS NULL OR last_error NOT LIKE 'rejected_%')
     ORDER BY created_at ASC, sequence ASC
     LIMIT ?`,
    limit,
  );
  let delivered = 0;
  let failed = 0;
  let rejected = 0;
  const retryDelays = [150, 350];

  for (const row of rows) {
    const payload = JSON.parse(String(row.payload_json));
    const envelope = {
      schemaVersion: '1.0',
      id: String(row.id),
      source: 'aces-workzone',
      type: String(row.event_type),
      recordIds: {
        applicantId: String(row.applicant_id),
        onboardingId: String(row.onboarding_id),
        workzoneUserId: payload.workzoneUserId ?? null,
        projectId: payload.projectId ?? null,
        applicationId: payload.applicationId ?? null,
      },
      sequence: Number(row.sequence),
      occurredAt: new Date(Number(row.created_at)).toISOString(),
      payload: {
        onboardingState: payload.onboardingState,
        statusReason: payload.statusReason ?? '',
        targetProjectName: payload.targetProjectName ?? null,
        targetProjectRole: payload.targetProjectRole ?? null,
        ...(payload.emailVerifiedViaLink !== undefined
          ? { emailVerifiedViaLink: Boolean(payload.emailVerifiedViaLink) }
          : {}),
        ...(payload.verifiedEmail ? { verifiedEmail: String(payload.verifiedEmail) } : {}),
      },
    };

    let synced = false;
    let attemptsUsed = 0;
    let permanentRejection: string | null = null;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      attemptsUsed++;
      try {
        await callCareers('/api/v1/workzone/recruitment/events', 'POST', actorId, envelope);
        synced = true;
        break;
      } catch (err) {
        const callErr = err as CareersCallError;
        const httpStatus = Number(callErr?.httpStatus ?? 0);
        const isPermanent = httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429;
        if (isPermanent) {
          const safeCode =
            typeof callErr?.code === 'string' && /^[a-z0-9_]{2,64}$/i.test(callErr.code)
              ? callErr.code
              : `http_${httpStatus}`;
          permanentRejection = `rejected_${httpStatus}_${safeCode}`;
          break;
        }
        if (attempt < retryDelays.length) {
          await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
        }
      }
    }

    if (synced) {
      await stmt(
        `UPDATE wz_onboarding_events_outbox SET state='delivered', attempts=attempts+?, last_error=NULL, updated_at=? WHERE id=?`,
        attemptsUsed,
        Date.now(),
        row.id,
      ).run();
      delivered++;
    } else if (permanentRejection) {
      await getClient().batch(
        [
          stmt(
            `UPDATE wz_onboarding_events_outbox SET state='failed', attempts=attempts+?, last_error=?, updated_at=? WHERE id=?`,
            attemptsUsed,
            permanentRejection,
            Date.now(),
            row.id,
          ),
          audit(
            { id: actorId },
            'recruitment_onboarding',
            String(row.onboarding_id),
            'sync_event_rejected',
            null,
            { eventId: String(row.id), eventType: String(row.event_type), error: permanentRejection },
          ),
        ],
        'write',
      );
      rejected++;
      failed++;
    } else {
      await stmt(
        `UPDATE wz_onboarding_events_outbox SET state='failed', attempts=attempts+?, last_error='careers_sync_unavailable', updated_at=? WHERE id=?`,
        attemptsUsed,
        Date.now(),
        row.id,
      ).run();
      failed++;
    }
  }
  return { attempted: rows.length, delivered, failed, rejected };
}

async function resolveInvitingAdminId(preferredId: string | null | undefined): Promise<string> {
  if (preferredId) {
    const match = await one(
      "SELECT id FROM users WHERE id=? AND role='ADMIN' AND active=1 LIMIT 1",
      preferredId,
    );
    if (match) return String(match.id);
  }
  const owner = await one(
    "SELECT u.id FROM wz_owner o JOIN users u ON u.id=o.user_id WHERE u.role='ADMIN' AND u.active=1 LIMIT 1",
  );
  if (owner) return String(owner.id);
  const anyAdmin = await one("SELECT id FROM users WHERE role='ADMIN' AND active=1 LIMIT 1");
  if (anyAdmin) return String(anyAdmin.id);
  fail('No active Workzone administrator is available to record this onboarding.', 503);
}

async function writeTransactionWithRetry<T>(
  fn: Parameters<typeof transaction<T>>[1],
): Promise<T> {
  const delays = [25, 50, 75];
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction(true, fn);
    } catch (err) {
      const msg = String((err as Error)?.message || '');
      const isBusy = msg.includes('SQLITE_BUSY') || msg.toLowerCase().includes('database is locked');
      if (!isBusy || attempt >= delays.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

export async function confirmOnboardingBatch(
  actorId: string,
  rawInput: unknown,
  opts?: { fromService?: boolean },
) {
  await ensureContracts();
  await ensureUnifiedSchema();
  await ensureDirectAssignmentSchema();
  const b = confirmInputSchema.parse(rawInput);
  const adminNote = sanitizeAdminWelcomeNote(b.adminNote);
  const preview = await previewOnboardingBatch(actorId, {
    applicantIds: b.applicantIds,
    targetProjectId: b.targetProjectId,
    targetProjectRole: b.targetProjectRole,
    applicationMap: b.applicationMap,
    adminNote: b.adminNote,
  });
  if (preview.previewHash !== b.previewHash) {
    fail('Candidate eligibility or target details changed. Review a fresh preview before confirming.', 409);
  }
  if (preview.items.some((item) => item.eligible && !item.reuseVerified)) requireInvitationDelivery();
  const invitingAdminId = opts?.fromService ? await resolveInvitingAdminId(actorId) : actorId;
  const auditActor = { id: invitingAdminId };
  const live = isLiveOnboardingMailEnabled();
  const baseUrl = onboardingBaseUrl();
  const batchId = id();

  const results: Array<{
    applicantId: string;
    fullName?: string;
    email?: string;
    onboardingId?: string;
    workzoneUserId?: string;
    resolution: string;
    emailTemplateType?: OnboardingEmailTemplateType;
    mailState?: string;
    mailError?: string;
    status: string;
    mockLink?: string;
  }> = [];

  for (const item of preview.items) {
    if (!item.eligible) {
      results.push({
        applicantId: item.applicantId,
        fullName: item.fullName,
        email: item.email,
        resolution: item.resolution,
        status: 'skipped',
      });
      continue;
    }

    const mailId = id();
    const { nonce, rawToken } = issueKey(mailId, live);
    const tokenHash = await sha(rawToken);
    const linkUrl = `${baseUrl}/onboard#${rawToken}`;
    const now = Date.now();
    const onboardingId = id();
    const eventId = `evt_${id()}`;

    const isDirectAssign = Boolean(item.reuseVerified && item.directAssignmentEligible && preview.targetProjectId);
    const reviewStatus = item.requiresAgreement ? 'contract_pending' : 'ready_for_activation';
    const existingMailTemplate: OnboardingEmailTemplateType = isDirectAssign
      ? 'existing_employee_assignment'
      : 'existing_employee_agreement_required';
    const missingAgreementSummary = item.missingAgreementReasons?.length
      ? item.missingAgreementReasons.join('; ')
      : null;
    const mailSubject = item.reuseVerified
      ? isDirectAssign
        ? 'ACES Workzone | Project Assignment Confirmation'
        : 'ACES Workzone | Action Required: Complete Project Agreement'
      : 'Complete your ACES Workzone onboarding';
    const canSendExistingMail = item.reuseVerified ? canIssueInvitation() : false;

    let createdUserId = item.existingWorkzoneUserId;
    let conflict = false;

    try {
      await writeTransactionWithRetry(async (tx) => {
        const dup = (
          await tx.execute(
            stmt(
              `SELECT 1 FROM wz_recruitment_onboardings WHERE applicant_id=? AND ${ACTIVE_STATUS_SQL} LIMIT 1`,
              item.applicantId,
            ),
          )
        ).rows[0];
        if (dup) {
          conflict = true;
          return;
        }

        if (item.resolution === 'new_pending_account') {
          const normalizedNewEmail = item.email.trim().toLowerCase();
          const existingEmail = (
            await tx.execute(
              stmt(
                `SELECT 1 FROM users WHERE lower(trim(email)) = ? LIMIT 1`,
                normalizedNewEmail,
              ),
            )
          ).rows[0];
          const existingBinding = (
            await tx.execute(
              stmt(`SELECT 1 FROM p5_people WHERE person = ? LIMIT 1`, item.applicantId),
            )
          ).rows[0];
          if (existingEmail || existingBinding) {
            conflict = true;
            return;
          }
          createdUserId = id();
          await tx.execute(
            stmt(
              `INSERT INTO users(id,name,email,role,active,password_hash,google_sub,created_at)
               VALUES(?,?,?,'EMPLOYEE',1,NULL,NULL,?)`,
              createdUserId,
              item.fullName,
              normalizedNewEmail,
              now,
            ),
          );
          await tx.execute(
            stmt('INSERT INTO user_onboarding(user_id,require_password_change) VALUES(?,1)', createdUserId),
          );
          await tx.execute(
            stmt('INSERT OR IGNORE INTO wz_staff(user_id,employment) VALUES(?,?)', createdUserId, 'Contractor'),
          );
          await tx.execute(
            stmt(
              'INSERT INTO p5_people(person,employee,approved_by,restricted) VALUES(?,?,?,1)',
              item.applicantId,
              createdUserId,
              invitingAdminId,
            ),
          );
        } else {
          // Existing verified link: NEVER reset credentials, change role, or duplicate user.
          guard(createdUserId && preview.targetProjectId, 'Select an existing employee and a new project.', 409);
          const current = (
            await tx.execute(
              stmt(
                `SELECT 1 FROM users u JOIN p5_people p ON u.id=p.employee
                 WHERE p.person=? AND p.approved_by IS NOT NULL AND p.restricted=0 AND u.id=? AND u.active=1
                 AND u.role='EMPLOYEE' AND lower(trim(u.email))=? AND (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL)
                 AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)
                 AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='users' AND entity_id=u.id)
                 AND NOT EXISTS(SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=u.id)
                 AND (?=1 OR NOT EXISTS(SELECT 1 FROM wz_recruitment_onboardings WHERE applicant_id=p.person AND application_id=? AND status='active_assigned'))`,
                item.applicantId,
                createdUserId,
                item.email.trim().toLowerCase(),
                preview.targetProjectId,
                item.portalApplication ? 1 : 0,
                item.applicationId,
              ),
            )
          ).rows[0];
          guard(current, 'Employee eligibility or assignment changed. Refresh the preview.', 409);
        }

        // Ensure current contract templates are assigned (never auto-signed).
        await tx.execute(
          stmt(
            `INSERT OR IGNORE INTO contract_assignments(id,template_id,user_id,assigned_at)
             SELECT lower(hex(randomblob(16))),t.id,?,? FROM contract_templates t`,
            createdUserId,
            now,
          ),
        );

        await tx.execute(
          stmt(
            `INSERT INTO wz_recruitment_onboardings(
              id, applicant_id, application_id, workzone_user_id, identity_resolution,
              status, status_reason, target_project_id, target_project_name, target_project_role,
              consent_verified, careers_email_verified_at, email_verified_at, email_verification_source,
              applicant_email, applicant_name, applied_role, invited_by, activated_by, activated_at,
              sync_sequence, created_at, updated_at
            ) VALUES(?,?,?,?,?,'onboarding_invited',?,?,?,?,?,?,NULL,NULL,?,?,?,?,NULL,NULL,1,?,?)`,
            onboardingId,
            item.applicantId,
            item.applicationId ?? null,
            createdUserId,
            item.resolution,
            'Single-use onboarding invitation issued. Email proof required.',
            preview.targetProjectId,
            preview.targetProjectName,
            preview.targetProjectId ? preview.targetProjectRole : null,
            item.portalApplication ? 0 : 1,
            item.emailVerified ? now : null,
            item.email.toLowerCase(),
            item.fullName,
            item.appliedRole ?? null,
            invitingAdminId,
            now,
            now,
          ),
        );

        if (item.reuseVerified && isDirectAssign && preview.targetProjectId) {
          // Verify capacity & workforce trigger gates inside the transaction before direct assignment.
          const opening = (
            await tx.execute(
              stmt('SELECT total_slots FROM wz_project_openings WHERE project_id=? AND is_open=1', preview.targetProjectId),
            )
          ).rows[0];
          if (opening && Number(opening.total_slots) > 0) {
            const filled = Number(
              (
                await tx.execute(
                  stmt(`SELECT count(*) AS n FROM wz_project_applications WHERE project_id=? AND status='accepted'`, preview.targetProjectId),
                )
              ).rows[0]?.n ?? 0,
            );
            guard(filled < Number(opening.total_slots), 'Target project has no remaining open slots.', 409);
          }

          await tx.execute(
            stmt('INSERT OR IGNORE INTO project_assignments(project_id,user_id) VALUES(?,?)', preview.targetProjectId, createdUserId),
          );
          await tx.execute(
            stmt(
              'INSERT OR IGNORE INTO wz_roles(project_id,user_id,role,can_approve) VALUES(?,?,?,0)',
              preview.targetProjectId,
              createdUserId,
              preview.targetProjectRole,
            ),
          );
          await tx.execute(
            stmt(
              `INSERT INTO wz_direct_assignment_history(id,batch_id,project_id,user_id,admin_id,project_role,outcome,reason,created_at)
               VALUES(?,?,?,?,?,?,'assigned',?,?)`,
              id(),
              batchId,
              preview.targetProjectId,
              createdUserId,
              invitingAdminId,
              preview.targetProjectRole,
              'Assigned directly via verified Careers-to-Workzone review. Existing credentials and contracts preserved.',
              now,
            ),
          );
          const reason = 'Verified existing employee directly assigned. Credentials, contracts, and prior access preserved.';
          await tx.execute(
            stmt(
              `UPDATE wz_recruitment_onboardings
               SET status='active_assigned', status_reason=?, email_verified_at=?,
                   email_verification_source='careers_verified_binding',
                   activated_by=?, activated_at=?, updated_at=?
               WHERE id=?`,
              reason,
              now,
              invitingAdminId,
              now,
              now,
              onboardingId,
            ),
          );
          await tx.execute(
            stmt(
              `INSERT INTO wz_onboarding_events_outbox(
                id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
              ) VALUES(?,?,?,'workzone.onboarding.activated',1,?,'pending',0,NULL,?,?)`,
              eventId,
              onboardingId,
              item.applicantId,
              JSON.stringify({
                workzoneUserId: createdUserId,
                projectId: preview.targetProjectId,
                applicationId: item.applicationId,
                onboardingState: 'active_assigned',
                statusReason: reason,
                targetProjectName: preview.targetProjectName,
                targetProjectRole: preview.targetProjectRole,
              }),
              now,
              now,
            ),
          );
          if (canSendExistingMail) {
            await tx.execute(
              stmt(
                `INSERT INTO wz_onboarding_mail_outbox(
                  id,onboarding_id,recipient_email,subject,delivery_mode,state,mock_link_preview,
                  provider_id,attempts,last_error,created_at,updated_at
                ) VALUES(?,?,?,?,?,'queued',NULL,NULL,0,NULL,?,?)`,
                mailId,
                onboardingId,
                item.email.toLowerCase(),
                mailSubject,
                live ? 'live' : 'mock',
                now,
                now,
              ),
            );
          }
          await tx.execute(
            audit(auditActor, 'recruitment_onboarding', onboardingId, 'employee_direct_assigned', null, {
              applicantId: item.applicantId,
              projectId: preview.targetProjectId,
              projectRole: preview.targetProjectRole,
              employeeId: createdUserId,
            }),
          );
          return;
        }

        if (item.reuseVerified) {
          const reason = item.requiresAgreement
            ? 'Required agreement must be completed before project activation.'
            : 'Verified employee. Awaiting approval for the new project.';
          await tx.execute(
            stmt(
              `UPDATE wz_recruitment_onboardings SET status=?,status_reason=?,email_verified_at=?,
               email_verification_source='careers_verified_binding',updated_at=? WHERE id=?`,
              reviewStatus,
              reason,
              now,
              now,
              onboardingId,
            ),
          );
          await tx.execute(
            stmt(
              `INSERT INTO wz_onboarding_events_outbox(
                id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
              ) VALUES(?,?,?,?,1,?,'pending',0,NULL,?,?)`,
              eventId,
              onboardingId,
              item.applicantId,
              'workzone.onboarding.' + reviewStatus,
              JSON.stringify({
                workzoneUserId: createdUserId,
                projectId: preview.targetProjectId,
                applicationId: item.applicationId,
                onboardingState: reviewStatus,
                statusReason: reason,
                targetProjectName: preview.targetProjectName,
                targetProjectRole: preview.targetProjectRole,
              }),
              now,
              now,
            ),
          );
          if (canSendExistingMail) {
            await tx.execute(
              stmt(
                `INSERT INTO wz_onboarding_mail_outbox(
                  id,onboarding_id,recipient_email,subject,delivery_mode,state,mock_link_preview,
                  provider_id,attempts,last_error,created_at,updated_at
                ) VALUES(?,?,?,?,?,'queued',NULL,NULL,0,NULL,?,?)`,
                mailId,
                onboardingId,
                item.email.toLowerCase(),
                mailSubject,
                live ? 'live' : 'mock',
                now,
                now,
              ),
            );
          }
          await tx.execute(
            audit(
              auditActor,
              'recruitment_onboarding',
              onboardingId,
              item.requiresAgreement ? 'employee_agreement_requested' : 'employee_project_review',
              null,
              {
                projectId: preview.targetProjectId,
                employeeId: createdUserId,
                status: reviewStatus,
                requiresAgreement: item.requiresAgreement,
              },
            ),
          );
          return;
        }

        await tx.execute(
          stmt(
            `INSERT INTO wz_onboarding_tokens(id,onboarding_id,token_hash,expires_at,consumed_at,revoked_at,created_at)
             VALUES(?,?,?,?,NULL,NULL,?)`,
            id(),
            onboardingId,
            tokenHash,
            now + ONBOARDING_TOKEN_TTL_MS,
            now,
          ),
        );

        await tx.execute(
          stmt(
            `INSERT INTO wz_onboarding_mail_outbox(
              id,onboarding_id,recipient_email,subject,delivery_mode,state,mock_link_preview,
              provider_id,attempts,last_error,created_at,updated_at
            ) VALUES(?,?,?,'Complete your ACES Workzone onboarding',?,'queued',?,NULL,0,NULL,?,?)`,
            mailId,
            onboardingId,
            item.email.toLowerCase(),
            live ? 'live' : 'mock',
            !live && !process.env.VERCEL ? linkUrl : null,
            now,
            now,
          ),
        );

        await tx.execute(
          stmt(
            `INSERT INTO wz_onboarding_events_outbox(
              id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
            ) VALUES(?,?,?,'workzone.onboarding.invited',1,?,'pending',0,NULL,?,?)`,
            eventId,
            onboardingId,
            item.applicantId,
            JSON.stringify({
              workzoneUserId: createdUserId,
              projectId: preview.targetProjectId,
              applicationId: item.applicationId ?? null,
              onboardingState: 'onboarding_invited',
              statusReason: 'Invitation issued; awaiting candidate mailbox proof.',
              targetProjectName: preview.targetProjectName,
              targetProjectRole: preview.targetProjectId ? preview.targetProjectRole : null,
            }),
            now,
            now,
          ),
        );

        // Audit log intentionally omits raw tokens, onboarding links, and passwords.
        await tx.execute(
          audit(auditActor, 'recruitment_onboarding', onboardingId, 'onboarding_invited', null, {
            applicantId: item.applicantId,
            workzoneUserId: createdUserId,
            identityResolution: item.resolution,
            targetProjectId: preview.targetProjectId,
            targetProjectRole: preview.targetProjectId ? preview.targetProjectRole : null,
          }),
        );
      });
    } catch (err) {
      if (String((err as Error)?.message || '').includes('UNIQUE constraint failed')) {
        conflict = true;
      } else {
        throw err;
      }
    }

    if (conflict) {
      results.push({
        applicantId: item.applicantId,
        fullName: item.fullName,
        email: item.email,
        resolution: item.resolution,
        status: 'duplicate_skipped',
      });
      continue;
    }

    if (item.reuseVerified) {
      let mailState: string = 'skipped_paused';
      let mailError: string | undefined;
      if (canSendExistingMail) {
        const delivery = await deliverOnboardingMail({
          mailRowId: mailId,
          recipientEmail: item.email.toLowerCase(),
          recipientName: item.fullName,
          templateType: existingMailTemplate,
          linkUrl: baseUrl,
          nonce,
          applicantId: item.applicantId,
          applicationId: item.applicationId,
          targetProjectName: preview.targetProjectName,
          targetProjectRole: preview.targetProjectRole,
          adminNote,
          missingAgreementSummary,
        });
        mailState = delivery.state;
        mailError = delivery.error;
      }
      const status = isDirectAssign
        ? mailState === 'failed'
          ? 'assigned_mail_failed'
          : 'assigned_existing_employee'
        : mailState === 'failed'
          ? 'agreement_mail_failed'
          : 'agreement_requested';
      results.push({
        applicantId: item.applicantId,
        fullName: item.fullName,
        email: item.email,
        onboardingId,
        workzoneUserId: createdUserId!,
        resolution: item.resolution,
        emailTemplateType: existingMailTemplate,
        mailState,
        ...(mailError ? { mailError } : {}),
        status,
      });
      continue;
    }

    const delivery = await deliverOnboardingMail({
      mailRowId: mailId,
      recipientEmail: item.email.toLowerCase(),
      recipientName: item.fullName,
      templateType: 'new_applicant_invitation',
      linkUrl,
      nonce,
      applicantId: item.applicantId,
      applicationId: item.applicationId,
      targetProjectName: preview.targetProjectName,
      targetProjectRole: preview.targetProjectId ? preview.targetProjectRole : null,
      adminNote,
    });
    results.push({
      applicantId: item.applicantId,
      fullName: item.fullName,
      email: item.email,
      onboardingId,
      workzoneUserId: createdUserId!,
      resolution: item.resolution,
      emailTemplateType: 'new_applicant_invitation',
      mailState: delivery.state,
      ...(delivery.error ? { mailError: delivery.error } : {}),
      status: delivery.state === 'failed' ? 'invited_mail_failed' : 'onboarding_invited',
      ...(!live && !process.env.VERCEL ? { mockLink: linkUrl } : {}),
    });
  }

  const sync = await flushOnboardingEventsOutbox(actorId);
  const assignedExisting = results.filter(
    (r) => r.status === 'assigned_existing_employee' || r.status === 'assigned_mail_failed',
  ).length;
  const agreementRequested = results.filter(
    (r) => r.status === 'agreement_requested' || r.status === 'agreement_mail_failed',
  ).length;
  const employeeReviews = results.filter((r) =>
    [
      'employee_review',
      'assigned_existing_employee',
      'assigned_mail_failed',
      'agreement_requested',
      'agreement_mail_failed',
    ].includes(r.status),
  ).length;
  return {
    employeeReviews,
    assignedExisting,
    agreementRequested,
    invited: results.filter((r) => r.status === 'onboarding_invited').length,
    failed: results.filter((r) => r.status.endsWith('_mail_failed')).length,
    skipped: results.filter((r) => r.status === 'skipped' || r.status === 'duplicate_skipped').length,
    results,
    sync,
  };
}

export async function inspectOnboardingToken(rawInput: unknown) {
  await ensureContracts();
  await ensureUnifiedSchema();
  const { key } = z
    .object({ key: z.string().regex(/^[a-f0-9]{64}$/) })
    .strict()
    .parse(rawInput);

  const tokenHash = await sha(key);
  const row = await one(
    `SELECT t.id AS token_id, t.expires_at, t.consumed_at, t.revoked_at,
            o.id AS onboarding_id, o.status, o.applicant_name, o.applicant_email,
            o.identity_resolution, o.target_project_name, o.target_project_role,
            o.workzone_user_id, o.careers_email_verified_at,
            u.password_hash IS NULL AS needs_password, u.google_sub IS NOT NULL AS has_google
     FROM wz_onboarding_tokens t
     JOIN wz_recruitment_onboardings o ON o.id = t.onboarding_id
     JOIN users u ON u.id = o.workzone_user_id
     WHERE t.token_hash = ?
     LIMIT 1`,
    tokenHash,
  );
  if (!row) fail('This onboarding link is invalid.', 404);
  if (row.revoked_at) fail('This onboarding link was revoked. Contact recruitment for a new link.', 410);
  if (row.consumed_at) fail('This onboarding link has already been used.', 409);
  if (TERMINAL_OR_FAILED.has(String(row.status))) {
    fail('This onboarding request is no longer active.', 410);
  }
  if (Number(row.expires_at) <= Date.now()) {
    await stmt(
      `UPDATE wz_recruitment_onboardings
       SET status='expired', status_reason='Onboarding link expired.', updated_at=?
       WHERE id=? AND status='onboarding_invited'`,
      Date.now(),
      row.onboarding_id,
    ).run();
    fail('This onboarding link has expired. Request a fresh link from recruitment.', 410);
  }

  const reqs = await employeeOnboarding({
    id: String(row.workzone_user_id),
    role: 'EMPLOYEE',
  });

  return {
    valid: true,
    onboardingId: String(row.onboarding_id),
    name: String(row.applicant_name),
    maskedEmail: maskEmail(String(row.applicant_email)),
    identityResolution: String(row.identity_resolution),
    needsPassword: Number(row.needs_password) === 1 && Number(row.has_google) === 0,
    canReuseCareersVerification:
      row.identity_resolution === 'existing_verified_link' &&
      row.careers_email_verified_at != null,
    requiresContractSignature: reqs.requires_contract_signature,
    targetProjectName: row.target_project_name ? String(row.target_project_name) : null,
    targetProjectRole: row.target_project_role ? String(row.target_project_role) : null,
    expiresAt: Number(row.expires_at),
  };
}

export async function completeOnboardingToken(req: Request, rawInput: unknown): Promise<Response> {
  await ensureContracts();
  await ensureUnifiedSchema();
  const b = z
    .object({
      key: z.string().regex(/^[a-f0-9]{64}$/),
      confirmEmailOwnership: z.literal(true),
      password: z.string().min(12, 'Use at least 12 characters.').max(128).optional(),
    })
    .strict()
    .parse(rawInput);

  const tokenHash = await sha(b.key);
  // Check before consuming the token or writing credentials, outside the write transaction.
  const pending = await one(
    `SELECT o.applicant_id, o.application_id, o.applicant_email, o.invited_by
       FROM wz_onboarding_tokens t JOIN wz_recruitment_onboardings o ON o.id=t.onboarding_id
      WHERE t.token_hash=? AND t.consumed_at IS NULL AND t.revoked_at IS NULL AND t.expires_at>?`,
    tokenHash, Date.now(),
  );
  guard(pending, 'This onboarding link is invalid, expired, revoked, or already used.', 409);
  await recheckOnboarding(pending, String(pending.invited_by));
  const now = Date.now();
  const passwordHash = b.password ? await hashPassword(b.password) : null;

  const outcome = await transaction(true, async (tx) => {
    const consumed = (
      await tx.execute(
        stmt(
          `UPDATE wz_onboarding_tokens
           SET consumed_at = ?
           WHERE token_hash = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
           RETURNING id, onboarding_id`,
          now,
          tokenHash,
          now,
        ),
      )
    ).rows[0];
    guard(consumed, 'This onboarding link is invalid, expired, revoked, or already used.', 409);

    const ob = (
      await tx.execute(
        stmt(
          `SELECT o.*, u.name, u.email, u.role, u.active, u.password_hash, u.google_sub
           FROM wz_recruitment_onboardings o
           JOIN users u ON u.id = o.workzone_user_id
           WHERE o.id = ?
           LIMIT 1`,
          consumed.onboarding_id,
        ),
      )
    ).rows[0];
    guard(ob && !TERMINAL_OR_FAILED.has(String(ob.status)), 'Onboarding request is no longer active.', 410);
    guard(Number(ob.active) === 1, 'Account is inactive.', 403);

    const needsPassword = !ob.password_hash && !ob.google_sub;
    if (ob.identity_resolution==='existing_verified_link') {
      guard(!needsPassword && String(ob.role)==='EMPLOYEE' && String(ob.email).trim().toLowerCase()===String(ob.applicant_email).trim().toLowerCase(),
        'Existing account needs administrator review.',409);
    }
    if (needsPassword && !passwordHash) {
      fail('Choose a personal password (at least 12 characters) to finish setup.', 400);
    }
    if (!needsPassword && b.password) {
      fail('Existing accounts keep their current password.', 400);
    }

    if (needsPassword && passwordHash) {
      await tx.execute(
        stmt('UPDATE users SET password_hash=? WHERE id=? AND password_hash IS NULL', passwordHash, ob.workzone_user_id),
      );
      await tx.execute(
        stmt(
          'INSERT INTO user_onboarding(user_id,require_password_change) VALUES(?,0) ON CONFLICT(user_id) DO UPDATE SET require_password_change=0',
          ob.workzone_user_id,
        ),
      );
    }

    // Check whether contracts still require personal review & signature.
    const unsigned = Number(
      (
        await tx.execute(
          stmt(
            `SELECT count(*) AS n FROM contract_templates t
             WHERE NOT EXISTS(
               SELECT 1 FROM contract_assignments ca
               JOIN contract_signatures cs ON cs.assignment_id = ca.id
               WHERE ca.template_id = t.id AND ca.user_id = ?
             )`,
            ob.workzone_user_id,
          ),
        )
      ).rows[0]?.n ?? 0,
    );

    const nextStatus = unsigned > 0 ? 'contract_pending' : 'ready_for_activation';
    const nextReason =
      unsigned > 0
        ? 'Email verified. Awaiting personal review and signature of required contract.'
        : 'Email verified and agreements complete. Ready for final admin activation.';
    const verificationSource =
      ob.identity_resolution === 'existing_verified_link' && ob.careers_email_verified_at != null
        ? 'careers_verified_binding'
        : 'onboarding_link_proof';

    const seqVerified = Number(ob.sync_sequence) + 1;
    const seqNext = seqVerified + 1;

    await tx.execute(
      stmt(
        `UPDATE wz_recruitment_onboardings
         SET status=?, status_reason=?, email_verified_at=coalesce(email_verified_at,?),
             email_verification_source=?, sync_sequence=?, updated_at=?
         WHERE id=?`,
        nextStatus,
        nextReason,
        now,
        verificationSource,
        seqNext,
        now,
        ob.id,
      ),
    );

    await tx.execute(
      stmt(
        `INSERT INTO wz_onboarding_events_outbox(
          id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
        ) VALUES(?,?,?,'workzone.onboarding.email_verified',?,?,'pending',0,NULL,?,?)`,
        `evt_${id()}`,
        ob.id,
        ob.applicant_id,
        seqVerified,
        JSON.stringify({
          workzoneUserId: ob.workzone_user_id,
          projectId: ob.target_project_id,
          applicationId: ob.application_id,
          onboardingState: 'email_verified',
          statusReason: 'Candidate proved mailbox control via single-use onboarding link.',
          targetProjectName: ob.target_project_name,
          targetProjectRole: ob.target_project_role,
          emailVerifiedViaLink: true,
          verifiedEmail: String(ob.applicant_email).toLowerCase(),
        }),
        now,
        now,
      ),
    );

    await tx.execute(
      stmt(
        `INSERT INTO wz_onboarding_events_outbox(
          id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,'pending',0,NULL,?,?)`,
        `evt_${id()}`,
        ob.id,
        ob.applicant_id,
        nextStatus === 'contract_pending'
          ? 'workzone.onboarding.contract_pending'
          : 'workzone.onboarding.ready_for_activation',
        seqNext,
        JSON.stringify({
          workzoneUserId: ob.workzone_user_id,
          projectId: ob.target_project_id,
          applicationId: ob.application_id,
          onboardingState: nextStatus,
          statusReason: nextReason,
          targetProjectName: ob.target_project_name,
          targetProjectRole: ob.target_project_role,
        }),
        now,
        now,
      ),
    );

    await tx.execute(
      audit(
        { id: String(ob.workzone_user_id) },
        'recruitment_onboarding',
        String(ob.id),
        'email_verified_onboarding_completed',
        null,
        {
          nextStatus,
          verificationSource,
          passwordCreated: needsPassword,
        },
      ),
    );

    return {
      onboardingId: String(ob.id),
      nextStatus,
      needsPassword,
      requiresContractSignature: unsigned > 0,
      user: {
        id: String(ob.workzone_user_id),
        name: String(ob.name),
        email: String(ob.email),
        role: String(ob.role),
      },
      invitedBy: String(ob.invited_by),
    };
  });

  const sync = await flushOnboardingEventsOutbox(outcome.invitedBy).catch(() => ({
    attempted: 0,
    delivered: 0,
    failed: 1,
    rejected: 0,
  }));
  const careersVerificationSynced = sync.failed === 0 && sync.rejected === 0;

  if (outcome.needsPassword) {
    // Brand-new account set its own password; sign them in directly to review/sign contracts.
    const baseRes = await loginResponse(req, outcome.user);
    const body = (await baseRes.json()) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        ...body,
        onboardingId: outcome.onboardingId,
        status: outcome.nextStatus,
        requiresContractSignature: outcome.requiresContractSignature,
        careersVerificationSynced,
        sync,
      }),
      { status: 200, headers: baseRes.headers },
    );
  }

  return Response.json(
    {
      completed: true,
      onboardingId: outcome.onboardingId,
      status: outcome.nextStatus,
      requiresContractSignature: outcome.requiresContractSignature,
      careersVerificationSynced,
      sync,
      message: 'Verification complete. Sign in with your existing Workzone password to continue.',
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

/**
 * Called by `lib/contracts.ts` and `lib/wz-foundation.ts` after a contractor signs
 * a global contract or direct project offer. Advances any `contract_pending` onboarding
 * record to `ready_for_activation` once all required agreements are signed.
 */
export async function onContractSignedForOnboarding(userId: string) {
  if (!isUnifiedRecruitmentEnabled()) return;
  await ensureUnifiedSchema();
  const pending = await all(
    `SELECT * FROM wz_recruitment_onboardings
     WHERE workzone_user_id = ? AND status = 'contract_pending'`,
    userId,
  );
  if (!pending.length) return;

  const unsigned = Number(
    (
      await one(
        `SELECT count(*) AS n FROM contract_templates t
         WHERE NOT EXISTS(
           SELECT 1 FROM contract_assignments ca
           JOIN contract_signatures cs ON cs.assignment_id = ca.id
           WHERE ca.template_id = t.id AND ca.user_id = ?
         )`,
        userId,
      )
    )?.n ?? 0,
  );
  if (unsigned > 0) return;

  const now = Date.now();
  for (const ob of pending) {
    const unsignedOffer = await hasUnsignedProjectOffer(
      String(ob.applicant_id),
      userId,
      ob.target_project_id ? String(ob.target_project_id) : null,
    );
    if (unsignedOffer) continue;
    const nextSeq = Number(ob.sync_sequence) + 1;
    await getClient().batch(
      [
        stmt(
          `UPDATE wz_recruitment_onboardings
           SET status='ready_for_activation',
               status_reason='Required contracts signed personally. Ready for admin activation.',
               sync_sequence=?, updated_at=?
           WHERE id=? AND status='contract_pending'`,
          nextSeq,
          now,
          ob.id,
        ),
        stmt(
          `INSERT INTO wz_onboarding_events_outbox(
            id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
          ) VALUES(?,?,?,'workzone.onboarding.ready_for_activation',?,?,'pending',0,NULL,?,?)`,
          `evt_${id()}`,
          ob.id,
          ob.applicant_id,
          nextSeq,
          JSON.stringify({
            workzoneUserId: userId,
            projectId: ob.target_project_id,
            applicationId: ob.application_id,
            onboardingState: 'ready_for_activation',
            statusReason: 'Contract signed personally. Awaiting final admin activation.',
            targetProjectName: ob.target_project_name,
            targetProjectRole: ob.target_project_role,
          }),
          now,
          now,
        ),
      ],
      'write',
    );
    await flushOnboardingEventsOutbox(String(ob.invited_by)).catch(() => undefined);
  }
}

export async function activateOnboarding(actor: Actor, rawInput: unknown) {
  await ensureContracts();
  await ensureUnifiedSchema();
  const { onboardingId } = z.object({ onboardingId: z.string().uuid() }).strict().parse(rawInput);

  const ob = await one(
    `SELECT * FROM wz_recruitment_onboardings WHERE id = ? LIMIT 1`,
    onboardingId,
  );
  guard(ob, 'Onboarding record not found.', 404);
  if (String(ob.status) === 'active_assigned') {
    return { activated: true, alreadyActive: true, onboardingId };
  }
  guard(
    String(ob.status) === 'ready_for_activation',
    'All onboarding gates (email proof, password setup, and contract signature) must pass before activation.',
    409,
  );
  guard(ob.email_verified_at != null, 'Candidate email verification is required.', 409);
  const current = await recheckOnboarding(ob, actor.id);
  guard(isPortalApplication(current) || Number(ob.consent_verified) === 1, 'Onboarding consent is required.', 409);
  const returning = ob.identity_resolution === 'existing_verified_link';
  if (returning) {
    guard(current.emailVerified || ob.email_verification_source === 'onboarding_link_proof',
      'Recheck the employee email verification.', 409);
  }

  const now = Date.now();
  await transaction(true, async (tx) => {
    guard((await tx.execute(stmt("SELECT 1 FROM wz_recruitment_onboardings WHERE id=? AND status='ready_for_activation' AND sync_sequence=?",onboardingId,ob.sync_sequence))).rows[0],
      'This review changed. Refresh the pipeline.',409);
    if (returning) {
      const bound=(await tx.execute(stmt(`SELECT 1 FROM p5_people p JOIN users u ON u.id=p.employee
        WHERE p.person=? AND p.employee=? AND p.approved_by IS NOT NULL AND p.restricted=0 AND lower(trim(u.email))=?
        AND NOT EXISTS(SELECT 1 FROM user_onboarding WHERE user_id=u.id AND require_password_change=1)`,
        ob.applicant_id,ob.workzone_user_id,String(ob.applicant_email).trim().toLowerCase()))).rows[0];
      guard(bound,'Confirm the existing employee binding and outstanding sign-in requirements.',409);
    }
    const userRow = (
      await tx.execute(
        stmt(
          `SELECT id, role, active, password_hash, google_sub,
                  EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=users.id) AS deleted,
                  EXISTS(SELECT 1 FROM p5_exit x WHERE x.employee=users.id) AS exited
           FROM users WHERE id = ? LIMIT 1`,
          ob.workzone_user_id,
        ),
      )
    ).rows[0];
    guard(
      userRow &&
        Number(userRow.active) === 1 &&
        Number(userRow.deleted) === 0 &&
        Number(userRow.exited) === 0 &&
        String(userRow.role) === 'EMPLOYEE' &&
        (userRow.password_hash || userRow.google_sub),
      'Candidate account is not ready for activation.',
      409,
    );

    const unsigned = Number(
      (
        await tx.execute(
          stmt(
            `SELECT count(*) AS n FROM contract_templates t
             WHERE NOT EXISTS(
               SELECT 1 FROM contract_assignments ca
               JOIN contract_signatures cs ON cs.assignment_id = ca.id
               WHERE ca.template_id = t.id AND ca.user_id = ?
             )`,
            ob.workzone_user_id,
          ),
        )
      ).rows[0]?.n ?? 0,
    );
    guard(unsigned === 0, 'Unsigned required contracts block activation.', 409);

    if (ob.target_project_id) {
      const unsignedOffer = (
        await tx.execute(
          stmt(
            `SELECT 1 FROM p5_assignments a
             WHERE a.project = ?
               AND a.ended IS NULL
               AND a.current_offer IS NOT NULL
               AND (
                 a.person = ?
                 OR a.person = ?
                 OR a.person IN (SELECT person FROM p5_people WHERE employee = ? AND approved_by IS NOT NULL)
               )
               AND NOT EXISTS (
                 SELECT 1 FROM p5_decisions d
                 WHERE d.offer = a.current_offer AND d.decision = 'sign'
               )
             LIMIT 1`,
            ob.target_project_id,
            ob.applicant_id,
            ob.workzone_user_id,
            ob.workzone_user_id,
          ),
        )
      ).rows[0];
      guard(!unsignedOffer, 'An unsigned project-specific agreement blocks activation.', 409);
    }

    if (ob.target_project_id) {
      const project = (
        await tx.execute(
          stmt(
            `SELECT id, name FROM projects WHERE id=? AND status='active'
               AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=projects.id)`,
            ob.target_project_id,
          ),
        )
      ).rows[0];
      guard(project, 'Target project is no longer active.', 409);

      // Do not grant membership outside the existing workforce approval process on Leads-linked projects,
      // and retain project-specific qualification checks on direct projects with staffing requirements.
      const enforcement = (await tx.execute(stmt("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='p5_membership'"))).rows[0];
      if (enforcement) {
        const isLeadsLinked = Boolean(
          (await tx.execute(stmt('SELECT 1 FROM wz_links WHERE project_id=?', ob.target_project_id))).rows[0],
        );
        if (isLeadsLinked) {
          const eligible = (await tx.execute(stmt(
            'SELECT 1 FROM p5_eligible WHERE project_id=? AND employee_id=? AND person_id=?',
            ob.target_project_id, ob.workzone_user_id, ob.applicant_id,
          ))).rows[0];
          guard(eligible, 'Complete the workforce offer, qualification test and manager approval before assigning this project.', 409);
          guard(ob.target_project_role === 'Contributor', 'Workforce assignments require the Contributor role.', 409);
        } else {
          const hasStaffingNeeds = Boolean(
            (await tx.execute(stmt(
              'SELECT 1 FROM wz_staffing w, json_each(w.needs) WHERE w.project_id=? LIMIT 1',
              ob.target_project_id,
            ))).rows[0],
          );
          if (hasStaffingNeeds) {
            const eligibleOffer = Boolean(
              (await tx.execute(stmt(
                'SELECT 1 FROM p5_eligible WHERE project_id=? AND employee_id=?',
                ob.target_project_id, ob.workzone_user_id,
              ))).rows[0],
            );
            const passedTest = Boolean(
              (await tx.execute(stmt(
                `SELECT 1 FROM wz_staffing w, json_each(w.needs) n
                 JOIN p5_tests pt ON pt.project=w.project_id
                   AND pt.test=json_extract(n.value,'$.qualificationTest')
                   AND pt.passed=1
                   AND (
                     pt.person=?
                     OR pt.person=?
                     OR pt.person IN (SELECT person FROM p5_people WHERE employee=? AND approved_by IS NOT NULL)
                   )
                 WHERE w.project_id=? LIMIT 1`,
                ob.workzone_user_id,
                ob.applicant_id,
                ob.workzone_user_id,
                ob.target_project_id,
              ))).rows[0],
            );
            guard(
              eligibleOffer || passedTest,
              'Complete the required project qualification test or project offer before activating access to this project.',
              409,
            );
          }
          // All verification, contract, and qualification checks passed: clear restricted flag
          // before inserting project_assignments so p5_membership validates cleanly inside this transaction.
          if (!returning) {
            await tx.execute(
              stmt('UPDATE p5_people SET restricted=0 WHERE person=? AND employee=?', ob.applicant_id, ob.workzone_user_id),
            );
          }
        }
      }

      // Enforce marketplace capacity atomically if the target project is managed as an opening.
      const opening = (
        await tx.execute(
          stmt('SELECT total_slots FROM wz_project_openings WHERE project_id=? AND is_open=1', ob.target_project_id),
        )
      ).rows[0];
      const alreadyAssigned = (
        await tx.execute(
          stmt('SELECT 1 FROM project_assignments WHERE project_id=? AND user_id=?', ob.target_project_id, ob.workzone_user_id),
        )
      ).rows[0];
      if (opening && !alreadyAssigned && Number(opening.total_slots) > 0) {
        const filled = Number(
          (
            await tx.execute(
              stmt(
                `SELECT count(*) AS n FROM wz_project_applications WHERE project_id=? AND status='accepted'`,
                ob.target_project_id,
              ),
            )
          ).rows[0]?.n ?? 0,
        );
        guard(filled < Number(opening.total_slots), 'Target project has no remaining open slots.', 409);
      }

      await tx.execute(
        stmt('INSERT OR IGNORE INTO project_assignments(project_id,user_id) VALUES(?,?)', ob.target_project_id, ob.workzone_user_id),
      );
      await tx.execute(
        stmt(
          'INSERT OR IGNORE INTO wz_roles(project_id,user_id,role,can_approve) VALUES(?,?,?,0)',
          ob.target_project_id,
          ob.workzone_user_id,
          String(ob.target_project_role || 'Contributor'),
        ),
      );
    }

    if (!returning) await tx.execute(
      stmt('UPDATE p5_people SET restricted=0 WHERE person=? AND employee=?', ob.applicant_id, ob.workzone_user_id),
    );

    const nextSeq = Number(ob.sync_sequence) + 1;
    await tx.execute(
      stmt(
        `UPDATE wz_recruitment_onboardings
         SET status='active_assigned',
             status_reason='Activated after verification, contract signature, and admin approval.',
             activated_by=?, activated_at=?, sync_sequence=?, updated_at=?
         WHERE id=? AND status='ready_for_activation'`,
        actor.id,
        now,
        nextSeq,
        now,
        onboardingId,
      ),
    );

    await tx.execute(
      stmt(
        `INSERT INTO wz_onboarding_events_outbox(
          id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
        ) VALUES(?,?,?,'workzone.onboarding.activated',?,?,'pending',0,NULL,?,?)`,
        `evt_${id()}`,
        onboardingId,
        ob.applicant_id,
        nextSeq,
        JSON.stringify({
          workzoneUserId: ob.workzone_user_id,
          projectId: ob.target_project_id,
          applicationId: ob.application_id,
          onboardingState: 'active_assigned',
          statusReason: 'Account activated and approved assignment granted.',
          targetProjectName: ob.target_project_name,
          targetProjectRole: ob.target_project_role,
        }),
        now,
        now,
      ),
    );

    await tx.execute(
      audit(actor, 'recruitment_onboarding', onboardingId, 'onboarding_activated', null, {
        applicantId: ob.applicant_id,
        workzoneUserId: ob.workzone_user_id,
        targetProjectId: ob.target_project_id,
        targetProjectRole: ob.target_project_role,
      }),
    );
  });

  // Only send assignment confirmation email AFTER the activation transaction succeeds for returning employees.
  let mailState: string | undefined;
  let mailError: string | undefined;
  if (returning && ob.target_project_id && canIssueInvitation()) {
    const confirmMailId = id();
    const live = isLiveOnboardingMailEnabled();
    const { nonce } = issueKey(confirmMailId, live);
    const confirmTime = Date.now();
    await stmt(
      `INSERT INTO wz_onboarding_mail_outbox(
        id,onboarding_id,recipient_email,subject,delivery_mode,state,mock_link_preview,
        provider_id,attempts,last_error,created_at,updated_at
      ) VALUES(?,?,?,'ACES Workzone | Project Assignment Confirmation',?,'queued',NULL,NULL,0,NULL,?,?)`,
      confirmMailId,
      onboardingId,
      String(ob.applicant_email).toLowerCase(),
      live ? 'live' : 'mock',
      confirmTime,
      confirmTime,
    ).run();
    const delivery = await deliverOnboardingMail({
      mailRowId: confirmMailId,
      recipientEmail: String(ob.applicant_email).toLowerCase(),
      recipientName: String(ob.applicant_name),
      templateType: 'existing_employee_assignment',
      linkUrl: onboardingBaseUrl(),
      nonce,
      applicantId: String(ob.applicant_id),
      applicationId: ob.application_id ? String(ob.application_id) : null,
      targetProjectName: ob.target_project_name ? String(ob.target_project_name) : null,
      targetProjectRole: ob.target_project_role
        ? (String(ob.target_project_role) as (typeof PROJECT_ROLES)[number])
        : null,
    });
    mailState = delivery.state;
    mailError = delivery.error;
  }

  const sync = await flushOnboardingEventsOutbox(actor.id);
  return {
    activated: true,
    onboardingId,
    ...(mailState ? { mailState } : {}),
    ...(mailError ? { mailError } : {}),
    sync,
  };
}

export async function revokeOnboarding(actor: Actor, rawInput: unknown) {
  await ensureUnifiedSchema();
  const b = z
    .object({
      onboardingId: z.string().uuid(),
      reason: z.string().trim().max(300).optional().default('Cancelled by administrator.'),
      kind: z.enum(['cancelled', 'withdrawn']).optional().default('cancelled'),
    })
    .strict()
    .parse(rawInput);

  const now = Date.now();
  await transaction(true, async (tx) => {
    const ob = (
      await tx.execute(stmt('SELECT * FROM wz_recruitment_onboardings WHERE id=? LIMIT 1', b.onboardingId))
    ).rows[0];
    guard(ob, 'Onboarding record not found.', 404);
    guard(String(ob.status) !== 'active_assigned', 'Activated onboarding cannot be revoked here.', 409);

    const nextSeq = Number(ob.sync_sequence) + 1;
    await tx.execute(
      stmt('UPDATE wz_onboarding_tokens SET revoked_at=coalesce(revoked_at,?) WHERE onboarding_id=? AND consumed_at IS NULL', now, b.onboardingId),
    );
    await tx.execute(
      stmt(`UPDATE wz_onboarding_mail_outbox SET state='cancelled', updated_at=? WHERE onboarding_id=? AND state='queued'`, now, b.onboardingId),
    );
    await tx.execute(
      stmt(
        `UPDATE wz_recruitment_onboardings SET status=?, status_reason=?, sync_sequence=?, updated_at=? WHERE id=?`,
        b.kind,
        b.reason,
        nextSeq,
        now,
        b.onboardingId,
      ),
    );
    await tx.execute(
      stmt(
        `INSERT INTO wz_onboarding_events_outbox(
          id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,'pending',0,NULL,?,?)`,
        `evt_${id()}`,
        b.onboardingId,
        ob.applicant_id,
        b.kind === 'withdrawn' ? 'workzone.onboarding.withdrawn' : 'workzone.onboarding.cancelled',
        nextSeq,
        JSON.stringify({
          workzoneUserId: ob.workzone_user_id,
          projectId: ob.target_project_id,
          applicationId: ob.application_id,
          onboardingState: b.kind,
          statusReason: b.reason,
          targetProjectName: ob.target_project_name,
          targetProjectRole: ob.target_project_role,
        }),
        now,
        now,
      ),
    );
    await tx.execute(
      audit(actor, 'recruitment_onboarding', b.onboardingId, `onboarding_${b.kind}`, null, {
        reason: b.reason,
      }),
    );
  });

  const sync = await flushOnboardingEventsOutbox(actor.id);
  return { revoked: true, status: b.kind, sync };
}

export async function resendOnboardingLink(actor: Actor, rawInput: unknown) {
  requireInvitationDelivery();
  await ensureUnifiedSchema();
  const { onboardingId } = z.object({ onboardingId: z.string().uuid() }).strict().parse(rawInput);

  const ob = await one('SELECT * FROM wz_recruitment_onboardings WHERE id=? LIMIT 1', onboardingId);
  guard(ob, 'Onboarding record not found.', 404);
  guard(
    ['onboarding_invited', 'expired', 'failed'].includes(String(ob.status)),
    'Only invited, expired, or failed onboarding links can be rotated.',
    409,
  );

  await recheckOnboarding(ob, actor.id);
  const mailId = id();
  const live = isLiveOnboardingMailEnabled();
  const {nonce, rawToken} = issueKey(mailId, live);
  const tokenHash = await sha(rawToken);
  const linkUrl = `${onboardingBaseUrl()}/onboard#${rawToken}`;
  const now = Date.now();

  await transaction(true, async (tx) => {
    await tx.execute(
      stmt('UPDATE wz_onboarding_tokens SET revoked_at=coalesce(revoked_at,?) WHERE onboarding_id=? AND consumed_at IS NULL', now, onboardingId),
    );
    await tx.execute(
      stmt(
        `INSERT INTO wz_onboarding_tokens(id,onboarding_id,token_hash,expires_at,consumed_at,revoked_at,created_at)
         VALUES(?,?,?,?,NULL,NULL,?)`,
        id(),
        onboardingId,
        tokenHash,
        now + ONBOARDING_TOKEN_TTL_MS,
        now,
      ),
    );
    await tx.execute(
      stmt(
        `INSERT INTO wz_onboarding_mail_outbox(
          id,onboarding_id,recipient_email,subject,delivery_mode,state,mock_link_preview,
          provider_id,attempts,last_error,created_at,updated_at
        ) VALUES(?,?,?,'Complete your ACES Workzone onboarding',?,'queued',?,NULL,0,NULL,?,?)`,
        mailId,
        onboardingId,
        String(ob.applicant_email).toLowerCase(),
        live ? 'live' : 'mock',
        !live && !process.env.VERCEL ? linkUrl : null,
        now,
        now,
      ),
    );
    if (String(ob.status) !== 'onboarding_invited') { 
      const nextSeq = Number(ob.sync_sequence) + 1;
      await tx.execute(
        stmt(
          `UPDATE wz_recruitment_onboardings
           SET status='onboarding_invited', status_reason='Fresh single-use onboarding link issued.', sync_sequence=?, updated_at=?
           WHERE id=?`,
          nextSeq,
          now,
          onboardingId,
        ),
      );
      await tx.execute(
        stmt(
          `INSERT INTO wz_onboarding_events_outbox(
            id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
          ) VALUES(?,?,?,'workzone.onboarding.invited',?,?,'pending',0,NULL,?,?)`,
          `evt_${id()}`,
          onboardingId,
          ob.applicant_id,
          nextSeq,
          JSON.stringify({
            workzoneUserId: ob.workzone_user_id,
            projectId: ob.target_project_id,
            applicationId: ob.application_id,
            onboardingState: 'onboarding_invited',
            statusReason: 'Fresh onboarding link issued.',
            targetProjectName: ob.target_project_name,
            targetProjectRole: ob.target_project_role,
          }),
          now,
          now,
        ),
      );
    }
    await tx.execute(
      audit(actor, 'recruitment_onboarding', onboardingId, 'onboarding_link_rotated', null, {
        applicantId: ob.applicant_id,
      }),
    );
  });

  const delivery = await deliverOnboardingMail({
    mailRowId: mailId,
    recipientEmail: String(ob.applicant_email).toLowerCase(),
    recipientName: String(ob.applicant_name),
    templateType: 'new_applicant_invitation',
    linkUrl,
    nonce,
    applicantId: String(ob.applicant_id),
    applicationId: ob.application_id ? String(ob.application_id) : null,
    targetProjectName: ob.target_project_name ? String(ob.target_project_name) : null,
    targetProjectRole: ob.target_project_role
      ? (String(ob.target_project_role) as (typeof PROJECT_ROLES)[number])
      : null,
  });
  const sync = await flushOnboardingEventsOutbox(actor.id);
  return {
    resent: true,
    mailState: delivery.state,
    ...(delivery.error ? { mailError: delivery.error } : {}),
    sync,
    ...(!live && !process.env.VERCEL ? { mockLink: linkUrl } : {}),
  };
}

export async function reconcileOnboardings(actor: Actor) {
  await ensureUnifiedSchema();
  const now = Date.now();
  const expiredRows = await all(
    `SELECT o.id, o.applicant_id, o.workzone_user_id, o.target_project_id, o.application_id,
            o.target_project_name, o.target_project_role, o.sync_sequence
     FROM wz_recruitment_onboardings o
     WHERE o.status = 'onboarding_invited'
       AND NOT EXISTS (
         SELECT 1 FROM wz_onboarding_tokens t
         WHERE t.onboarding_id = o.id AND t.consumed_at IS NULL AND t.revoked_at IS NULL AND t.expires_at > ?
       )`,
    now,
  );
  for (const row of expiredRows) {
    const nextSeq = Number(row.sync_sequence) + 1;
    await getClient().batch(
      [
        stmt(
          `UPDATE wz_recruitment_onboardings
           SET status='expired', status_reason='Invitation token expired without completion.', sync_sequence=?, updated_at=?
           WHERE id=? AND status='onboarding_invited'`,
          nextSeq,
          now,
          row.id,
        ),
        stmt(
          `INSERT INTO wz_onboarding_events_outbox(
            id,onboarding_id,applicant_id,event_type,sequence,payload_json,state,attempts,last_error,created_at,updated_at
          ) VALUES(?,?,?,'workzone.onboarding.expired',?,?,'pending',0,NULL,?,?)`,
          `evt_${id()}`,
          row.id,
          row.applicant_id,
          nextSeq,
          JSON.stringify({
            workzoneUserId: row.workzone_user_id,
            projectId: row.target_project_id,
            applicationId: row.application_id,
            onboardingState: 'expired',
            statusReason: 'Invitation token expired without completion.',
            targetProjectName: row.target_project_name,
            targetProjectRole: row.target_project_role,
          }),
          now,
          now,
        ),
      ],
      'write',
    );
  }
  const sync = await flushOnboardingEventsOutbox(actor.id, 50);
  return { expiredMarked: expiredRows.length, sync };
}

/**
 * Returns true if the employee currently has a pending recruitment onboarding
 * record that must block workspace/project access until activation gates pass.
 */
export async function hasBlockingRecruitmentOnboarding(
  userId: string,
  opts?: { readOnly?: boolean },
): Promise<boolean> {
  if (!isUnifiedRecruitmentEnabled()) return false;
  if (!opts?.readOnly) {
    await ensureUnifiedSchema();
  }
  const row = await one(
      `SELECT 1 FROM wz_recruitment_onboardings
       WHERE workzone_user_id = ? AND identity_resolution='new_pending_account'
         AND status IN ('shortlisted','onboarding_invited','email_verified','contract_pending','ready_for_activation')
       LIMIT 1`,
      userId,
    );
  return Boolean(row);
}
