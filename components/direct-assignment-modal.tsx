'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  History,
  LoaderCircle,
  Search,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';

type CandidateStatus =
  | 'eligible'
  | 'already_assigned'
  | 'blocked_contracts'
  | 'blocked_onboarding'
  | 'blocked_inactive'
  | 'blocked_ineligible';

type AssignmentOutcome =
  | 'assigned'
  | 'skipped_duplicate'
  | 'blocked_contracts'
  | 'blocked_onboarding'
  | 'blocked_inactive'
  | 'blocked_ineligible'
  | 'removed';

type ProjectInfo = {
  id: string;
  name: string;
  status: string;
  payBasis: string;
  eligible: boolean;
  blocker: null | 'project_deleted' | 'project_archived' | 'workforce_approval_required';
  reason: string;
  projectSource: 'direct' | 'leads_linked';
  isLeadsLinked: boolean;
  hasStaffingRequirements: boolean;
  requiredQualifications: Array<{ role: string; qualificationTest: string }>;
  requiresWorkforceApproval: boolean;
};

type CandidateRow = {
  id: string;
  name: string;
  email: string;
  active: boolean;
  department: string;
  position: string;
  otherProjects: Array<{ id: string; name: string; role: string }>;
  currentProjectRole: string | null;
  status: CandidateStatus;
  reason: string;
  signedContractCount: number;
  requiredContractCount: number;
  missingContracts: Array<{ templateId: string; title: string; alreadyRequested: boolean }>;
  passedQualifications?: string[];
  missingQualifications?: string[];
  hasRequiredQualification?: boolean;
};

type TeamMember = {
  id: string;
  name: string;
  email: string;
  workspaceRole: string;
  projectRole: string;
  active: boolean;
  otherProjectsCount: number;
  otherProjects: Array<{ id: string; name: string; role: string }>;
  hasRunningTimer: boolean;
};

type HistoryRow = {
  id: string;
  batchId: string;
  projectId: string;
  userId: string;
  employeeName: string;
  employeeEmail: string;
  adminId: string;
  adminName: string;
  adminEmail: string;
  projectRole: string;
  outcome: AssignmentOutcome;
  reason: string;
  createdAt: number;
};

type WorkspacePayload = {
  project: ProjectInfo;
  projectRole?: string;
  summary: {
    total: number;
    eligible: number;
    alreadyAssigned: number;
    blockedContracts: number;
    blockedOnboarding: number;
    blockedInactive: number;
    blockedQualification?: number;
    blockedIneligible?: number;
  };
  candidates: CandidateRow[];
  currentTeam: TeamMember[];
  history: HistoryRow[];
};

type SaveResult = {
  batchId: string;
  projectRole: string;
  summary: {
    selected: number;
    assigned: number;
    skippedDuplicate: number;
    blockedContracts: number;
    blockedOnboarding: number;
    blockedInactive: number;
    blockedIneligible: number;
    contractsRequested: number;
  };
  results: Array<{
    userId: string;
    name: string;
    email: string;
    outcome: AssignmentOutcome;
    projectRole: string;
    reason: string;
    requestedContractsCount: number;
    reusedContractsCount: number;
  }>;
  message: string;
};

const CANDIDATE_BADGE: Record<CandidateStatus, { label: string; tone: string }> = {
  eligible: { label: 'Eligible', tone: 'active' },
  already_assigned: { label: 'Already assigned', tone: 'paid' },
  blocked_contracts: { label: 'Unsigned agreement', tone: 'pending' },
  blocked_onboarding: { label: 'Incomplete onboarding', tone: 'pending' },
  blocked_inactive: { label: 'Inactive / Offboarded', tone: 'returned' },
  blocked_ineligible: { label: 'Ineligible', tone: 'inactive' },
};

const OUTCOME_BADGE: Record<AssignmentOutcome, { label: string; tone: string }> = {
  assigned: { label: 'Assigned', tone: 'active' },
  skipped_duplicate: { label: 'Skipped duplicate', tone: 'paid' },
  blocked_contracts: { label: 'Unsigned agreement', tone: 'pending' },
  blocked_onboarding: { label: 'Incomplete onboarding', tone: 'pending' },
  blocked_inactive: { label: 'Inactive / Offboarded', tone: 'returned' },
  blocked_ineligible: { label: 'Ineligible', tone: 'inactive' },
  removed: { label: 'Removed', tone: 'returned' },
};

const ROLE_OPTIONS = ['Contributor', 'Lead', 'QA', 'Manager'] as const;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((x) => x[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

const formatManila = (ts: number) =>
  new Date(ts).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export default function DirectAssignmentModal({
  projectId,
  projectName,
  availableAccountCount,
  onClose,
  onChanged,
  onNotice,
}: {
  projectId: string;
  projectName?: string;
  availableAccountCount?: number;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onNotice: (msg: string) => void;
}) {
  const [tab, setTab] = useState<'assign' | 'team' | 'history'>('assign');
  const [reviewStep, setReviewStep] = useState(false);
  const [payload, setPayload] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<TeamMember | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'eligible' | 'already_assigned' | 'needs_requirement'>('all');
  const [projectRole, setProjectRole] = useState<(typeof ROLE_OPTIONS)[number]>('Contributor');
  const [requestMissingContracts, setRequestMissingContracts] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastResult, setLastResult] = useState<SaveResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/projects/direct-assignment?project_id=${encodeURIComponent(projectId)}&role=${encodeURIComponent(projectRole)}`,
        { cache: 'no-store' },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load project assignment data.');
      setPayload(data as WorkspacePayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load direct assignment options.');
    } finally {
      setLoading(false);
    }
  }, [projectId, projectRole]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving && !removingId) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving, removingId]);

  const candidates = useMemo(() => payload?.candidates ?? [], [payload?.candidates]);

  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates.filter((c) => {
      if (filter === 'eligible' && c.status !== 'eligible') return false;
      if (filter === 'already_assigned' && c.status !== 'already_assigned') return false;
      if (
        filter === 'needs_requirement' &&
        !['blocked_contracts', 'blocked_onboarding', 'blocked_inactive', 'blocked_ineligible'].includes(c.status)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.department.toLowerCase().includes(q)
      );
    });
  }, [candidates, search, filter]);

  const selectedCandidates = useMemo(() => {
    const byId = new Map(candidates.map((c) => [c.id, c]));
    return selectedIds.map((id) => byId.get(id)).filter((c): c is CandidateRow => Boolean(c));
  }, [candidates, selectedIds]);

  const selectionReview = useMemo(() => {
    const eligible = selectedCandidates.filter((c) => c.status === 'eligible');
    const alreadyAssigned = selectedCandidates.filter((c) => c.status === 'already_assigned');
    const blockedContracts = selectedCandidates.filter((c) => c.status === 'blocked_contracts');
    const blockedOther = selectedCandidates.filter((c) =>
      ['blocked_onboarding', 'blocked_inactive', 'blocked_ineligible'].includes(c.status),
    );
    const missingToRequest = blockedContracts.reduce(
      (sum, c) => sum + c.missingContracts.filter((m) => !m.alreadyRequested).length,
      0,
    );
    return {
      eligible,
      alreadyAssigned,
      blockedContracts,
      blockedOther,
      missingToRequest,
      needsRequirementCount: blockedContracts.length + blockedOther.length,
    };
  }, [selectedCandidates]);

  const visibleIds = filteredCandidates.map((c) => c.id);
  const visibleSelectedCount = visibleIds.filter((id) => selectedIds.includes(id)).length;
  const allVisibleSelected = visibleIds.length > 0 && visibleSelectedCount === visibleIds.length;

  function toggleOne(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAllVisible() {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...visibleIds])]);
    }
  }

  function selectAllEligible() {
    const eligibleIds = filteredCandidates.filter((c) => c.status === 'eligible').map((c) => c.id);
    setSelectedIds((prev) => [...new Set([...prev, ...eligibleIds])]);
  }

  async function saveAssignments() {
    if (!payload?.project.eligible || !selectedIds.length || saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/projects/direct-assignment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          employeeIds: selectedIds,
          projectRole,
          requestMissingContracts,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save direct assignments.');
      setLastResult(data as SaveResult);
      setSelectedIds([]);
      setReviewStep(false);
      onNotice(data.message || 'Direct assignments saved.');
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save assignments.');
    } finally {
      setSaving(false);
    }
  }

  async function confirmRemoval(member: TeamMember) {
    if (removingId) return;
    setRemovingId(member.id);
    setError('');
    try {
      const res = await fetch('/api/projects/direct-assignment/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, userId: member.id, confirmed: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not remove employee from this project.');
      setConfirmRemove(null);
      onNotice(data.message || `Removed ${member.name} from this project.`);
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Removal failed.');
    } finally {
      setRemovingId(null);
    }
  }

  const project = payload?.project;
  const titleName = project?.name || projectName || 'Project';
  const summary = payload?.summary;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving && !removingId) onClose();
      }}
    >
      <section
        className="modal wide direct-assign-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="direct-assign-modal-title"
      >
        <div className="modal-heading">
          <div>
            <span className="eyebrow">DIRECT EMPLOYEE ASSIGNMENT</span>
            <h2 id="direct-assign-modal-title">Assign Employees · {titleName}</h2>
            {project && (
              <div className="direct-assign-meta">
                <span className={`badge ${project.status === 'active' ? 'active' : 'inactive'}`}>
                  <span />
                  {project.status === 'active' ? 'Active project' : 'Archived'}
                </span>
                <span className={`badge ${project.isLeadsLinked ? 'pending' : 'active'}`}>
                  <span />
                  {project.isLeadsLinked ? 'Leads-linked project' : 'Direct Workzone project'}
                </span>
                {!project.isLeadsLinked && project.hasStaffingRequirements && (
                  <span className="badge paid">
                    <span />
                    Qualification checks active
                  </span>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close direct assignment dialog"
            disabled={saving || Boolean(removingId)}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div className="direct-assign-tabs" role="tablist" aria-label="Direct assignment sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'assign'}
            className={tab === 'assign' ? 'is-active' : ''}
            onClick={() => {
              setTab('assign');
              setReviewStep(false);
            }}
          >
            <UserPlus size={14} /> Assign employees
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'team'}
            className={tab === 'team' ? 'is-active' : ''}
            onClick={() => {
              setTab('team');
              setReviewStep(false);
            }}
          >
            <Users size={14} /> Current team ({payload?.currentTeam.length ?? 0})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            className={tab === 'history' ? 'is-active' : ''}
            onClick={() => {
              setTab('history');
              setReviewStep(false);
            }}
          >
            <History size={14} /> Assignment history ({payload?.history.length ?? 0})
          </button>
        </div>

        <div className="modal-body direct-assign-body">
          {error && (
            <div className="error-inline" role="alert" style={{ marginBottom: 14 }}>
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          {loading && !payload ? (
            <div className="direct-assign-loading" role="status">
              <LoaderCircle size={18} className="loading-spinner" />
              <span>Checking employee eligibility and contract status…</span>
            </div>
          ) : (
            <>
              {project && !project.eligible && (
                <div className="notice" style={{ marginBottom: 14 }}>
                  <AlertCircle size={16} />
                  <div className="direct-assign-blocked-banner">
                    <span>{project.reason}</span>
                    {project.isLeadsLinked && (
                      <a
                        className="button row-action"
                        href={`/projects/${encodeURIComponent(project.id)}/team`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open Leads-linked assignments <ArrowUpRight size={14} />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {project && project.eligible && !project.isLeadsLinked && project.hasStaffingRequirements && (
                <div className="notice quiet" style={{ marginBottom: 14 }}>
                  <ShieldCheck size={16} />
                  <div className="direct-assign-blocked-banner">
                    <span>{project.reason}</span>
                    <a
                      className="button row-action"
                      href={`/projects/${encodeURIComponent(project.id)}/team`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Staffing &amp; offers <ArrowUpRight size={14} />
                    </a>
                  </div>
                </div>
              )}

              {tab === 'assign' && reviewStep && (
                <section className="bulk-review-panel" role="region" aria-label="Bulk assignment review">
                  <div className="bulk-review-panel__head">
                    <div>
                      <span className="eyebrow">STEP 2 OF 2 · REVIEW BEFORE SAVING</span>
                      <h3>Confirm assignment to {titleName}</h3>
                    </div>
                    <span className="badge paid">
                      <span />
                      Role: {projectRole}
                    </span>
                  </div>
                  <p className="muted">
                    New members receive the <b>{projectRole}</b> role on this project. Existing projects, accounts, signed contracts, and work history are preserved.
                    {availableAccountCount != null && (
                      <>
                        {' '}
                        <strong>
                          {availableAccountCount} work account{availableAccountCount === 1 ? '' : 's'} currently available
                        </strong>{' '}
                        on this project.
                      </>
                    )}
                  </p>
                  <div className="bulk-review-groups">
                    <div className="bulk-review-group">
                      <span className="direct-assign-pill is-eligible">
                        Ready to assign ({selectionReview.eligible.length})
                      </span>
                      {selectionReview.eligible.length > 0 ? (
                        <ul>
                          {selectionReview.eligible.map((c) => (
                            <li key={c.id}>
                              <b>{c.name}</b> <small className="muted">({c.email})</small>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">No eligible employees selected.</p>
                      )}
                    </div>
                    {selectionReview.alreadyAssigned.length > 0 && (
                      <div className="bulk-review-group">
                        <span className="direct-assign-pill is-skip">
                          Already assigned — will skip ({selectionReview.alreadyAssigned.length})
                        </span>
                        <ul>
                          {selectionReview.alreadyAssigned.map((c) => (
                            <li key={c.id}>
                              <b>{c.name}</b> <small className="muted">({c.currentProjectRole || 'Member'})</small>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {selectionReview.needsRequirementCount > 0 && (
                      <div className="bulk-review-group">
                        <span className="direct-assign-pill is-blocked">
                          Blocked — missing requirements ({selectionReview.needsRequirementCount})
                        </span>
                        <ul>
                          {[...selectionReview.blockedContracts, ...selectionReview.blockedOther].map((c) => (
                            <li key={c.id}>
                              <b>{c.name}</b> — <small className="muted">{c.reason}</small>
                            </li>
                          ))}
                        </ul>
                        {selectionReview.blockedContracts.length > 0 && (
                          <label className="confirmation-check direct-assign-contract-opt">
                            <input
                              type="checkbox"
                              checked={requestMissingContracts}
                              onChange={(e) => setRequestMissingContracts(e.target.checked)}
                            />
                            <span>
                              Request only missing agreements ({selectionReview.missingToRequest} new request
                              {selectionReview.missingToRequest === 1 ? '' : 's'})
                            </span>
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {tab === 'assign' && !reviewStep && (
                <>
                  {lastResult && (
                    <section className="direct-assign-results" role="status" aria-live="polite">
                      <div className="direct-assign-results__head">
                        <div>
                          <h3>
                            <CheckCircle2 size={16} /> Last save result
                          </h3>
                          <p>{lastResult.message}</p>
                        </div>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Dismiss save result"
                          onClick={() => setLastResult(null)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                      <div className="table-scroll">
                        <table className="direct-assign-table">
                          <thead>
                            <tr>
                              <th>Employee</th>
                              <th>Result</th>
                              <th>Details</th>
                            </tr>
                          </thead>
                          <tbody>
                            {lastResult.results.map((r) => {
                              const badge = OUTCOME_BADGE[r.outcome];
                              return (
                                <tr key={r.userId}>
                                  <td>
                                    <b>{r.name}</b>
                                    {r.email && <small className="cell-sub">{r.email}</small>}
                                  </td>
                                  <td>
                                    <span className={`badge ${badge.tone}`}>
                                      <span />
                                      {badge.label}
                                    </span>
                                  </td>
                                  <td>
                                    <span className="direct-assign-reason">{r.reason}</span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  <div className="notice quiet" style={{ marginBottom: 14 }}>
                    <ShieldCheck size={16} />
                    <span>
                      Direct assignment adds eligible existing employees without replacing the current team.
                      Passwords, signed contracts, existing project roles, work history, invoices, and payments are preserved.
                    </span>
                  </div>

                  <div className="direct-assign-toolbar">
                    <label className="search-box direct-assign-search">
                      <Search size={15} />
                      <input
                        placeholder="Search employees by name or email…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </label>
                    <label className="direct-assign-role">
                      <span>Role for new members</span>
                      <select
                        value={projectRole}
                        disabled={saving || !project?.eligible}
                        onChange={(e) => setProjectRole(e.target.value as (typeof ROLE_OPTIONS)[number])}
                      >
                        {ROLE_OPTIONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {summary && (
                    <div className="direct-assign-chips" role="group" aria-label="Filter employees by eligibility">
                      <button
                        type="button"
                        className={filter === 'all' ? 'is-active' : ''}
                        onClick={() => setFilter('all')}
                      >
                        All ({summary.total})
                      </button>
                      <button
                        type="button"
                        className={filter === 'eligible' ? 'is-active' : ''}
                        onClick={() => setFilter('eligible')}
                      >
                        Eligible ({summary.eligible})
                      </button>
                      <button
                        type="button"
                        className={filter === 'already_assigned' ? 'is-active' : ''}
                        onClick={() => setFilter('already_assigned')}
                      >
                        Already assigned ({summary.alreadyAssigned})
                      </button>
                      <button
                        type="button"
                        className={filter === 'needs_requirement' ? 'is-active' : ''}
                        onClick={() => setFilter('needs_requirement')}
                      >
                        Needs requirement ({summary.blockedContracts + summary.blockedOnboarding + summary.blockedInactive + (summary.blockedIneligible ?? 0)})
                      </button>
                      <div className="direct-assign-quick">
                        <button
                          type="button"
                          className="text-button"
                          disabled={!filteredCandidates.some((c) => c.status === 'eligible')}
                          onClick={selectAllEligible}
                        >
                          Select eligible
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          disabled={!filteredCandidates.length}
                          onClick={toggleAllVisible}
                        >
                          {allVisibleSelected ? 'Unselect visible' : 'Select visible'}
                        </button>
                        {selectedIds.length > 0 && (
                          <button type="button" className="text-button" onClick={() => setSelectedIds([])}>
                            Clear ({selectedIds.length})
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="table-scroll direct-assign-scroll">
                    <table className="direct-assign-table">
                      <thead>
                        <tr>
                          <th className="direct-assign-check">
                            <input
                              type="checkbox"
                              aria-label="Select all visible employees"
                              checked={allVisibleSelected}
                              ref={(el) => {
                                if (el) {
                                  el.indeterminate = visibleSelectedCount > 0 && !allVisibleSelected;
                                }
                              }}
                              disabled={!filteredCandidates.length || !project?.eligible}
                              onChange={toggleAllVisible}
                            />
                          </th>
                          <th>Employee</th>
                          <th>Existing access</th>
                          <th>Eligibility</th>
                          <th>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredCandidates.map((c) => {
                          const badge = CANDIDATE_BADGE[c.status];
                          const checked = selectedIds.includes(c.id);
                          const missingQuals = c.missingQualifications ?? [];
                          return (
                            <tr
                              key={c.id}
                              className={checked ? 'is-selected' : undefined}
                              onClick={() => {
                                if (project?.eligible && !saving) toggleOne(c.id);
                              }}
                            >
                              <td
                                className="direct-assign-check"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${c.name}`}
                                  disabled={!project?.eligible || saving}
                                  checked={checked}
                                  onChange={() => toggleOne(c.id)}
                                />
                              </td>
                              <td>
                                <div className="direct-assign-person">
                                  <span className="avatar small">{initials(c.name)}</span>
                                  <div>
                                    <b>{c.name}</b>
                                    <small className="cell-sub">{c.email}</small>
                                    {(c.department || c.position) && (
                                      <small className="cell-sub">
                                        {[c.department, c.position].filter(Boolean).join(' · ')}
                                      </small>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td>
                                {c.currentProjectRole ? (
                                  <small className="cell-sub">
                                    <b>This project:</b> {c.currentProjectRole}
                                  </small>
                                ) : null}
                                {c.otherProjects.length > 0 ? (
                                  <small
                                    className="cell-sub"
                                    title={c.otherProjects.map((p) => `${p.name} (${p.role})`).join(', ')}
                                  >
                                    {c.otherProjects.length} other project{c.otherProjects.length === 1 ? '' : 's'} · kept
                                  </small>
                                ) : (
                                  !c.currentProjectRole && <small className="cell-sub">No active projects</small>
                                )}
                                {c.requiredContractCount > 0 && (
                                  <small className="cell-sub">
                                    Agreements: {c.signedContractCount}/{c.requiredContractCount} signed
                                  </small>
                                )}
                              </td>
                              <td>
                                <span
                                  className={`badge ${
                                    missingQuals.length > 0 && c.status === 'blocked_ineligible'
                                      ? 'pending'
                                      : badge.tone
                                  }`}
                                >
                                  <span />
                                  {c.status === 'already_assigned' && c.currentProjectRole
                                    ? `${badge.label} · ${c.currentProjectRole}`
                                    : missingQuals.length > 0 && c.status === 'blocked_ineligible'
                                      ? 'Missing qualification'
                                      : badge.label}
                                </span>
                                {missingQuals.length > 0 && c.status === 'blocked_ineligible' && (
                                  <small className="cell-sub">
                                    Test: {missingQuals.join(', ')}
                                  </small>
                                )}
                              </td>
                              <td>
                                <span className="direct-assign-reason">{c.reason}</span>
                              </td>
                            </tr>
                          );
                        })}
                        {!loading && filteredCandidates.length === 0 && (
                          <tr>
                            <td colSpan={5}>
                              <div className="empty compact">
                                <p>No employees match your current search or filter.</p>
                              </div>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {selectedIds.length > 0 && (
                    <section className="direct-assign-review" aria-label="Selection review">
                      <div className="direct-assign-review__counts">
                        <span className="direct-assign-pill is-eligible">
                          Ready to assign: <b>{selectionReview.eligible.length}</b>
                        </span>
                        <span className="direct-assign-pill is-skip">
                          Already has access (skip): <b>{selectionReview.alreadyAssigned.length}</b>
                        </span>
                        <span className="direct-assign-pill is-blocked">
                          Needs requirement (block): <b>{selectionReview.needsRequirementCount}</b>
                        </span>
                      </div>
                      <p className="direct-assign-review__note">
                        New members receive the <b>{projectRole}</b> role on this project. Eligibility is rechecked on the server when saving.
                      </p>
                      {selectionReview.blockedContracts.length > 0 && (
                        <label className="confirmation-check direct-assign-contract-opt">
                          <input
                            type="checkbox"
                            checked={requestMissingContracts}
                            onChange={(e) => setRequestMissingContracts(e.target.checked)}
                          />
                          <span>
                            Request only missing agreements for employees with unsigned contracts (
                            {selectionReview.missingToRequest} new request{selectionReview.missingToRequest === 1 ? '' : 's'} ·
                            valid signed agreements are reused)
                          </span>
                        </label>
                      )}
                    </section>
                  )}
                </>
              )}

              {tab === 'team' && (
                <>
                  {confirmRemove && (
                    <div className="direct-assign-confirm" role="alertdialog" aria-label="Confirm removing project access">
                      <div>
                        <b>Remove {confirmRemove.name} from {titleName}?</b>
                        <p>
                          This is a separate action that removes access to this project and its work accounts only.
                          Their Workzone account, password, signed contracts, work history, invoices, payments, and all other projects are preserved.
                        </p>
                        {confirmRemove.hasRunningTimer && (
                          <p className="direct-assign-warn">
                            This employee has a running timer on this project. Stop the timer before removing access.
                          </p>
                        )}
                      </div>
                      <div className="direct-assign-confirm__actions">
                        <button
                          type="button"
                          className="button"
                          disabled={Boolean(removingId)}
                          onClick={() => setConfirmRemove(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="button danger-button"
                          disabled={Boolean(removingId) || confirmRemove.hasRunningTimer}
                          onClick={() => void confirmRemoval(confirmRemove)}
                        >
                          {removingId === confirmRemove.id ? 'Removing…' : 'Confirm removal'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="table-scroll">
                    <table className="direct-assign-table">
                      <thead>
                        <tr>
                          <th>Member</th>
                          <th>Project role</th>
                          <th>Account status</th>
                          <th>Other projects</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {(payload?.currentTeam ?? []).map((m) => (
                          <tr key={m.id}>
                            <td>
                              <div className="direct-assign-person">
                                <span className="avatar small">{initials(m.name)}</span>
                                <div>
                                  <b>{m.name}</b>
                                  <small className="cell-sub">{m.email}</small>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className="badge paid">
                                <span />
                                {m.projectRole}
                              </span>
                            </td>
                            <td>
                              <span className={`badge ${m.active ? 'active' : 'returned'}`}>
                                <span />
                                {m.active ? 'Active' : 'Inactive'}
                              </span>
                              {m.hasRunningTimer && <small className="cell-sub">Running timer</small>}
                            </td>
                            <td>
                              {m.otherProjectsCount > 0 ? (
                                <small
                                  className="cell-sub"
                                  title={m.otherProjects.map((p) => `${p.name} (${p.role})`).join(', ')}
                                >
                                  {m.otherProjectsCount} other project{m.otherProjectsCount === 1 ? '' : 's'}
                                </small>
                              ) : (
                                <small className="cell-sub">None</small>
                              )}
                            </td>
                            <td>
                              {project && !project.requiresWorkforceApproval && (
                                <button
                                  type="button"
                                  className="button danger-button row-action"
                                  disabled={Boolean(removingId)}
                                  onClick={() => setConfirmRemove(m)}
                                >
                                  <UserMinus size={14} /> Remove access
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                        {(payload?.currentTeam ?? []).length === 0 && (
                          <tr>
                            <td colSpan={5}>
                              <div className="empty compact">
                                <p>No employees are currently assigned to this project.</p>
                              </div>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {tab === 'history' && (
                <div className="table-scroll">
                  <table className="direct-assign-table">
                    <thead>
                      <tr>
                        <th>Time (Manila)</th>
                        <th>Administrator</th>
                        <th>Employee</th>
                        <th>Role</th>
                        <th>Result</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(payload?.history ?? []).map((h) => {
                        const badge = OUTCOME_BADGE[h.outcome];
                        return (
                          <tr key={h.id}>
                            <td className="tabular">{formatManila(h.createdAt)}</td>
                            <td>
                              <b>{h.adminName}</b>
                              {h.adminEmail && <small className="cell-sub">{h.adminEmail}</small>}
                            </td>
                            <td>
                              <b>{h.employeeName}</b>
                              {h.employeeEmail && <small className="cell-sub">{h.employeeEmail}</small>}
                            </td>
                            <td>{h.projectRole}</td>
                            <td>
                              <span className={`badge ${badge.tone}`}>
                                <span />
                                {badge.label}
                              </span>
                            </td>
                            <td>
                              <span className="direct-assign-reason">{h.reason}</span>
                            </td>
                          </tr>
                        );
                      })}
                      {(payload?.history ?? []).length === 0 && (
                        <tr>
                          <td colSpan={6}>
                            <div className="empty compact">
                              <p>No direct assignment history recorded for this project yet.</p>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          {tab === 'assign' && reviewStep ? (
            <>
              <button
                type="button"
                className="button"
                disabled={saving}
                onClick={() => setReviewStep(false)}
              >
                Back to selection
              </button>
              <button
                type="button"
                className="button primary"
                disabled={saving || loading || !project?.eligible || selectedIds.length === 0}
                onClick={() => void saveAssignments()}
              >
                {saving ? (
                  <>
                    <LoaderCircle size={15} className="loading-spinner" /> Saving…
                  </>
                ) : selectionReview.eligible.length > 0 ? (
                  <>
                    <CheckCircle2 size={15} /> Confirm &amp; assign ({selectionReview.eligible.length})
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={15} /> Confirm &amp; process ({selectedIds.length})
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="button"
                disabled={saving || Boolean(removingId)}
                onClick={onClose}
              >
                {tab === 'assign' ? 'Cancel' : 'Close'}
              </button>
              {tab === 'assign' && (
                <button
                  type="button"
                  className="button primary"
                  disabled={saving || loading || !project?.eligible || selectedIds.length === 0}
                  onClick={() => setReviewStep(true)}
                >
                  <UserPlus size={15} /> Review assignment ({selectedIds.length})
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
