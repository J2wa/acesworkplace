'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  Clock3,
  FolderKanban,
  Search,
  Send,
  Settings2,
  Users,
  X,
} from 'lucide-react';
import { PAY_BASES } from '@/lib/core.mjs';

const money = (cents: number) =>
  new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    maximumFractionDigits: 2,
  }).format(cents / 100);

const STATUS_LABELS: Record<string, string> = {
  submitted: 'Submitted',
  under_review: 'Under Review',
  shortlisted: 'Shortlisted',
  accepted: 'Accepted',
  waitlisted: 'Waitlisted',
  not_selected: 'Not Selected',
  withdrawn: 'Withdrawn',
};

const BLOCKER_LABELS: Record<string, string> = {
  inactive_account: 'Inactive account',
  exited_account: 'Offboarded',
  onboarding_restricted: 'Awaiting activation',
  missing_credentials: 'Credentials not set',
  onboarding_incomplete: 'Onboarding incomplete',
};

const humanizeCode = (value: string) =>
  value.replaceAll('_', ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());

const statusTone = (status: string) => {
  if (status === 'accepted' || status === 'open') return 'active';
  if (['submitted', 'under_review', 'shortlisted', 'waitlisted'].includes(status)) return 'pending';
  if (status === 'not_selected') return 'returned';
  return 'inactive';
};

const formatStatus = (status: string) => STATUS_LABELS[status] || humanizeCode(status);
const formatBlocker = (blocker: string) => BLOCKER_LABELS[blocker] || humanizeCode(blocker);

type Question = { id: string; label: string; required: boolean };

type AvailableProject = {
  projectId: string;
  projectName: string;
  roleTitle: string;
  projectRole: string;
  description: string;
  requirements: string;
  payBasis: string;
  rateCents: number;
  color: string;
  expectedWorkload: string;
  totalSlots: number;
  remainingSlots: number;
  expectedStartDate: string;
  expectedEndDate: string;
  applicationDeadline: string;
  eligibilityCriteria: string;
  questions: Question[];
  myApplicationStatus: string | null;
  myApplicationId: string | null;
  alreadyAssigned: boolean;
};

type MyApplication = {
  id: string;
  projectId: string;
  projectName: string;
  roleTitle: string;
  payBasis: string;
  rateCents: number;
  expectedWorkload: string;
  status: string;
  statusLabel: string;
  decisionNote: string;
  assigned: boolean;
  updatedAt: number;
};

type AdminOpening = {
  projectId: string;
  projectName: string;
  projectStatus: string;
  payBasis: string;
  rateCents: number;
  isOpen: boolean;
  roleTitle: string;
  projectRole: string;
  publicDescription: string;
  requirements: string;
  expectedWorkload: string;
  totalSlots: number;
  acceptedCount: number;
  remainingSlots: number;
  expectedStartDate: string;
  expectedEndDate: string;
  applicationDeadline: string;
  eligibilityCriteria: string;
  visibility: string;
  talentGroups: string[];
  questions: Question[];
  totalApplications: number;
  pendingApplications: number;
  shortlistedApplications: number;
  waitlistedApplications: number;
};

type ApplicantItem = {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  department: string;
  skills: string;
  status: string;
  statusLabel: string;
  availabilityNote: string;
  experienceNote: string;
  answers: Record<string, string>;
  eligible: boolean;
  eligibilityBlocker: string | null;
  alreadyAssigned: boolean;
};

export function AvailableProjectsView({
  readOnlyPreview = false,
  onGoProjects,
  onNotice,
}: {
  readOnlyPreview?: boolean;
  onGoProjects: () => void;
  onNotice: (msg: string) => void;
}) {
  const [tab, setTab] = useState<'available' | 'applications'>('available');
  const [projects, setProjects] = useState<AvailableProject[]>([]);
  const [applications, setApplications] = useState<MyApplication[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [applyTarget, setApplyTarget] = useState<AvailableProject | null>(null);
  const [availabilityNote, setAvailabilityNote] = useState('');
  const [experienceNote, setExperienceNote] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [projRes, appRes] = await Promise.all([
        fetch('/api/marketplace/projects', { cache: 'no-store' }),
        fetch('/api/marketplace/applications', { cache: 'no-store' }),
      ]);
      const projData = await projRes.json().catch(() => ({}));
      const appData = await appRes.json().catch(() => ({}));
      if (!projRes.ok) throw new Error(projData.error || 'Could not load available projects.');
      if (!appRes.ok) throw new Error(appData.error || 'Could not load your applications.');
      setProjects(Array.isArray(projData.projects) ? projData.projects : []);
      setApplications(Array.isArray(appData.applications) ? appData.applications : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load marketplace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!applyTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        setApplyTarget(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [applyTarget, busy]);

  const filtered = projects.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [p.projectName, p.roleTitle, p.description, p.requirements].join(' ').toLowerCase().includes(q);
  });

  async function submitApply(e: React.FormEvent) {
    e.preventDefault();
    if (!applyTarget || readOnlyPreview) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/marketplace/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: applyTarget.projectId,
          availabilityNote,
          experienceNote,
          answers,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not submit application.');
      onNotice(`Application submitted for ${applyTarget.projectName}.`);
      setApplyTarget(null);
      setAvailabilityNote('');
      setExperienceNote('');
      setAnswers({});
      setTab('applications');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Application failed.');
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(applicationId: string) {
    if (readOnlyPreview) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/marketplace/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not withdraw application.');
      onNotice('Application withdrawn.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Withdraw failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="filter-row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
        <div className="segmented" role="tablist" aria-label="Marketplace sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'available'}
            className={tab === 'available' ? 'selected' : ''}
            onClick={() => setTab('available')}
          >
            Available projects ({projects.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'applications'}
            className={tab === 'applications' ? 'selected' : ''}
            onClick={() => setTab('applications')}
          >
            My applications ({applications.length})
          </button>
        </div>
        {tab === 'available' && (
          <label className="search-box">
            <Search size={15} />
            <input
              placeholder="Search open projects…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        )}
      </div>

      {readOnlyPreview && (
        <div className="notice quiet" style={{ marginBottom: 12 }}>
          <AlertCircle size={16} />
          <span>Read-only preview — applying and withdrawing are disabled.</span>
        </div>
      )}

      {error && !applyTarget && (
        <div role="alert" className="notice error" style={{ marginBottom: 12 }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {tab === 'available' ? (
        <div className="project-grid full">
          {filtered.map((p) => (
            <article key={p.projectId} className="card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <div className="eyebrow" style={{ marginBottom: 4 }}>{p.projectRole}</div>
                  <h3 style={{ margin: 0 }}>{p.projectName}</h3>
                  <small className="cell-sub">{p.roleTitle}</small>
                </div>
                <span className={`badge ${p.alreadyAssigned ? 'paid' : p.remainingSlots > 0 ? 'active' : 'inactive'}`}>
                  <span />
                  {p.alreadyAssigned ? 'Assigned' : `${p.remainingSlots} slot${p.remainingSlots === 1 ? '' : 's'} left`}
                </span>
              </div>
              {p.description && <p style={{ margin: 0, fontSize: 14 }}>{p.description}</p>}
              {p.requirements && (
                <small className="cell-sub">
                  <b>Requirements:</b> {p.requirements}
                </small>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 13 }}>
                <span>
                  <Briefcase size={13} style={{ display: 'inline', marginRight: 4 }} />
                  {money(p.rateCents)} · {PAY_BASES[p.payBasis as keyof typeof PAY_BASES] || p.payBasis}
                </span>
                {p.expectedWorkload && (
                  <span>
                    <Clock3 size={13} style={{ display: 'inline', marginRight: 4 }} />
                    {p.expectedWorkload}
                  </span>
                )}
                {p.applicationDeadline && (
                  <span>
                    <CalendarDays size={13} style={{ display: 'inline', marginRight: 4 }} />
                    Apply by {p.applicationDeadline}
                  </span>
                )}
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
                {p.alreadyAssigned ? (
                  <button type="button" className="button" onClick={onGoProjects}>
                    <FolderKanban size={15} /> Open in My Projects
                  </button>
                ) : p.myApplicationStatus && p.myApplicationStatus !== 'withdrawn' ? (
                  <button type="button" className="button" onClick={() => setTab('applications')}>
                    <CheckCircle2 size={15} /> Status: {formatStatus(p.myApplicationStatus)}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button primary"
                    disabled={readOnlyPreview || p.remainingSlots === 0 || busy}
                    onClick={() => {
                      setError('');
                      setApplyTarget(p);
                      setAnswers({});
                      setAvailabilityNote('');
                      setExperienceNote('');
                    }}
                  >
                    <Send size={14} /> Apply
                  </button>
                )}
              </div>
            </article>
          ))}
          {!loading && filtered.length === 0 && (
            <div className="empty">
              <FolderKanban size={24} />
              <h3>No open internal projects right now.</h3>
              <p>Check back when administrators open new project slots.</p>
            </div>
          )}
        </div>
      ) : (
        <section className="card">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Project / Role</th>
                  <th>Rate &amp; workload</th>
                  <th>Status</th>
                  <th>Notes</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {applications.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <b>{a.projectName}</b>
                      <small className="cell-sub">{a.roleTitle}</small>
                    </td>
                    <td>
                      {money(a.rateCents)} · {PAY_BASES[a.payBasis as keyof typeof PAY_BASES] || a.payBasis}
                      {a.expectedWorkload && <small className="cell-sub">{a.expectedWorkload}</small>}
                    </td>
                    <td>
                      <span className={`badge ${statusTone(a.status)}`}>
                        <span />
                        {a.statusLabel || formatStatus(a.status)}
                      </span>
                    </td>
                    <td>{a.decisionNote || '—'}</td>
                    <td>
                      {a.assigned ? (
                        <button type="button" className="button row-action" onClick={onGoProjects}>
                          My Projects
                        </button>
                      ) : ['submitted', 'under_review', 'shortlisted', 'waitlisted'].includes(a.status) ? (
                        <button
                          type="button"
                          className="button row-action"
                          disabled={readOnlyPreview || busy}
                          onClick={() => void withdraw(a.id)}
                        >
                          Withdraw
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {!loading && applications.length === 0 && (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty compact">
                        <p>You have not applied to any internal projects yet.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {applyTarget && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setApplyTarget(null); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="apply-modal-title">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">INTERNAL PROJECT APPLICATION</span>
                <h2 id="apply-modal-title">Apply to {applyTarget.projectName}</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close" disabled={busy} onClick={() => setApplyTarget(null)}>
                <X size={20} />
              </button>
            </div>
            <form onSubmit={submitApply}>
              <div className="modal-body">
                <p className="field-hint">
                  Applies with your existing Workzone profile. No new Careers account or repeated onboarding is required.
                </p>
                <label className="field">
                  Availability (hours/week, schedule)
                  <input
                    value={availabilityNote}
                    maxLength={1000}
                    placeholder="e.g. 20 hrs/week, Manila evening shift"
                    onChange={(e) => setAvailabilityNote(e.target.value)}
                  />
                </label>
                <label className="field">
                  Relevant experience
                  <textarea
                    rows={3}
                    maxLength={2000}
                    value={experienceNote}
                    placeholder="Summarize relevant tasks or QA experience"
                    onChange={(e) => setExperienceNote(e.target.value)}
                  />
                </label>
                {applyTarget.questions.map((q) => (
                  <label className="field" key={q.id}>
                    {q.label} {q.required ? '*' : ''}
                    <input
                      required={q.required}
                      maxLength={1000}
                      value={answers[q.id] || ''}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    />
                  </label>
                ))}
                {error && (
                  <div role="alert" className="error-inline">
                    <AlertCircle size={15} />
                    <span>{error}</span>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="button" disabled={busy} onClick={() => setApplyTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="button primary" disabled={busy}>
                  {busy ? 'Submitting…' : 'Submit application'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

export function ProjectMarketplaceAdmin({
  onReload,
  onNotice,
}: {
  onReload: () => Promise<unknown>;
  onNotice: (msg: string) => void;
}) {
  const [openings, setOpenings] = useState<AdminOpening[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<AdminOpening | null>(null);
  const [reviewProject, setReviewProject] = useState<{
    projectId: string;
    projectName: string;
    totalSlots: number;
    acceptedCount: number;
    remainingSlots: number;
    applicants: ApplicantItem[];
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [decisionNote, setDecisionNote] = useState('');
  const [busy, setBusy] = useState(false);

  const loadOpenings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/marketplace/admin/openings', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load recruitment settings.');
      setOpenings(Array.isArray(data.openings) ? data.openings : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load openings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOpenings();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOpenings]);

  useEffect(() => {
    if (!editing && !reviewProject) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        if (editing) setEditing(null);
        else setReviewProject(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [editing, reviewProject, busy]);

  async function saveOpening(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/marketplace/admin/openings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: editing.projectId,
          isOpen: editing.isOpen,
          roleTitle: editing.roleTitle,
          projectRole: editing.projectRole,
          publicDescription: editing.publicDescription,
          requirements: editing.requirements,
          expectedWorkload: editing.expectedWorkload,
          totalSlots: Number(editing.totalSlots) || 0,
          expectedStartDate: editing.expectedStartDate,
          expectedEndDate: editing.expectedEndDate,
          applicationDeadline: editing.applicationDeadline,
          eligibilityCriteria: editing.eligibilityCriteria,
          visibility: editing.visibility,
          talentGroups: editing.talentGroups,
          questions: editing.questions,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save opening.');
      onNotice(
        editing.isOpen
          ? `${editing.projectName} is now open for internal applications.`
          : `${editing.projectName} is closed to new applications (existing assignments preserved).`,
      );
      setEditing(null);
      await loadOpenings();
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  }

  async function openApplicantReview(projectId: string) {
    setBusy(true);
    setError('');
    setSelectedIds([]);
    setDecisionNote('');
    try {
      const res = await fetch(`/api/marketplace/admin/applicants?project_id=${encodeURIComponent(projectId)}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load project applicants.');
      setReviewProject(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load applicants.');
    } finally {
      setBusy(false);
    }
  }

  async function applyDecision(
    ids: string[],
    decision: 'under_review' | 'shortlisted' | 'accepted' | 'waitlisted' | 'not_selected',
  ) {
    if (!reviewProject || !ids.length) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/marketplace/admin/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: reviewProject.projectId,
          applicationIds: ids,
          decision,
          decisionNote,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Review action failed.');
      const conflictText = data.conflicts?.length ? ` (${data.conflicts.length} skipped/conflict)` : '';
      onNotice(`Updated ${data.updated?.length ?? 0} application(s) to ${formatStatus(decision)}${conflictText}.`);
      setSelectedIds([]);
      await openApplicantReview(reviewProject.projectId);
      await loadOpenings();
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed.');
    } finally {
      setBusy(false);
    }
  }

  const selectableApplicantIds = (reviewProject?.applicants ?? [])
    .filter((a) => !['accepted', 'withdrawn'].includes(a.status))
    .map((a) => a.id);
  const selectedApplicantCount = selectableApplicantIds.filter((id) => selectedIds.includes(id)).length;
  const allApplicantsSelected =
    selectableApplicantIds.length > 0 && selectedApplicantCount === selectableApplicantIds.length;

  return (
    <section className="card" style={{ marginTop: 22 }}>
      <div className="card-title">
        <div>
          <h2>Internal Project Marketplace</h2>
          <p>Toggle projects open for internal Workzone applications (closed by default). Client rates stay hidden.</p>
        </div>
      </div>

      {error && !editing && !reviewProject && (
        <div role="alert" className="notice error" style={{ marginBottom: 12 }}>
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Project</th>
              <th>Status</th>
              <th>Capacity</th>
              <th>Applications</th>
              <th>Visibility</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {openings.map((o) => (
              <tr key={o.projectId}>
                <td>
                  <b>{o.projectName}</b>
                  <small className="cell-sub">{o.roleTitle || o.projectRole}</small>
                </td>
                <td>
                  <span className={`badge ${o.isOpen ? 'active' : 'inactive'}`}>
                    <span />
                    {o.isOpen ? 'Open' : 'Closed'}
                  </span>
                </td>
                <td className="tabular">
                  {o.acceptedCount} / {o.totalSlots} ({o.remainingSlots} left)
                </td>
                <td>
                  {o.totalApplications} total
                  <small className="cell-sub">
                    {o.pendingApplications} pending · {o.shortlistedApplications} shortlisted
                  </small>
                </td>
                <td>{o.visibility === 'groups' ? `Groups: ${o.talentGroups.join(', ')}` : 'All active'}</td>
                <td>
                  <div className="record-actions">
                    <button
                      type="button"
                      className="button row-action"
                      onClick={() => {
                        setError('');
                        setEditing({ ...o });
                      }}
                    >
                      <Settings2 size={14} /> Configure
                    </button>
                    <button type="button" className="button row-action" onClick={() => void openApplicantReview(o.projectId)}>
                      <Users size={14} /> Applicants ({o.totalApplications})
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!loading && openings.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <div className="empty compact">
                    <p>No projects available for recruitment configuration.</p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setEditing(null); }}>
          <section className="modal wide" role="dialog" aria-modal="true" aria-labelledby="opening-modal-title">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">MARKETPLACE SETTINGS</span>
                <h2 id="opening-modal-title">{editing.projectName}</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close" disabled={busy} onClick={() => setEditing(null)}>
                <X size={20} />
              </button>
            </div>
            <form onSubmit={saveOpening}>
              <div className="modal-body">
                <label className="popover-check" style={{ marginBottom: 12 }}>
                  <input
                    type="checkbox"
                    checked={editing.isOpen}
                    onChange={(e) => setEditing({ ...editing, isOpen: e.target.checked })}
                  />
                  <span><b>Open for Applications</b> (off by default; closing never removes existing assignments)</span>
                </label>
                <div className="form-grid">
                  <label className="field">
                    Role title
                    <input value={editing.roleTitle} onChange={(e) => setEditing({ ...editing, roleTitle: e.target.value })} placeholder="e.g. Audio Annotator" />
                  </label>
                  <label className="field">
                    Project role
                    <select value={editing.projectRole} onChange={(e) => setEditing({ ...editing, projectRole: e.target.value })}>
                      <option value="Contributor">Contributor</option>
                      <option value="Lead">Lead</option>
                      <option value="QA">QA</option>
                      <option value="Manager">Manager</option>
                    </select>
                  </label>
                  <label className="field">
                    Available slots
                    <input type="number" min={0} max={10000} value={editing.totalSlots} onChange={(e) => setEditing({ ...editing, totalSlots: Number(e.target.value) })} />
                  </label>
                  <label className="field">
                    Expected workload
                    <input value={editing.expectedWorkload} onChange={(e) => setEditing({ ...editing, expectedWorkload: e.target.value })} placeholder="e.g. 15–20 hrs/week" />
                  </label>
                  <label className="field">
                    Start date
                    <input type="date" value={editing.expectedStartDate} onChange={(e) => setEditing({ ...editing, expectedStartDate: e.target.value })} />
                  </label>
                  <label className="field">
                    End date
                    <input type="date" value={editing.expectedEndDate} onChange={(e) => setEditing({ ...editing, expectedEndDate: e.target.value })} />
                  </label>
                  <label className="field">
                    Application deadline
                    <input type="date" value={editing.applicationDeadline} onChange={(e) => setEditing({ ...editing, applicationDeadline: e.target.value })} />
                  </label>
                  <label className="field">
                    Visibility
                    <select value={editing.visibility} onChange={(e) => setEditing({ ...editing, visibility: e.target.value })}>
                      <option value="all">All eligible active Workzone participants</option>
                      <option value="groups">Selected talent groups (department / skills)</option>
                    </select>
                  </label>
                </div>
                {editing.visibility === 'groups' && (
                  <label className="field">
                    Talent groups (comma-separated)
                    <input
                      value={editing.talentGroups.join(', ')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          talentGroups: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="e.g. Audio, Tagalog, QA"
                    />
                  </label>
                )}
                <label className="field">
                  Public description (no confidential client rates or credentials)
                  <textarea rows={3} value={editing.publicDescription} onChange={(e) => setEditing({ ...editing, publicDescription: e.target.value })} />
                </label>
                <label className="field">
                  Requirements
                  <textarea rows={2} value={editing.requirements} onChange={(e) => setEditing({ ...editing, requirements: e.target.value })} />
                </label>
                <label className="field">
                  Eligibility criteria
                  <input value={editing.eligibilityCriteria} onChange={(e) => setEditing({ ...editing, eligibilityCriteria: e.target.value })} />
                </label>
                {error && (
                  <div role="alert" className="error-inline">
                    <AlertCircle size={15} />
                    <span>{error}</span>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="button" disabled={busy} onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button type="submit" className="button primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save opening'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {reviewProject && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setReviewProject(null); }}>
          <section className="modal wide" role="dialog" aria-modal="true" aria-labelledby="review-applicants-title">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">APPLICANT REVIEW</span>
                <h2 id="review-applicants-title">
                  {reviewProject.projectName} · {reviewProject.acceptedCount}/{reviewProject.totalSlots} filled ({reviewProject.remainingSlots} remaining)
                </h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close" disabled={busy} onClick={() => setReviewProject(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <div className="filter-row" style={{ marginBottom: 10 }}>
                <input
                  placeholder="Optional decision note"
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  style={{ minWidth: 200 }}
                />
                <button type="button" className="button" disabled={!selectedIds.length || busy} onClick={() => void applyDecision(selectedIds, 'shortlisted')}>
                  Shortlist ({selectedIds.length})
                </button>
                <button type="button" className="button primary" disabled={!selectedIds.length || busy} onClick={() => void applyDecision(selectedIds, 'accepted')}>
                  Approve ({selectedIds.length})
                </button>
                <button type="button" className="button" disabled={!selectedIds.length || busy} onClick={() => void applyDecision(selectedIds, 'waitlisted')}>
                  Waitlist
                </button>
                <button type="button" className="button" disabled={!selectedIds.length || busy} onClick={() => void applyDecision(selectedIds, 'not_selected')}>
                  Reject
                </button>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Select all reviewable applicants"
                          disabled={!selectableApplicantIds.length || busy}
                          checked={allApplicantsSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = selectedApplicantCount > 0 && !allApplicantsSelected;
                          }}
                          onChange={(e) => setSelectedIds(e.target.checked ? selectableApplicantIds : [])}
                        />
                      </th>
                      <th>Participant</th>
                      <th>Availability / experience</th>
                      <th>Eligibility</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {reviewProject.applicants.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <input
                            type="checkbox"
                            disabled={['accepted', 'withdrawn'].includes(a.status)}
                            checked={selectedIds.includes(a.id)}
                            onChange={(e) =>
                              setSelectedIds((prev) =>
                                e.target.checked ? [...prev, a.id] : prev.filter((id) => id !== a.id),
                              )
                            }
                          />
                        </td>
                        <td>
                          <b>{a.userName}</b>
                          <small className="cell-sub">{a.userEmail}</small>
                        </td>
                        <td>
                          <small className="cell-sub">{a.availabilityNote || '—'}</small>
                          <small className="cell-sub">{a.experienceNote || ''}</small>
                        </td>
                        <td>
                          {a.eligible
                            ? 'Eligible'
                            : a.eligibilityBlocker
                              ? formatBlocker(a.eligibilityBlocker)
                              : 'Ineligible'}
                        </td>
                        <td>
                          <span className={`badge ${statusTone(a.status)}`}>
                            <span />
                            {a.statusLabel || formatStatus(a.status)}
                          </span>
                        </td>
                        <td>
                          {!['accepted', 'withdrawn'].includes(a.status) && (
                            <div className="record-actions">
                              <button
                                type="button"
                                className="button primary row-action"
                                disabled={busy || !a.eligible || reviewProject.remainingSlots === 0}
                                onClick={() => void applyDecision([a.id], 'accepted')}
                              >
                                Approve
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {reviewProject.applicants.length === 0 && (
                      <tr>
                        <td colSpan={6}>
                          <div className="empty compact">
                            <p>No internal applications yet.</p>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {error && (
                <div role="alert" className="error-inline" style={{ marginTop: 12 }}>
                  <AlertCircle size={15} />
                  <span>{error}</span>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="button" disabled={busy} onClick={() => setReviewProject(null)}>
                Close
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
