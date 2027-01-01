'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type { Row } from '@/lib/workspace-row';
import OnboardingEmailPreviewPanel, {
  type OnboardingPreviewCandidate,
} from '@/components/onboarding-email-preview';

type ProjectOption = { id: string; name: string; category: string | null };

type ApplicantRow = {
  languageQualifications?: {
    language: string; variety: string; skills: string[]; role: string; project: string; date: string;
  }[];
  portalApplication?: boolean;
  applicantId: string;
  fullName: string;
  email: string;
  appliedRole: string | null;
  applicationId: string | null;
  applicationStatus: string | null;
  submittedAt: string | null;
  emailVerified: boolean;
  consent: { state: string; current: boolean; privacyNoticeVersion: string | null };
  availability: { timeZone: string | null; availableHoursPerWeek: number | null; vetting: string };
  ambiguousIdentity: boolean;
  onboarding: { status: string; targetProjectName: string | null; workzoneUserId: string | null } | null;
  workzoneResolution: 'new_pending_account' | 'existing_verified_link' | 'conflict_ambiguous' | 'blocked';
  existingWorkzoneUserId: string | null;
  workzoneBlockers: string[];
  linkCandidate?: {id:string;name:string;email:string} | null;
  canSelectForOnboarding: boolean;
};

type OnboardingRow = {
  id: string;
  applicant_id: string;
  applicant_name: string;
  applicant_email: string;
  applied_role: string | null;
  workzone_user_id: string;
  identity_resolution: string;
  status: string;
  label: string;
  status_reason: string;
  target_project_name: string | null;
  target_project_role: string | null;
  email_verified_at: number | null;
  has_credentials: boolean;
  unsigned_contracts: number;
  latest_mail_state: string | null;
  latest_mail_mode: string | null;
  latest_mail_subject?: string | null;
  latest_mail_error?: string | null;
  mock_link_preview: string | null;
  pending_sync_events: number;
  rejected_sync_events?: number;
  latest_sync_error?: string | null;
  updated_at: number;
};

type PreviewResult = {
  previewHash: string;
  canIssueInvitation: boolean;
  deliveryChannel?: string;
  adminNote?: string | null;
  targetProjectId: string | null;
  targetProjectName: string | null;
  targetProjectRole: string;
  eligibleCount: number;
  blockedCount: number;
  skippedCount?: number;
  items: OnboardingPreviewCandidate[];
};

const RESOLUTION_BADGE: Record<string, { label: string; tone: string }> = {
  new_pending_account: { label: 'New pending account', tone: 'pending' },
  existing_verified_link: { label: 'Verified link', tone: 'active' },
  conflict_ambiguous: { label: 'Conflict / Ambiguous', tone: 'returned' },
  blocked: { label: 'Blocked', tone: 'returned' },
};

const BLOCKER_LABELS: Record<string, string> = {
  account_banned: 'Account banned',
  consent_withdrawn: 'Consent withdrawn',
  consent_missing_or_legacy: 'Applicant can approve onboarding under Careers → My applications',
  ambiguous_identity: 'Ambiguous identity',
  not_shortlisted: 'Not shortlisted',
  duplicate_active_onboarding: 'Onboarding already active',
  pending_identity_link_approval: 'Identity link approval pending',
  linked_account_unavailable: 'Linked account unavailable',
  reserved_or_admin_email_conflict: 'Admin email conflict',
  existing_email_unlinked_requires_binding: 'Existing employee email — review match',
  careers_record_unavailable: 'Careers record unavailable',
  select_additional_project: 'Select a target project',
  already_assigned_to_project: 'Already assigned to project',
  application_already_activated: 'Application already activated',
};

const STATUS_TONE: Record<string, string> = {
  active_assigned: 'active',
  ready_for_activation: 'active',
  email_verified: 'paid',
  onboarding_invited: 'pending',
  shortlisted: 'pending',
  contract_pending: 'pending',
  expired: 'returned',
  failed: 'returned',
  cancelled: 'inactive',
  withdrawn: 'inactive',
};

const humanizeCode = (code: string) =>
  code.replaceAll('_', ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());

const formatBlocker = (code: string) => BLOCKER_LABELS[code] || humanizeCode(code);

export default function RecruitmentPanel({
  onReload,
  onNotice,
}: {
  onReload: () => Promise<unknown>;
  onNotice: (msg: string) => void;
}) {
  const [subTab, setSubTab] = useState<'applicants' | 'pipeline'>('applicants');
  const [pair,setPair] = useState<ApplicantRow|null>(null);
  const [attested,setAttested] = useState(false);
  const [applicants, setApplicants] = useState<ApplicantRow[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [onboardings, setOnboardings] = useState<OnboardingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [consentFilter, setConsentFilter] = useState('');
  const [verifyFilter, setVerifyFilter] = useState('');
  const [sort, setSort] = useState('submitted_desc');
  const [selected, setSelected] = useState<string[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [targetProjectId, setTargetProjectId] = useState('');
  const [targetProjectRole, setTargetProjectRole] = useState('Contributor');
  const [adminNote, setAdminNote] = useState('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [busy, setBusy] = useState(false);

  const loadApplicants = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ sort, limit: '25' });
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('applicationStatus', statusFilter);
      if (consentFilter) qs.set('consentState', consentFilter);
      if (verifyFilter) qs.set('emailVerified', verifyFilter);
      const res = await fetch(`/api/recruitment/applicants?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load Careers applicants.');
      setApplicants(Array.isArray(data.items) ? data.items : []);
      setProjects(Array.isArray(data.projects) ? data.projects : []);
      setTotal(Number(data.total ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach ACES Careers.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, consentFilter, verifyFilter, sort]);

  const loadPipeline = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/recruitment/onboardings', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load onboarding pipeline.');
      setOnboardings(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load onboarding pipeline.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (subTab === 'applicants') void loadApplicants();
      else void loadPipeline();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [subTab, loadApplicants, loadPipeline]);

  useEffect(() => {
    if (!pair && !modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        if (pair) {
          setPair(null);
          setAttested(false);
        } else {
          setModalOpen(false);
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pair, modalOpen, busy]);

  const selectableIds = applicants.filter((a) => a.canSelectForOnboarding).map((a) => a.applicantId);
  const selectedVisibleCount = selectableIds.filter((id) => selected.includes(id)).length;
  const allVisibleSelected = selectableIds.length > 0 && selectedVisibleCount === selectableIds.length;

  function openReviewModal(ids: string[]) {
    setSelected(ids);
    setPreview(null);
    setAdminNote('');
    setError('');
    setModalOpen(true);
  }

  async function runPreview() {
    if (!selected.length) return;
    setBusy(true);
    setError('');
    try {
      const applicationMap: Record<string, string> = {};
      for (const a of applicants) {
        if (selected.includes(a.applicantId) && a.applicationId) {
          applicationMap[a.applicantId] = a.applicationId;
        }
      }
      const res = await fetch('/api/recruitment/onboard/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicantIds: selected,
          targetProjectId: targetProjectId || null,
          targetProjectRole,
          applicationMap,
          ...(adminNote.trim() ? { adminNote: adminNote.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not build onboarding preview.');
      setPreview(data as PreviewResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  }

  async function linkEmployee() {
    if (!pair?.linkCandidate || !attested || busy) return;
    setBusy(true);
    setError('');
    try {
      const response=await fetch('/api/recruitment/link-employee',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({applicantId:pair.applicantId,applicantName:pair.fullName,
          employeeId:pair.linkCandidate.id,employeeName:pair.linkCandidate.name,
          email:pair.linkCandidate.email,confirmed:true})
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Unable to link this employee.');
      onNotice('Employee linked. Select Review additional project to continue.');
      await loadApplicants();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link these accounts.');
    } finally {
      setPair(null);
      setAttested(false);
      setBusy(false);
    }
  }

  async function confirmBatch() {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      const applicationMap: Record<string, string> = {};
      for (const a of applicants) {
        if (selected.includes(a.applicantId) && a.applicationId) {
          applicationMap[a.applicantId] = a.applicationId;
        }
      }
      const res = await fetch('/api/recruitment/onboard/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicantIds: selected,
          targetProjectId: preview.targetProjectId,
          targetProjectRole: preview.targetProjectRole,
          previewHash: preview.previewHash,
          confirmed: true,
          applicationMap,
          ...(adminNote.trim() ? { adminNote: adminNote.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Onboarding confirmation failed.');
      if (data.failed) {
        setError(`${data.failed} email notification(s) could not be delivered. Review the pipeline before retrying.`);
      }
      const parts = [
        data.invited ? `${data.invited} invitation(s) sent` : '',
        data.assignedExisting ? `${data.assignedExisting} existing employee(s) assigned` : '',
        data.agreementRequested ? `${data.agreementRequested} agreement notice(s) sent` : '',
      ].filter(Boolean);
      onNotice(parts.join(' · ') || `${data.invited ?? 0} invitation(s) issued.`);
      setModalOpen(false);
      setPreview(null);
      setAdminNote('');
      setSelected([]);
      setSubTab('pipeline');
      await loadPipeline();
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirmation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function pipelineAction(
    endpoint: 'activate' | 'revoke' | 'resend' | 'reconcile',
    body: Row,
    successMsg: string,
  ) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/recruitment/onboard/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Action failed.');
      if (endpoint==='resend' && data.mailState==='failed') throw new Error('Delivery failed. Review the pipeline before resending.');
      onNotice(successMsg);
      await loadPipeline();
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" style={{ marginTop: 18 }}>
      <div className="card-title" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2>Recruitment / Careers Applicants</h2>
          <p>
            Admin-only unified onboarding from ACES Careers Talent Bench. No resumes or private notes are copied.
          </p>
        </div>
        <div
          className="segmented"
          role="tablist"
          aria-label="Recruitment views"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const next = subTab === 'applicants' ? 'pipeline' : 'applicants';
              setSubTab(next);
              const btn = e.currentTarget.querySelector<HTMLButtonElement>(`[data-recruit-tab="${next}"]`);
              btn?.focus();
            }
          }}
        >
          <button
            type="button"
            id="recruit-tab-applicants"
            data-recruit-tab="applicants"
            role="tab"
            aria-selected={subTab === 'applicants'}
            tabIndex={subTab === 'applicants' ? 0 : -1}
            className={subTab === 'applicants' ? 'selected' : ''}
            onClick={() => setSubTab('applicants')}
          >
            Careers applicants ({total})
          </button>
          <button
            type="button"
            id="recruit-tab-pipeline"
            data-recruit-tab="pipeline"
            role="tab"
            aria-selected={subTab === 'pipeline'}
            tabIndex={subTab === 'pipeline' ? 0 : -1}
            className={subTab === 'pipeline' ? 'selected' : ''}
            onClick={() => setSubTab('pipeline')}
          >
            Onboarding pipeline ({onboardings.length})
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="notice error" style={{ marginBottom: 12 }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {pair?.linkCandidate && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) {
              setPair(null);
              setAttested(false);
            }
          }}
        >
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="pair-modal-title">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">IDENTITY VERIFICATION</span>
                <h2 id="pair-modal-title">Review employee identity</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close identity review dialog"
                disabled={busy}
                onClick={() => {
                  setPair(null);
                  setAttested(false);
                }}
              >
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <p><b>Careers:</b> {pair.fullName} · {pair.email}</p>
              <small className="cell-sub" style={{ display: 'block', marginBottom: 12 }}>Applicant ID {pair.applicantId}</small>
              <p><b>Workzone:</b> {pair.linkCandidate.name} · {pair.linkCandidate.email}</p>
              <small className="cell-sub" style={{ display: 'block', marginBottom: 12 }}>Employee ID {pair.linkCandidate.id}</small>
              <p>This records a verified link only. Projects, credentials, and contracts stay unchanged.</p>
              <label className="confirmation-check">
                <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} />
                <span>I checked both records and confirmed they belong to the same person.</span>
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => {
                  setPair(null);
                  setAttested(false);
                }}
              >
                Cancel
              </button>
              <button type="button" className="button primary" disabled={busy || !attested} onClick={() => void linkEmployee()}>
                {busy ? 'Linking…' : 'Verify and link'}
              </button>
            </div>
          </section>
        </div>
      )}
      {subTab === 'applicants' ? (
        <>
          <div className="filter-row" style={{ marginBottom: 12 }}>
            <label className="search-box">
              <Search size={15} />
              <input
                placeholder="Search name, email, role…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select aria-label="Filter application status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All app statuses</option>
              <option value="shortlisted">Shortlisted</option>
              <option value="reviewing">Reviewing</option>
              <option value="submitted">Submitted</option>
              <option value="hired">Hired</option>
              <option value="not_selected">Not selected</option>
            </select>
            <select aria-label="Filter consent state" value={consentFilter} onChange={(e) => setConsentFilter(e.target.value)}>
              <option value="">All consent states</option>
              <option value="opted_in">Opted in</option>
              <option value="legacy_missing_version">Legacy consent</option>
              <option value="withdrawn">Withdrawn</option>
              <option value="not_opted_in">Not opted in</option>
            </select>
            <select aria-label="Filter email verification" value={verifyFilter} onChange={(e) => setVerifyFilter(e.target.value)}>
              <option value="">All verification</option>
              <option value="true">Email verified</option>
              <option value="false">Unverified</option>
            </select>
            <select aria-label="Sort applicants" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="submitted_desc">Newest first</option>
              <option value="submitted_asc">Oldest first</option>
              <option value="name_asc">Name A–Z</option>
              <option value="name_desc">Name Z–A</option>
            </select>
            <button type="button" className="button" disabled={loading} onClick={() => void loadApplicants()}>
              <RefreshCw size={14} /> Refresh
            </button>
            <button
              type="button"
              className="button primary"
              disabled={!selectedVisibleCount || busy}
              onClick={() => openReviewModal(selectableIds.filter((id) => selected.includes(id)))}
            >
              <UserPlus size={15} /> Review &amp; Onboard ({selectedVisibleCount})
            </button>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select eligible applicants"
                      disabled={!selectableIds.length}
                      checked={allVisibleSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = selectedVisibleCount > 0 && !allVisibleSelected;
                      }}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelected((prev) => [...new Set([...prev, ...selectableIds])]);
                        } else {
                          const visibleSet = new Set(selectableIds);
                          setSelected((prev) => prev.filter((id) => !visibleSet.has(id)));
                        }
                      }}
                    />
                  </th>
                  <th>Applicant</th>
                  <th>Applied role</th>
                  <th>Verification &amp; consent</th>
                  <th>Workzone link / blockers</th>
                  <th>Onboarding</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {applicants.map((a) => {
                  const resBadge = RESOLUTION_BADGE[a.workzoneResolution] || { label: humanizeCode(a.workzoneResolution), tone: 'inactive' };
                  return (
                    <tr key={a.applicantId}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${a.fullName}`}
                          disabled={!a.canSelectForOnboarding}
                          checked={selected.includes(a.applicantId)}
                          onChange={(e) =>
                            setSelected((prev) =>
                              e.target.checked ? [...prev, a.applicantId] : prev.filter((id) => id !== a.applicantId),
                            )
                          }
                        />
                      </td>
                      <td>
                        <b>{a.fullName}</b>
                        <small className="cell-sub">{a.email}</small>
                      </td>
                      <td>
                        {a.appliedRole || 'Talent pool profile'}
                        {a.languageQualifications?.length ? (
                          <details className="recruit-qual-details">
                            <summary className="recruit-qual-summary">
                              Language qualifications ({a.languageQualifications.length})
                            </summary>
                            <div className="recruit-qual-list">
                              {a.languageQualifications.map((q, i) => (
                                <div key={i} className="recruit-qual-item">
                                  <b>{[q.language, q.variety].filter(Boolean).join(' · ')}</b>
                                  <small className="cell-sub">{q.role} · {q.project}</small>
                                  <small className="cell-sub">{q.skills.join(', ')} · {q.date}</small>
                                </div>
                              ))}
                            </div>
                          </details>
                        ) : null}
                        <small className="cell-sub">{a.applicationStatus ? humanizeCode(a.applicationStatus) : 'No application'}</small>
                      </td>
                      <td>
                        <span>{a.emailVerified ? 'Email verified' : 'Email unverified'}</span>
                        <small className="cell-sub">
                          {a.portalApplication ? 'Careers application · no opt-in required' : <>Talent pool: {a.consent.current ? 'Current' : humanizeCode(a.consent.state)}</>} ·{' '}
                          {a.availability.availableHoursPerWeek != null
                            ? `${a.availability.availableHoursPerWeek}h/wk`
                            : 'Hours unset'}
                        </small>
                      </td>
                      <td>
                        <span className={`badge ${resBadge.tone}`}>
                          <span />
                          {resBadge.label}
                        </span>
                        {a.workzoneBlockers.length > 0 && (
                          <small className="cell-sub">{a.workzoneBlockers.map(formatBlocker).join(', ')}</small>
                        )}
                      </td>
                      <td>
                        {a.onboarding ? (
                          <>
                            <span className={`badge ${STATUS_TONE[a.onboarding.status] || 'inactive'}`}>
                              <span />
                              {humanizeCode(a.onboarding.status)}
                            </span>
                            {a.onboarding.targetProjectName && (
                              <small className="cell-sub">{a.onboarding.targetProjectName}</small>
                            )}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        {a.linkCandidate && <button type="button" className="button row-action" disabled={busy}
                          onClick={()=>{setAttested(false);setPair(a);}}>Review account match</button>}
                        {a.canSelectForOnboarding && (
                          <button
                            type="button"
                            className="button row-action"
                            onClick={() => openReviewModal([a.applicantId])}
                          >
                            {a.workzoneResolution==='existing_verified_link' ? 'Review additional project' : 'Review & Onboard'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loading && applicants.length === 0 && (
                  <tr>
                    <td colSpan={7}>
                      <div className="empty compact">
                        <p>No Careers applicants match the current filters.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="filter-row" style={{ marginBottom: 12 }}>
            <button type="button" className="button" disabled={loading || busy} onClick={() => void loadPipeline()}>
              <RefreshCw size={14} /> Refresh
            </button>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void pipelineAction('reconcile', {}, 'Onboarding reconciliation completed.')}
            >
              <RotateCcw size={14} /> Reconcile sync &amp; expiry
            </button>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Status</th>
                  <th>Gates</th>
                  <th>Target project</th>
                  <th>Mail / Sync</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {onboardings.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <b>{o.applicant_name}</b>
                      <small className="cell-sub">
                        {o.applicant_email} · {o.identity_resolution === 'existing_verified_link' ? 'Existing link' : 'Pending account'}
                      </small>
                    </td>
                    <td>
                      <span className={`badge ${STATUS_TONE[o.status] || 'inactive'}`}>
                        <span />
                        {o.label}
                      </span>
                      <small className="cell-sub">{o.status_reason}</small>
                    </td>
                    <td>
                      <small className="cell-sub">Email: {o.email_verified_at ? 'Verified' : 'Pending'}</small>
                      <small className="cell-sub">Password: {o.has_credentials ? 'Set' : 'Pending'}</small>
                      <small className="cell-sub">Contracts: {o.unsigned_contracts === 0 ? 'Signed' : `${o.unsigned_contracts} unsigned`}</small>
                    </td>
                    <td>
                      {o.target_project_name ? (
                        <>
                          <b>{o.target_project_name}</b>
                          <small className="cell-sub">{o.target_project_role || 'Contributor'}</small>
                        </>
                      ) : (
                        'Account only'
                      )}
                    </td>
                    <td>
                      <small className="cell-sub">
                        {o.latest_mail_state ? `Mail · ${humanizeCode(o.latest_mail_state)} (${o.latest_mail_mode})` : 'No email required'}
                      </small>
                      {o.latest_mail_error && (
                        <small className="cell-sub" style={{ color: '#b91c1c' }}>
                          Delivery error: {o.latest_mail_error}
                        </small>
                      )}
                      <small className="cell-sub">
                        Pending sync: {o.pending_sync_events}
                        {o.rejected_sync_events ? ` (${o.rejected_sync_events} rejected)` : ''}
                      </small>
                      {o.latest_sync_error && (
                        <small className="cell-sub" style={{ color: '#b91c1c' }}>
                          Sync error: {o.latest_sync_error}
                        </small>
                      )}
                      {o.mock_link_preview && (
                        <small className="cell-sub">
                          <a href={o.mock_link_preview} target="_blank" rel="noopener noreferrer">
                            Open mock link
                          </a>
                        </small>
                      )}
                    </td>
                    <td>
                      <div className="record-actions">
                        {o.status === 'ready_for_activation' && (
                          <button
                            type="button"
                            className="button primary row-action"
                            disabled={busy}
                            onClick={() =>
                              void pipelineAction(
                                'activate',
                                { onboardingId: o.id },
                                `${o.applicant_name} activated and assigned.`,
                              )
                            }
                          >
                            <CheckCircle2 size={14} /> Activate
                          </button>
                        )}
                        {['onboarding_invited', 'expired', 'failed'].includes(o.status) && (
                          <button
                            type="button"
                            className="button row-action"
                            disabled={busy}
                            onClick={() =>
                              void pipelineAction(
                                'resend',
                                { onboardingId: o.id },
                                `Fresh single-use link issued for ${o.applicant_name}.`,
                              )
                            }
                          >
                            <Send size={14} /> Resend link
                          </button>
                        )}
                        {o.status !== 'active_assigned' &&
                          !['cancelled', 'withdrawn'].includes(o.status) && (
                            <button
                              type="button"
                              className="button row-action"
                              disabled={busy}
                              onClick={() =>
                                void pipelineAction(
                                  'revoke',
                                  { onboardingId: o.id, kind: 'cancelled', reason: 'Cancelled by administrator.' },
                                  `Onboarding cancelled for ${o.applicant_name}.`,
                                )
                              }
                            >
                              <Ban size={14} /> Revoke
                            </button>
                          )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && onboardings.length === 0 && (
                  <tr>
                    <td colSpan={6}>
                      <div className="empty compact">
                        <p>No onboarding invitations issued yet.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {modalOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setModalOpen(false);
          }}
        >
          <section className="modal wide" role="dialog" aria-modal="true" aria-labelledby="wz-onboard-modal-title">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">UNIFIED RECRUITMENT</span>
                <h2 id="wz-onboard-modal-title">Review &amp; Onboard ({selected.length})</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close onboarding modal"
                disabled={busy}
                onClick={() => setModalOpen(false)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <div className="form-grid">
                <label className="field">
                  Target project (optional)
                  <select
                    value={targetProjectId}
                    disabled={busy}
                    onChange={(e) => {
                      setTargetProjectId(e.target.value);
                      setPreview(null);
                    }}
                  >
                    <option value="">No project yet (account onboarding only)</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Intended project role
                  <select
                    value={targetProjectRole}
                    disabled={busy}
                    onChange={(e) => {
                      setTargetProjectRole(e.target.value);
                      setPreview(null);
                    }}
                  >
                    <option value="Contributor">Contributor</option>
                    <option value="Lead">Lead</option>
                    <option value="QA">QA</option>
                    <option value="Manager">Manager</option>
                  </select>
                </label>
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label htmlFor="wz-admin-welcome-note">
                  Optional admin welcome note (plain text only; invalidates preview on edit)
                </label>
                <textarea
                  id="wz-admin-welcome-note"
                  rows={2}
                  maxLength={600}
                  disabled={busy}
                  value={adminNote}
                  placeholder="Optional welcome message. Do not include client-confidential names, rates, or unconfirmed start dates."
                  onChange={(e) => {
                    setAdminNote(e.target.value);
                    setPreview(null);
                  }}
                />
              </div>
              <div className="notice quiet" style={{ marginTop: 12 }}>
                <ShieldCheck size={16} />
                <span>
                  Verified recipient emails and single-use onboarding links cannot be overridden.
                  Existing employees keep current projects, credentials, and signed contracts.
                </span>
              </div>
              {preview && (
                <div style={{ marginTop: 14 }}>
                  <div className="card" style={{ padding: 14, marginBottom: 12 }}>
                    <h3>
                      Eligibility: {preview.eligibleCount} eligible · {preview.blockedCount} skipped/blocked
                    </h3>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Candidate</th>
                            <th>Resolution</th>
                            <th>Email</th>
                            <th>Blockers</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.items.map((item) => {
                            const resBadge = RESOLUTION_BADGE[item.resolution] || { label: humanizeCode(item.resolution), tone: 'inactive' };
                            return (
                              <tr key={item.applicantId}>
                                <td>
                                  <b>{item.fullName}</b>
                                  <small className="cell-sub">{item.email}</small>
                                </td>
                                <td>
                                  <span className={`badge ${resBadge.tone}`}>
                                    <span />
                                    {resBadge.label}
                                  </span>
                                  {item.reuseVerified && (
                                    <small className="cell-sub">
                                      {item.directAssignmentEligible
                                        ? 'Eligible for direct assignment + confirmation email'
                                        : item.requiresAgreement
                                          ? `Agreement notice required${item.unsignedContracts ? ` (${item.unsignedContracts} unsigned)` : ''}`
                                          : 'Ready for review'}
                                    </small>
                                  )}
                                </td>
                                <td>{item.emailVerified ? 'Verified' : 'Unverified (link proves both)'}</td>
                                <td>{item.blockers.length ? item.blockers.map(formatBlocker).join(', ') : 'None'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <OnboardingEmailPreviewPanel
                    items={preview.items}
                    deliveryChannel={preview.deliveryChannel}
                    formatBlocker={formatBlocker}
                  />
                </div>
              )}
              {error && (
                <div role="alert" className="error-inline">
                  <AlertCircle size={15} /> {error}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="button" disabled={busy} onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              {!preview ? (
                <button type="button" className="button primary" disabled={busy} onClick={() => void runPreview()}>
                  {busy ? <LoaderCircle size={15} className="loading-spinner" /> : 'Preview changes & email'}
                </button>
              ) : (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy || !preview.canIssueInvitation || preview.eligibleCount === 0}
                  onClick={() => void confirmBatch()}
                >
                  {!preview.canIssueInvitation
                    ? 'Preview only · Invitations paused'
                    : busy
                      ? 'Confirming…'
                      : `Confirm & Send (${preview.eligibleCount})`}
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
