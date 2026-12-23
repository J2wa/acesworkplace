import { getClient } from './database';

export const UNIFIED_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS wz_recruitment_onboardings (
    id TEXT PRIMARY KEY,
    applicant_id TEXT NOT NULL,
    application_id TEXT,
    workzone_user_id TEXT NOT NULL REFERENCES users(id),
    identity_resolution TEXT NOT NULL CHECK(identity_resolution IN ('new_pending_account','existing_verified_link')),
    status TEXT NOT NULL CHECK(status IN (
      'shortlisted',
      'onboarding_invited',
      'email_verified',
      'contract_pending',
      'ready_for_activation',
      'active_assigned',
      'expired',
      'failed',
      'withdrawn',
      'cancelled'
    )),
    status_reason TEXT NOT NULL DEFAULT '',
    target_project_id TEXT REFERENCES projects(id),
    target_project_name TEXT,
    target_project_role TEXT,
    consent_verified INTEGER NOT NULL DEFAULT 0,
    careers_email_verified_at INTEGER,
    email_verified_at INTEGER,
    email_verification_source TEXT,
    applicant_email TEXT NOT NULL,
    applicant_name TEXT NOT NULL,
    applied_role TEXT,
    invited_by TEXT NOT NULL REFERENCES users(id),
    activated_by TEXT REFERENCES users(id),
    activated_at INTEGER,
    sync_sequence INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS wz_onboarding_active_applicant
    ON wz_recruitment_onboardings(applicant_id)
    WHERE status NOT IN ('active_assigned','expired','failed','withdrawn','cancelled')`,
  `CREATE INDEX IF NOT EXISTS idx_wz_onboarding_status
    ON wz_recruitment_onboardings(status, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_wz_onboarding_user
    ON wz_recruitment_onboardings(workzone_user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS wz_onboarding_tokens (
    id TEXT PRIMARY KEY,
    onboarding_id TEXT NOT NULL REFERENCES wz_recruitment_onboardings(id) ON DELETE CASCADE,
    token_hash TEXT UNIQUE NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wz_onboarding_tokens_onboarding
    ON wz_onboarding_tokens(onboarding_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS wz_onboarding_mail_outbox (
    id TEXT PRIMARY KEY,
    onboarding_id TEXT NOT NULL REFERENCES wz_recruitment_onboardings(id) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    delivery_mode TEXT NOT NULL CHECK(delivery_mode IN ('mock','live')),
    state TEXT NOT NULL CHECK(state IN ('queued','mock_sent','sent','failed','cancelled')),
    mock_link_preview TEXT,
    provider_id TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wz_onboarding_mail_onboarding
    ON wz_onboarding_mail_outbox(onboarding_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS wz_onboarding_events_outbox (
    id TEXT PRIMARY KEY,
    onboarding_id TEXT NOT NULL REFERENCES wz_recruitment_onboardings(id) ON DELETE CASCADE,
    applicant_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','delivered','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wz_onboarding_events_state
    ON wz_onboarding_events_outbox(state, created_at ASC)`,
  `CREATE TABLE IF NOT EXISTS wz_project_openings (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    is_open INTEGER NOT NULL DEFAULT 0,
    role_title TEXT NOT NULL DEFAULT '',
    project_role TEXT NOT NULL DEFAULT 'Contributor' CHECK(project_role IN ('Contributor','Lead','QA','Manager')),
    public_description TEXT NOT NULL DEFAULT '',
    requirements TEXT NOT NULL DEFAULT '',
    expected_workload TEXT NOT NULL DEFAULT '',
    total_slots INTEGER NOT NULL DEFAULT 0 CHECK(total_slots >= 0),
    expected_start_date TEXT NOT NULL DEFAULT '',
    expected_end_date TEXT NOT NULL DEFAULT '',
    application_deadline TEXT NOT NULL DEFAULT '',
    eligibility_criteria TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL DEFAULT 'all' CHECK(visibility IN ('all','groups')),
    talent_groups_json TEXT NOT NULL DEFAULT '[]',
    questions_json TEXT NOT NULL DEFAULT '[]',
    updated_by TEXT REFERENCES users(id),
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wz_project_applications (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN (
      'submitted',
      'under_review',
      'shortlisted',
      'accepted',
      'waitlisted',
      'not_selected',
      'withdrawn'
    )),
    availability_note TEXT NOT NULL DEFAULT '',
    experience_note TEXT NOT NULL DEFAULT '',
    answers_json TEXT NOT NULL DEFAULT '{}',
    decision_note TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT REFERENCES users(id),
    reviewed_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(project_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wz_proj_apps_project_status
    ON wz_project_applications(project_id, status, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_wz_proj_apps_user
    ON wz_project_applications(user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS wz_preview_sessions (
    session_token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    super_admin_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK(mode IN ('generic','employee')),
    target_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_email_normalized
    ON users(lower(trim(email)))`,
  `CREATE INDEX IF NOT EXISTS idx_wz_onboarding_email_normalized
    ON wz_recruitment_onboardings(lower(trim(applicant_email)))`,
];

let ready: Promise<unknown> | undefined;

export async function ensureUnifiedSchema(): Promise<void> {
  if (!ready) {
    ready = getClient()
      .batch(UNIFIED_SCHEMA_STATEMENTS, 'write')
      .catch((error) => {
        ready = undefined;
        throw error;
      });
  }
  await ready;
}

export function resetUnifiedSchemaCacheForTest(): void {
  ready = undefined;
}
