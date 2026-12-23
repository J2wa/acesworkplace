DROP INDEX IF EXISTS wz_onboarding_active_applicant;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS wz_onboarding_active_applicant
  ON wz_recruitment_onboardings(applicant_id)
  WHERE status NOT IN ('active_assigned','expired','failed','withdrawn','cancelled');
