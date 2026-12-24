export type OnboardingEmailTemplateType =
  | 'new_applicant_invitation'
  | 'existing_employee_assignment'
  | 'existing_employee_agreement_required';

export interface OnboardingEmailInput {
  templateType: OnboardingEmailTemplateType;
  recipientName: string;
  recipientEmail: string;
  targetProjectName?: string | null;
  targetProjectRole?: 'Contributor' | 'Lead' | 'QA' | 'Manager' | null;
  actionUrl: string;
  adminNote?: string | null;
  missingAgreementSummary?: string | null;
  senderEmail?: string | null;
  replyToEmail?: string | null;
  logoUrl?: string | null;
  careersUrl?: string | null;
  workzoneUrl?: string | null;
  isPilot?: boolean;
  isPreview?: boolean;
}

export interface RenderedOnboardingEmail {
  templateType: OnboardingEmailTemplateType;
  templateLabel: string;
  subject: string;
  html: string;
  text: string;
  ctaLabel: string;
  replyTo: string;
  sender: string;
  linkPolicyNote: string;
}

export const DEFAULT_RECRUITMENT_REPLY_TO = 'careers@acesintelligence.xyz';
export const DEFAULT_ACES_LOGO_URL =
  'https://careers.acesintelligence.xyz/aces-logo.png';
export const DEFAULT_CAREERS_URL = 'https://careers.acesintelligence.xyz';
export const DEFAULT_WORKZONE_URL = 'https://workplace.acesintelligence.xyz';
export const MAX_ADMIN_WELCOME_NOTE_LENGTH = 600;

export const TEMPLATE_LABELS: Record<OnboardingEmailTemplateType, string> = {
  new_applicant_invitation: 'New Applicant Onboarding Invitation',
  existing_employee_assignment: 'Existing Employee Project Assignment Confirmation',
  existing_employee_agreement_required:
    'Existing Employee Agreement Required Notice',
};

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]!,
  );
}

function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
}

function sanitizeSafeUrl(
  raw: string | null | undefined,
  fallback: string,
  allowAnchor = false,
): string {
  const value = (raw ?? '').trim();
  if (!value) return fallback;
  if (allowAnchor && value.startsWith('#')) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return fallback;
}

/**
 * Normalizes an optional admin welcome note to safe plain text.
 * Strips control characters, normalizes line endings, trims, and bounds length.
 */
export function sanitizeAdminWelcomeNote(
  note?: string | null,
): string | null {
  if (typeof note !== 'string') return null;
  const cleaned = note
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/^[ \t]+$/gm, '')
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_ADMIN_WELCOME_NOTE_LENGTH).trim() || null;
}

function sanitizeLineText(value?: string | null, maxLen = 200): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/\r\n?|\u2028|\u2029/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

function extractFirstName(fullName?: string | null): string | null {
  const clean = sanitizeLineText(fullName, 120);
  if (!clean) return null;
  const first = clean.split(/\s+/)[0] || '';
  return first.length > 0 ? first : null;
}

function extractEmailAddress(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const angle = /<([^<>]+)>/.exec(trimmed);
  const candidate = (angle ? angle[1] : trimmed).trim();
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(candidate)) return trimmed;
  return null;
}

type StepItem = {
  title: string;
  detail: string;
};

function renderStepsHtml(steps: StepItem[]): string {
  return steps
    .map(
      (step, index) => `
      <tr>
        <td valign="top" style="padding:0 12px 14px 0;width:30px;">
          <div style="width:26px;height:26px;line-height:26px;text-align:center;border-radius:9999px;background:#0A3594;color:#FFFFFF;font-size:12px;font-weight:700;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
            ${index + 1}
          </div>
        </td>
        <td valign="top" style="padding:0 0 14px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
          <div style="font-size:14px;font-weight:700;color:#0B1730;line-height:1.4;margin-bottom:2px;">
            ${escapeHtml(step.title)}
          </div>
          <div style="font-size:13px;color:#475569;line-height:1.55;">
            ${escapeHtml(step.detail)}
          </div>
        </td>
      </tr>`,
    )
    .join('');
}

function renderStepsText(steps: StepItem[]): string {
  return steps
    .map((step, index) => `${index + 1}. ${step.title} — ${step.detail}`)
    .join('\n');
}

export function renderOnboardingEmail(
  input: OnboardingEmailInput,
): RenderedOnboardingEmail {
  const isPilot = Boolean(input.isPilot);
  const isPreview = Boolean(input.isPreview);
  const prefix = isPilot ? '[TEST] ' : '';

  const firstName = extractFirstName(input.recipientName);
  const greeting = firstName ? `Hi ${firstName},` : 'Hello,';

  const projectName = sanitizeLineText(input.targetProjectName, 160);
  const projectRole = input.targetProjectRole ?? null;
  const adminNote = sanitizeAdminWelcomeNote(input.adminNote);
  const agreementSummary = sanitizeLineText(
    input.missingAgreementSummary,
    300,
  );

  const careersUrl = sanitizeSafeUrl(input.careersUrl, DEFAULT_CAREERS_URL);
  const workzoneUrl = sanitizeSafeUrl(input.workzoneUrl, DEFAULT_WORKZONE_URL);
  const logoUrl = sanitizeSafeUrl(input.logoUrl, DEFAULT_ACES_LOGO_URL);
  const actionUrl = sanitizeSafeUrl(
    input.actionUrl,
    input.templateType === 'new_applicant_invitation' && isPreview
      ? '#preview-secure-onboarding-link'
      : workzoneUrl,
    isPreview,
  );

  const replyToRaw =
    extractEmailAddress(input.replyToEmail) ?? DEFAULT_RECRUITMENT_REPLY_TO;
  const replyToClean = stripHeaderBreaks(replyToRaw);
  const senderClean = stripHeaderBreaks(
    extractEmailAddress(input.senderEmail) ??
      `ACES Intelligence Recruitment <${DEFAULT_RECRUITMENT_REPLY_TO}>`,
  );

  let subject = '';
  let badgeText = '';
  let badgeBg = '#EFF6FF';
  let badgeColor = '#0A3594';
  let heading = '';
  let leadParagraph = '';
  let statusCalloutTitle: string | null = null;
  let statusCalloutBody: string | null = null;
  let statusCalloutBg = '#F8FAFC';
  let statusCalloutBorder = '#CBD5E1';
  let statusCalloutTitleColor = '#0B1730';
  let ctaLabel = '';
  let securityNote = '';
  let linkPolicyNote = '';
  let steps: StepItem[] = [];

  if (input.templateType === 'new_applicant_invitation') {
    subject = `${prefix}Complete your ACES Workzone onboarding`;
    badgeText = isPilot ? 'AUTOMATED TEST' : 'ONBOARDING INVITATION';
    heading = 'Welcome to ACES Workzone';
    leadParagraph = isPilot
      ? 'This is an automated ACES Workzone onboarding test. No action is required. The single-use link below runs in an isolated test workspace and expires automatically. It cannot access a real account or contract.'
      : 'Congratulations on being shortlisted. Your ACES Workzone onboarding invitation is ready. Use the single-use secure link below within 48 hours to verify your email address and begin setup.';
    ctaLabel = 'Complete Onboarding';
    steps = [
      {
        title: 'Verify your email address',
        detail:
          'Open your single-use 48-hour link to confirm email ownership. This single step verifies your email across both ACES Careers and ACES Workzone—no duplicate verification is required.',
      },
      {
        title: 'Set up your Workzone account',
        detail:
          'Create a personal password (at least 12 characters) to protect your ACES Workzone account and complete your profile.',
      },
      {
        title: 'Review and sign required agreements',
        detail:
          'Carefully review and electronically sign your required contractor agreement inside Workzone.',
      },
      {
        title: 'Project activation',
        detail: projectName
          ? `Once verification, agreement signing, and final administrator approval are complete, your access to ${projectName}${projectRole ? ` (${projectRole})` : ''} will be activated.`
          : 'Once verification, agreement signing, and final administrator approval are complete, your Workzone workspace and approved project access will be activated.',
      },
    ];
    securityNote =
      'This invitation link is single-use and expires in 48 hours. Do not forward or share it with anyone. Project access stays locked until all onboarding gates pass.';
    linkPolicyNote = isPreview
      ? 'Unique single-use 48-hour secure link generated upon confirmation.'
      : 'Single-use 48-hour secure link.';
  } else if (input.templateType === 'existing_employee_assignment') {
    subject = `${prefix}ACES Workzone | Project Assignment Confirmation`;
    badgeText = 'ASSIGNMENT CONFIRMED';
    badgeBg = '#ECFDF5';
    badgeColor = '#065F46';
    heading = 'Project Assignment Confirmed';
    leadParagraph = projectName
      ? `Your approved assignment to ${projectName}${projectRole ? ` as ${projectRole}` : ''} is now active in ACES Workzone.`
      : 'Your approved project assignment is now active in ACES Workzone.';
    statusCalloutTitle = 'Existing account preserved';
    statusCalloutBody =
      'Your existing ACES Workzone password, sign-in method, signed contracts, current project memberships, and work history remain unchanged. No duplicate account was created.';
    statusCalloutBg = '#F0FDF4';
    statusCalloutBorder = '#86EFAC';
    statusCalloutTitleColor = '#14532D';
    ctaLabel = 'Sign In to ACES Workzone';
    steps = [
      {
        title: 'Sign in with your existing account',
        detail:
          'Visit ACES Workzone using your current password or Google sign-in.',
      },
      {
        title: 'Open your project workspace',
        detail: projectName
          ? `Select ${projectName} from your projects list and review the project overview and guidelines.`
          : 'Select your newly assigned project from your projects list and review its guidelines.',
      },
      {
        title: 'Align with your project lead',
        detail:
          'Confirm task instructions and onboarding notes directly in Workzone before logging project work.',
      },
    ];
    securityNote =
      'This confirmation was sent only after your assignment succeeded. If you did not expect this assignment, contact ACES Recruitment immediately.';
    linkPolicyNote =
      'Standard ACES Workzone sign-in link (no onboarding token created).';
  } else {
    subject = `${prefix}ACES Workzone | Action Required: Complete Project Agreement`;
    badgeText = 'AGREEMENT REQUIRED';
    badgeBg = '#FEF3C7';
    badgeColor = '#92400E';
    heading = 'Agreement Required Before Activation';
    leadParagraph = projectName
      ? `You have been reviewed for ${projectName}${projectRole ? ` (${projectRole})` : ''}, but project access is not active yet. One or more required agreements must be signed before activation.`
      : 'You have been reviewed for an approved project assignment, but access is not active yet. One or more required agreements must be signed before activation.';
    statusCalloutTitle = 'Outstanding agreement required';
    statusCalloutBody = agreementSummary
      ? `Please sign: ${agreementSummary}. Your existing Workzone credentials, signed contracts, and current project access remain unchanged while this step is pending.`
      : 'One or more required agreements must be reviewed and signed inside ACES Workzone before this project can be activated. Your existing credentials and current project access remain unchanged.';
    statusCalloutBg = '#FFFBEB';
    statusCalloutBorder = '#FCD34D';
    statusCalloutTitleColor = '#78350F';
    ctaLabel = 'Sign In & Review Agreements';
    steps = [
      {
        title: 'Sign in with your existing account',
        detail:
          'Access ACES Workzone using your current password or Google sign-in. No new account is required.',
      },
      {
        title: 'Review and sign the outstanding agreement',
        detail: agreementSummary
          ? `Open Agreements / Offers in Workzone to review and sign: ${agreementSummary}.`
          : 'Open Agreements / Offers in Workzone to review and sign the pending agreement.',
      },
      {
        title: 'Receive activation confirmation',
        detail:
          'After signing and final administrator approval, your project access will be enabled and you will receive a separate confirmation email.',
      },
    ];
    securityNote =
      'This notice does not grant active access to the new project. Project access remains locked until required agreements and approval are complete.';
    linkPolicyNote =
      'Standard ACES Workzone sign-in link (no onboarding token created).';
  }

  const projectSummaryHtml = projectName
    ? `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:20px 0;background:#F8FAFC;border:1px solid #CBD5E1;border-left:4px solid #0A3594;border-radius:8px;">
        <tr>
          <td style="padding:14px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0A3594;margin-bottom:6px;">
              Approved Project Details
            </div>
            <div style="font-size:15px;font-weight:700;color:#0B1730;line-height:1.4;">
              ${escapeHtml(projectName)}
            </div>
            ${
              projectRole
                ? `<div style="font-size:13px;color:#334155;margin-top:4px;">Approved role: <strong>${escapeHtml(projectRole)}</strong></div>`
                : ''
            }
          </td>
        </tr>
      </table>`
    : '';

  const statusCalloutHtml =
    statusCalloutTitle && statusCalloutBody
      ? `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:18px 0;background:${statusCalloutBg};border:1px solid ${statusCalloutBorder};border-radius:8px;">
        <tr>
          <td style="padding:14px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
            <div style="font-size:13px;font-weight:700;color:${statusCalloutTitleColor};margin-bottom:4px;">
              ${escapeHtml(statusCalloutTitle)}
            </div>
            <div style="font-size:13px;color:#334155;line-height:1.55;">
              ${escapeHtml(statusCalloutBody)}
            </div>
          </td>
        </tr>
      </table>`
      : '';

  const adminNoteHtml = adminNote
    ? `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:18px 0;background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;">
        <tr>
          <td style="padding:14px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#1E3A8A;margin-bottom:4px;">
              Note from ACES Recruitment
            </div>
            <div style="font-size:14px;color:#0F172A;line-height:1.55;">
              ${escapeHtml(adminNote).replace(/\n/g, '<br>')}
            </div>
          </td>
        </tr>
      </table>`
    : '';

  const previewBannerHtml = isPreview
    ? `
      <tr>
        <td style="background:#1E293B;color:#E2E8F0;padding:8px 24px;font-size:11px;font-weight:600;letter-spacing:0.03em;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;text-align:center;">
          READ-ONLY PREVIEW · ${escapeHtml(linkPolicyNote)}
        </td>
      </tr>`
    : '';

  const fallbackLinkDisplay =
    input.templateType === 'new_applicant_invitation' && isPreview
      ? `${workzoneUrl.replace(/\/+$/, '')}/onboard#<single-use-48h-token-generated-on-send>`
      : actionUrl;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(subject)}</title>
  <style>
    @media only screen and (max-width: 600px) {
      .email-shell { padding: 12px 8px !important; }
      .email-header { padding: 20px 18px !important; }
      .email-body { padding: 22px 18px !important; }
      .email-footer { padding: 18px !important; }
      .cta-table, .cta-link { width: 100% !important; display: block !important; box-sizing: border-box !important; text-align: center !important; }
      .email-heading { font-size: 21px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;color:#0F172A;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">
    ${escapeHtml(heading)}${projectName ? ` — ${escapeHtml(projectName)}` : ''}
  </div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#F1F5F9;">
    <tr>
      <td align="center" class="email-shell" style="padding:28px 16px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;overflow:hidden;box-shadow:0 4px 16px rgba(11,23,48,0.06);">
          ${previewBannerHtml}
          <tr>
            <td class="email-header" style="background-color:#0B1730;background-image:linear-gradient(135deg,#0B1730 0%,#0A3594 100%);padding:24px 32px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td valign="middle" style="width:58px;">
                    <div style="background:#FFFFFF;border-radius:10px;padding:5px;width:46px;height:46px;line-height:0;text-align:center;">
                      <img src="${escapeHtml(logoUrl)}" alt="ACES Intelligence" width="44" height="44" style="display:block;width:44px;height:44px;border:0;outline:none;text-decoration:none;" />
                    </div>
                  </td>
                  <td valign="middle" style="padding-left:12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#93C5FD;line-height:1.2;">
                      ACES INTELLIGENCE
                    </div>
                    <div style="font-size:18px;font-weight:700;color:#FFFFFF;line-height:1.3;margin-top:2px;">
                      ACES Workzone
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="height:4px;background-color:#1D4ED8;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td class="email-body" style="padding:30px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
              <div style="margin-bottom:14px;">
                <span style="display:inline-block;padding:4px 10px;border-radius:9999px;background:${badgeBg};color:${badgeColor};font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">
                  ${escapeHtml(badgeText)}
                </span>
              </div>
              <h1 class="email-heading" style="margin:0 0 14px 0;font-size:24px;font-weight:800;line-height:1.25;color:#0B1730;">
                ${escapeHtml(heading)}
              </h1>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#0F172A;font-weight:600;">
                ${escapeHtml(greeting)}
              </p>
              <p style="margin:0 0 16px 0;font-size:15px;line-height:1.65;color:#334155;">
                ${escapeHtml(leadParagraph)}
              </p>

              ${projectSummaryHtml}
              ${statusCalloutHtml}
              ${adminNoteHtml}

              <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="cta-table" style="margin:24px 0 22px 0;">
                <tr>
                  <td align="center" bgcolor="#0A3594" style="border-radius:10px;background-color:#0A3594;">
                    <a class="cta-link" href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:14px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:10px;letter-spacing:0.01em;">
                      ${escapeHtml(ctaLabel)}
                    </a>
                  </td>
                </tr>
              </table>

              <h2 style="margin:24px 0 14px 0;font-size:15px;font-weight:700;color:#0B1730;">
                Next steps
              </h2>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                ${renderStepsHtml(steps)}
              </table>

              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:18px 0 0 0;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;">
                <tr>
                  <td style="padding:12px 14px;font-size:12px;line-height:1.55;color:#475569;overflow-wrap:anywhere;">
                    <strong style="color:#0B1730;">Security notice:</strong> ${escapeHtml(securityNote)}
                    <br>
                    <span style="display:inline-block;margin-top:6px;color:#64748B;">
                      Button not working? Copy and paste this link into your browser:<br>
                      <span style="color:#0A3594;word-break:break-all;">${escapeHtml(fallbackLinkDisplay)}</span>
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-footer" style="background-color:#F8FAFC;border-top:1px solid #E2E8F0;padding:20px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
              <p style="margin:0 0 6px 0;font-size:12px;line-height:1.55;color:#334155;">
                <strong>Questions?</strong> Reply directly to this email or contact ACES Recruitment at
                <a href="mailto:${escapeHtml(replyToClean)}" style="color:#0A3594;text-decoration:underline;">${escapeHtml(replyToClean)}</a>.
              </p>
              <p style="margin:0;font-size:12px;line-height:1.55;color:#64748B;">
                ACES Intelligence ·
                <a href="${escapeHtml(careersUrl)}" style="color:#475569;text-decoration:underline;">Careers Portal</a>
                &nbsp;·&nbsp;
                <a href="${escapeHtml(workzoneUrl)}" style="color:#475569;text-decoration:underline;">ACES Workzone</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textParts: string[] = [
    'ACES INTELLIGENCE — ACES Workzone',
    '================================',
  ];
  if (isPreview) {
    textParts.push(`[READ-ONLY PREVIEW] ${linkPolicyNote}`);
  }
  textParts.push(heading);
  textParts.push(greeting);
  textParts.push(leadParagraph);
  if (projectName) {
    textParts.push(
      `Approved Project: ${projectName}${projectRole ? `\nApproved Role: ${projectRole}` : ''}`,
    );
  }
  if (statusCalloutTitle && statusCalloutBody) {
    textParts.push(`${statusCalloutTitle}: ${statusCalloutBody}`);
  }
  if (adminNote) {
    textParts.push(`Note from ACES Recruitment:\n${adminNote}`);
  }
  textParts.push(`${ctaLabel}: ${fallbackLinkDisplay}`);
  textParts.push(`Next steps:\n${renderStepsText(steps)}`);
  textParts.push(`Security notice: ${securityNote}`);
  textParts.push(
    `Questions? Reply to this email or contact ACES Recruitment at ${replyToClean}.\nCareers Portal: ${careersUrl}\nACES Workzone: ${workzoneUrl}`,
  );

  return {
    templateType: input.templateType,
    templateLabel: TEMPLATE_LABELS[input.templateType],
    subject,
    html,
    text: textParts.join('\n\n'),
    ctaLabel,
    replyTo: replyToClean,
    sender: senderClean,
    linkPolicyNote,
  };
}
