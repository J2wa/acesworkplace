'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Eye,
  FileText,
  Lock,
  Mail,
  Monitor,
  Smartphone,
} from 'lucide-react';

export type OnboardingEmailPreviewData = {
  templateType:
    | 'new_applicant_invitation'
    | 'existing_employee_assignment'
    | 'existing_employee_agreement_required';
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

export type OnboardingPreviewCandidate = {
  applicantId: string;
  fullName: string;
  email: string;
  eligible: boolean;
  reuseVerified?: boolean;
  directAssignmentEligible?: boolean;
  requiresAgreement?: boolean;
  unsignedContracts?: number;
  missingAgreementReasons?: string[];
  resolution: string;
  emailVerified: boolean;
  consentCurrent: boolean;
  blockers: string[];
  emailPreview?: OnboardingEmailPreviewData | null;
};

const TEMPLATE_BADGE_CLASS: Record<OnboardingEmailPreviewData['templateType'], string> = {
  new_applicant_invitation: 'wz-tpl-badge is-invite',
  existing_employee_assignment: 'wz-tpl-badge is-confirm',
  existing_employee_agreement_required: 'wz-tpl-badge is-agreement',
};

const DELIVERY_CHANNEL_LABELS: Record<string, string> = {
  careers_relay: 'Careers Resend Relay',
  workzone_resend: 'Workzone Direct Resend Fallback',
  mock_outbox: 'Local Staging Mock Outbox (no external email sent)',
  paused: 'Paused (preview only)',
};

export default function OnboardingEmailPreviewPanel({
  items,
  deliveryChannel,
  formatBlocker,
}: {
  items: OnboardingPreviewCandidate[];
  deliveryChannel?: string;
  formatBlocker?: (code: string) => string;
}) {
  const eligible = items.filter((i) => i.eligible && i.emailPreview);
  const skipped = items.filter((i) => !i.eligible);

  const [selectedId, setSelectedId] = useState<string>(eligible[0]?.applicantId ?? '');
  const [viewMode, setViewMode] = useState<'desktop' | 'mobile' | 'text'>('desktop');

  const activeItem = eligible.find((i) => i.applicantId === selectedId) ?? eligible[0] ?? null;
  const preview = activeItem?.emailPreview ?? null;
  const blockerText = (code: string) => (formatBlocker ? formatBlocker(code) : code.replaceAll('_', ' '));

  return (
    <div className="wz-email-preview-shell" aria-label="Email delivery preview">
      <div className="wz-preview-readonly-banner" role="note">
        <Eye size={15} aria-hidden="true" />
        <span>
          <strong>Read-only preview</strong> — no email has been sent, no account or assignment has
          been created, and no live onboarding link token has been generated.
          {deliveryChannel && DELIVERY_CHANNEL_LABELS[deliveryChannel]
            ? ` Channel: ${DELIVERY_CHANNEL_LABELS[deliveryChannel]}.`
            : ''}
        </span>
      </div>

      {eligible.length > 1 && (
        <div className="wz-preview-recipient-bar">
          <div className="wz-preview-recipient-label">
            Personalized recipient previews ({eligible.length})
          </div>
          <div className="wz-preview-recipient-tabs" role="tablist" aria-label="Preview recipients">
            {eligible.map((item) => {
              const isActive = item.applicantId === activeItem?.applicantId;
              return (
                <button
                  key={item.applicantId}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`wz-recipient-tab${isActive ? ' is-active' : ''}`}
                  onClick={() => setSelectedId(item.applicantId)}
                >
                  <strong>{item.fullName}</strong>
                  <span>{item.email}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {preview && activeItem && (
        <div className="wz-preview-card">
          <div className="wz-preview-meta-grid">
            <div>
              <span className="wz-meta-label">
                Recipient <Lock size={11} aria-hidden="true" />
              </span>
              <div className="wz-meta-value">
                <strong>{preview.recipientName}</strong> ({preview.recipient})
              </div>
            </div>
            <div>
              <span className="wz-meta-label">Template type</span>
              <div className="wz-meta-value">
                <span className={TEMPLATE_BADGE_CLASS[preview.templateType]}>
                  {preview.templateLabel}
                </span>
              </div>
            </div>
            <div>
              <span className="wz-meta-label">Sender (From)</span>
              <div className="wz-meta-value">{preview.sender}</div>
            </div>
            <div>
              <span className="wz-meta-label">Reply-To</span>
              <div className="wz-meta-value">{preview.replyTo}</div>
            </div>
            <div className="wz-meta-span-2">
              <span className="wz-meta-label">Subject</span>
              <div className="wz-meta-value wz-meta-subject">
                <Mail size={13} aria-hidden="true" /> {preview.subject}
              </div>
            </div>
            <div>
              <span className="wz-meta-label">Project / Role</span>
              <div className="wz-meta-value">
                {preview.projectName
                  ? `${preview.projectName}${preview.projectRole ? ` · ${preview.projectRole}` : ''}`
                  : 'Account onboarding only (no project assigned yet)'}
              </div>
            </div>
            <div>
              <span className="wz-meta-label">
                Link policy <Lock size={11} aria-hidden="true" />
              </span>
              <div className="wz-meta-value wz-meta-note">{preview.linkPolicyNote}</div>
            </div>
          </div>

          <div className="wz-preview-toolbar">
            <div className="wz-preview-mode-group" role="tablist" aria-label="Email format view">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'desktop'}
                className={`wz-mode-btn${viewMode === 'desktop' ? ' is-active' : ''}`}
                onClick={() => setViewMode('desktop')}
              >
                <Monitor size={14} aria-hidden="true" /> Desktop HTML
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'mobile'}
                className={`wz-mode-btn${viewMode === 'mobile' ? ' is-active' : ''}`}
                onClick={() => setViewMode('mobile')}
              >
                <Smartphone size={14} aria-hidden="true" /> Mobile (375px)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'text'}
                className={`wz-mode-btn${viewMode === 'text' ? ' is-active' : ''}`}
                onClick={() => setViewMode('text')}
              >
                <FileText size={14} aria-hidden="true" /> Plain Text Fallback
              </button>
            </div>
            <span className="wz-preview-cta-indicator">
              CTA: <strong>{preview.ctaLabel}</strong>
            </span>
          </div>

          <div className={`wz-preview-frame-wrap${viewMode === 'mobile' ? ' is-mobile' : ''}`}>
            {viewMode === 'text' ? (
              <pre className="wz-preview-text" aria-label="Plain text email preview">
                {preview.text}
              </pre>
            ) : (
              <iframe
                title={`Email preview for ${preview.recipientName}`}
                className={`wz-preview-iframe${viewMode === 'mobile' ? ' is-mobile' : ''}`}
                sandbox=""
                srcDoc={preview.html}
              />
            )}
          </div>
        </div>
      )}

      {skipped.length > 0 && (
        <div
          className="wz-preview-skipped"
          role="region"
          aria-label="Skipped or unresolved accounts"
        >
          <div className="wz-preview-skipped-title">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              Skipped / unresolved accounts ({skipped.length}) — no email will be sent
            </span>
          </div>
          <ul>
            {skipped.map((item) => (
              <li key={item.applicantId}>
                <div>
                  <strong>{item.fullName}</strong> {item.email ? <span>({item.email})</span> : null}
                </div>
                <div className="wz-skipped-reasons">
                  {item.blockers.length > 0
                    ? item.blockers.map(blockerText).join(' · ')
                    : 'Blocked by eligibility rules'}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
