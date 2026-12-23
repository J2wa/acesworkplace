function envTrue(name: string): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

/**
 * Unified Recruitment & Careers-to-Workzone Onboarding flag (default OFF).
 */
export function isUnifiedRecruitmentEnabled(): boolean {
  return envTrue('WORKZONE_UNIFIED_RECRUITMENT_ENABLED');
}

/**
 * Workzone Internal Project Marketplace flag (default OFF).
 */
export function isProjectMarketplaceEnabled(): boolean {
  return envTrue('WORKZONE_PROJECT_MARKETPLACE_ENABLED');
}

/**
 * Super Admin Read-Only Employee View / Preview Mode flag (default OFF).
 */
export function isEmployeePreviewEnabled(): boolean {
  return envTrue('WORKZONE_EMPLOYEE_PREVIEW_ENABLED');
}

/**
 * Onboarding email delivery defaults to mock outbox. Live Resend delivery
 * requires explicit WORKZONE_ONBOARDING_MAIL_MODE=live outside Vercel preview.
 */
export function isLiveOnboardingMailEnabled(): boolean {
  return (
    process.env.VERCEL_ENV !== 'preview' &&
    process.env.WORKZONE_ONBOARDING_MAIL_MODE?.trim().toLowerCase() === 'live'
  );
}

export function featureDisabled(feature: string): Response {
  return Response.json(
    {
      error: 'This feature is not enabled.',
      code: 'feature_disabled',
      feature,
    },
    { status: 404, headers: { 'Cache-Control': 'private, no-store' } },
  );
}
