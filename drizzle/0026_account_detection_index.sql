CREATE INDEX IF NOT EXISTS idx_users_email_normalized
  ON users(lower(trim(email)));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_wz_onboarding_email_normalized
  ON wz_recruitment_onboardings(lower(trim(applicant_email)));
