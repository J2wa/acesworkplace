'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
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
  photo?: string | null;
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
  photo?: string | null;
  workspaceRole: string;
  projectRole: string;
  active: boolean;
  isDeleted?: boolean;
  isExited?: boolean;
  accessStatus?: 'active' | 'inactive' | 'offboarded' | 'deleted';
  canUpdateRole?: boolean;
  canRemove?: boolean;
  otherProjectsCount: number;
  otherProjects: Array<{ id: string; name: string; role: string }>;
  hasRunningTimer: boolean;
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
};

type SaveResult = {
  message: string;
  results: Array<{
    userId: string;
    name: string;
    email: string;
    outcome: AssignmentOutcome;
    projectRole: string;
    reason: string;
  }>;
};

const ROLE_OPTIONS = ['Contributor', 'Lead', 'QA', 'Manager'] as const;

const CANDIDATE_BADGE: Record<CandidateStatus, { label: string; tone: string }> = {
  eligible: { label: 'Eligible', tone: 'active' },
  already_assigned: { label: 'Already assigned', tone: 'paid' },
  blocked_contracts: { label: 'Unsigned agreement', tone: 'pending' },
  blocked_onboarding: { label: 'Incomplete onboarding', tone: 'pending' },
  blocked_inactive: { label: 'Inactive / Offboarded', tone: 'returned' },
  blocked_ineligible: { label: 'Blocked', tone: 'returned' },
};

const OUTCOME_BADGE: Record<AssignmentOutcome, { label: string; tone: string }> = {
  assigned: { label: 'Assigned', tone: 'active' },
  skipped_duplicate: { label: 'Skipped duplicate', tone: 'paid' },
  blocked_contracts: { label: 'Unsigned agreement', tone: 'pending' },
  blocked_onboarding: { label: 'Incomplete onboarding', tone: 'pending' },
  blocked_inactive: { label: 'Inactive / Offboarded', tone: 'returned' },
  blocked_ineligible: { label: 'Blocked', tone: 'returned' },
  removed: { label: 'Removed', tone: 'returned' },
};

const ACCESS_BADGE: Record<string, { label: string; tone: string }> = {
  active: { label: 'Active', tone: 'active' },
  inactive: { label: 'Inactive', tone: 'returned' },
  offboarded: { label: 'Offboarded', tone: 'returned' },
  deleted: { label: 'Deleted', tone: 'returned' },
};

function TeamAvatar({ name, photo }: { name: string; photo?: string | null }) {
  const [failed, setFailed] = useState(false);
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((x) => x[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?';
  const hues = [217, 199, 162, 232, 32, 345];
  let hash = 0;
  for (const ch of name) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;

  if (photo && !failed) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        className="avatar small avatar-img"
        src={photo}
        alt={name}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className="avatar small"
      style={{ '--avatar-hue': hues[hash % hues.length] } as React.CSSProperties}
    >
      {initials}
    </span>
  );
}

export default function ProjectTeamTab({
  projectId,
  projectName,
  isLive,
  onChanged,
  onNotice,
  onTeamCount,
}: {
  projectId: string;
  projectName: string;
  isLive: boolean;
  onChanged: () => Promise<void>;
  onNotice: (msg: string) => void;
  onTeamCount?: (count: number) => void;
}) {
  const [payload, setPayload] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'eligible' | 'already_assigned' | 'needs_requirement'>('all');
  const [assignRole, setAssignRole] = useState<(typeof ROLE_OPTIONS)[number]>('Contributor');
  const [requestMissingContracts, setRequestMissingContracts] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [roleBusyId, setRoleBusyId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<TeamMember | null>(null);
  const [lastResult, setLastResult] = useState<SaveResult | null>(null);

  const load = useCallback(async () => {
    if (!isLive) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/projects/direct-assignment?project_id=${encodeURIComponent(projectId)}&role=${encodeURIComponent(assignRole)}`,
        { cache: 'no-store' },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load project team.');
      const next = data as WorkspacePayload;
      setPayload(next);
      onTeamCount?.(next.currentTeam.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project team.');
    } finally {
      setLoading(false);
    }
  }, [isLive, projectId, assignRole, onTeamCount]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const candidates = useMemo(() => payload?.candidates ?? [], [payload?.candidates]);
  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates.filter((c) => {
      if (filter === 'eligible' && c.status !== 'eligible') return false;
      if (filter === 'already_assigned' && c.status !== 'already_assigned') return false;
      if (
        filter === 'needs_requirement' &&
        !['blocked_contracts', 'blocked_onboarding', 'blocked_inactive', 'blocked_ineligible'].includes(
          c.status,
        )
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

  function toggleOne(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function selectAllEligible() {
    const eligibleIds = filteredCandidates.filter((c) => c.status === 'eligible').map((c) => c.id);
    setSelectedIds((prev) => [...new Set([...prev, ...eligibleIds])]);
  }

  async function assignSelected() {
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
          projectRole: assignRole,
          requestMissingContracts,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not add employees.');
      setLastResult(data as SaveResult);
      setSelectedIds([]);
      setReviewing(false);
      onNotice(data.message || 'Employees assigned.');
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to assign employees.');
    } finally {
      setSaving(false);
    }
  }

  async function changeRole(member: TeamMember, nextRole: string) {
    if (roleBusyId || nextRole === member.projectRole) return;
    setRoleBusyId(member.id);
    setError('');
    try {
      const res = await fetch('/api/projects/direct-assignment/role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          userId: member.id,
          projectRole: nextRole,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update project role.');
      onNotice(data.message || `Updated ${member.name}'s role to ${nextRole}.`);
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update role.');
    } finally {
      setRoleBusyId(null);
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
      if (!res.ok) throw new Error(data.error || 'Could not remove employee.');
      setConfirmRemove(null);
      onNotice(data.message || `Removed ${member.name} from ${projectName}.`);
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Removal failed.');
    } finally {
      setRemovingId(null);
    }
  }

  if (!isLive) {
    return (
      <div className="notice quiet">
        <Users size={16} />
        <span>Project team management with live eligibility checks is available in the live workspace.</span>
      </div>
    );
  }

  const project = payload?.project;
  const team = payload?.currentTeam ?? [];
  const summary = payload?.summary;

  return (
    <div className="project-team-tab">
      {error && (
        <div className="error-inline" role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {loading && !payload ? (
        <div className="direct-assign-loading" role="status">
          <LoaderCircle size={18} className="loading-spinner" />
          <span>Loading project team and eligibility checks…</span>
        </div>
      ) : (
        <>
          {project && (
            <div className="project-team-head">
              <div className="project-team-meta">
                <span className={`badge ${project.isLeadsLinked ? 'pending' : 'active'}`}>
                  <span />
                  {project.isLeadsLinked ? 'Leads-linked project' : 'Direct Workzone project'}
                </span>
                {project.hasStaffingRequirements && (
                  <span className="badge paid">
                    <span />
                    Qualification checks active
                  </span>
                )}
                <span className="project-team-count">
                  <Users size={14} /> {team.length} assigned {team.length === 1 ? 'member' : 'members'}
                </span>
              </div>
              <div className="project-team-actions">
                {project.eligible && (
                  <button
                    type="button"
                    className={`button ${showAdd ? '' : 'primary'}`}
                    onClick={() => {
                      setShowAdd((v) => !v);
                      setLastResult(null);
                    }}
                  >
                    {showAdd ? <X size={15} /> : <UserPlus size={15} />}
                    {showAdd ? 'Close Add Employees' : 'Add Employees'}
                  </button>
                )}
                <a
                  className="button row-action"
                  href={`/projects/${encodeURIComponent(project.id)}/team`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {project.isLeadsLinked ? 'Leads-linked workflow' : 'Offers & staffing'}
                  <ArrowUpRight size={14} />
                </a>
              </div>
            </div>
          )}

          {project && !project.eligible && (
            <div className="notice" role="status">
              <AlertCircle size={16} />
              <div className="direct-assign-blocked-banner">
                <span>{project.reason}</span>
              </div>
            </div>
          )}

          {showAdd && project?.eligible && (
            <section className="project-team-add-drawer" aria-label="Add employees to project">
              <div className="direct-assign-toolbar">
                <label className="direct-assign-search">
                  <Search size={15} />
                  <input
                    type="search"
                    placeholder="Search employees by name, email, or department…"
                    aria-label="Search employees to add"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <label className="direct-assign-role">
                  <span>Project role</span>
                  <select
                    aria-label="Project role for selected employees"
                    value={assignRole}
                    onChange={(e) => setAssignRole(e.target.value as (typeof ROLE_OPTIONS)[number])}
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="direct-assign-chips">
                <button type="button" className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>
                  All ({summary?.total ?? 0})
                </button>
                <button
                  type="button"
                  className={filter === 'eligible' ? 'is-active' : ''}
                  onClick={() => setFilter('eligible')}
                >
                  Eligible ({summary?.eligible ?? 0})
                </button>
                <button
                  type="button"
                  className={filter === 'already_assigned' ? 'is-active' : ''}
                  onClick={() => setFilter('already_assigned')}
                >
                  Already assigned ({summary?.alreadyAssigned ?? 0})
                </button>
                <button
                  type="button"
                  className={filter === 'needs_requirement' ? 'is-active' : ''}
                  onClick={() => setFilter('needs_requirement')}
                >
                  Blocked (
                  {(summary?.blockedContracts ?? 0) +
                    (summary?.blockedOnboarding ?? 0) +
                    (summary?.blockedInactive ?? 0) +
                    (summary?.blockedIneligible ?? 0)}
                  )
                </button>
                <div className="direct-assign-quick">
                  <button type="button" className="text-button" onClick={selectAllEligible}>
                    Select eligible
                  </button>
                  {selectedIds.length > 0 && (
                    <button type="button" className="text-button" onClick={() => setSelectedIds([])}>
                      Clear ({selectedIds.length})
                    </button>
                  )}
                </div>
              </div>

              <label className="project-team-checkbox-note">
                <input
                  type="checkbox"
                  checked={requestMissingContracts}
                  onChange={(e) => setRequestMissingContracts(e.target.checked)}
                />
                <span>Request only missing agreements for blocked candidates (reuses valid signed contracts)</span>
              </label>

              <div className="direct-assign-scroll">
                <table className="direct-assign-table">
                  <thead>
                    <tr>
                      <th className="direct-assign-check" aria-label="Select" />
                      <th>Employee</th>
                      <th>Eligibility</th>
                      <th>Details / Blockers</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCandidates.map((c) => {
                      const badge = CANDIDATE_BADGE[c.status];
                      const checked = selectedIds.includes(c.id);
                      const disabled = c.status === 'already_assigned' || c.status === 'blocked_inactive';
                      return (
                        <tr key={c.id} className={checked ? 'is-selected' : undefined}>
                          <td className="direct-assign-check">
                            <input
                              type="checkbox"
                              aria-label={`Select ${c.name}`}
                              checked={checked}
                              disabled={disabled || saving}
                              onChange={() => toggleOne(c.id)}
                            />
                          </td>
                          <td>
                            <div className="direct-assign-person">
                              <TeamAvatar name={c.name} photo={c.photo} />
                              <div>
                                <b>{c.name}</b>
                                <small className="cell-sub">{c.email}</small>
                                {c.department && <small className="cell-sub">{c.department}</small>}
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className={`badge ${badge.tone}`}>
                              <span />
                              {badge.label}
                            </span>
                            {c.otherProjects.length > 0 && (
                              <small className="cell-sub">
                                Keeps {c.otherProjects.length} other project{c.otherProjects.length === 1 ? '' : 's'}
                              </small>
                            )}
                          </td>
                          <td>
                            <span className="direct-assign-reason">{c.reason}</span>
                          </td>
                        </tr>
                      );
                    })}
                    {!filteredCandidates.length && (
                      <tr>
                        <td colSpan={4}>
                          <div className="empty compact">
                            <p>No employees match this search or filter.</p>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {reviewing && selectedIds.length > 0 && (() => {
                const byId = new Map(candidates.map((c) => [c.id, c]));
                const chosen = selectedIds.map((id) => byId.get(id)).filter((c): c is CandidateRow => Boolean(c));
                const eligible = chosen.filter((c) => c.status === 'eligible');
                const blocked = chosen.filter((c) => c.status !== 'eligible');
                return (
                  <section className="bulk-review-panel" role="region" aria-label="Review employee assignment">
                    <div className="bulk-review-panel__head">
                      <strong>Review assignment · Role: {assignRole}</strong>
                      <span className="muted">{chosen.length} selected</span>
                    </div>
                    {eligible.length > 0 && (
                      <div className="bulk-review-group">
                        <span className="direct-assign-pill is-eligible">Ready to assign ({eligible.length})</span>
                        <ul>
                          {eligible.map((c) => (
                            <li key={c.id}>{c.name} <small className="muted">({c.email})</small></li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {blocked.length > 0 && (
                      <div className="bulk-review-group">
                        <span className="direct-assign-pill is-blocked">Blocked / missing requirements ({blocked.length})</span>
                        <ul>
                          {blocked.map((c) => (
                            <li key={c.id}>{c.name} — <small className="muted">{c.reason}</small></li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </section>
                );
              })()}

              <div className="project-team-add-footer">
                <small>
                  Direct assignment preserves existing accounts, agreements, other project access, tasks, timesheets, and payments.
                </small>
                <div className="project-team-footer-btns">
                  {reviewing ? (
                    <>
                      <button
                        type="button"
                        className="button"
                        disabled={saving}
                        onClick={() => setReviewing(false)}
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        className="button primary"
                        disabled={saving || !selectedIds.length}
                        onClick={() => void assignSelected()}
                      >
                        {saving ? (
                          <>
                            <LoaderCircle size={14} className="loading-spinner" />
                            Assigning…
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={14} />
                            Confirm assignment ({selectedIds.length})
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="button primary"
                      disabled={saving || !selectedIds.length}
                      onClick={() => setReviewing(true)}
                    >
                      <UserPlus size={14} />
                      Review &amp; assign ({selectedIds.length})
                    </button>
                  )}
                </div>
              </div>
            </section>
          )}

          {lastResult && (
            <section className="direct-assign-results" role="status" aria-live="polite">
              <div className="direct-assign-results__head">
                <div>
                  <h3>
                    <CheckCircle2 size={15} /> Assignment summary
                  </h3>
                  <p>{lastResult.message}</p>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Dismiss assignment summary"
                  onClick={() => setLastResult(null)}
                >
                  <X size={15} />
                </button>
              </div>
              <div className="project-team-outcome-list">
                {lastResult.results.map((r) => {
                  const badge = OUTCOME_BADGE[r.outcome];
                  return (
                    <div key={r.userId} className="project-team-outcome-row">
                      <div>
                        <b>{r.name}</b>
                        <small className="cell-sub">{r.reason}</small>
                      </div>
                      <span className={`badge ${badge.tone}`}>
                        <span />
                        {badge.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {confirmRemove && (
            <section className="project-team-confirm" role="alertdialog" aria-labelledby="confirm-remove-team-title">
              <div>
                <h3 id="confirm-remove-team-title">
                  Remove {confirmRemove.name} from {projectName}?
                </h3>
                <p>
                  This revokes access to this project and its work accounts only. Their account credentials,
                  signed agreements, other project assignments, tasks, timesheets, and payment history remain preserved.
                </p>
              </div>
              <div className="project-team-confirm__actions">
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
                  disabled={Boolean(removingId)}
                  onClick={() => void confirmRemoval(confirmRemove)}
                >
                  {removingId === confirmRemove.id ? 'Removing…' : 'Confirm remove access'}
                </button>
              </div>
            </section>
          )}

          <div className="direct-assign-scroll project-team-list-wrap">
            <table className="direct-assign-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Project role</th>
                  <th>Access status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {team.map((m) => {
                  const accKey = m.accessStatus || (m.active ? 'active' : 'inactive');
                  const accBadge = ACCESS_BADGE[accKey] ?? ACCESS_BADGE.inactive;
                  return (
                    <tr key={m.id}>
                      <td>
                        <div className="direct-assign-person">
                          <TeamAvatar name={m.name} photo={m.photo} />
                          <div>
                            <b>{m.name}</b>
                            <small className="cell-sub">{m.email}</small>
                            {m.otherProjectsCount > 0 && (
                              <small className="cell-sub">
                                Also in {m.otherProjectsCount} other project{m.otherProjectsCount === 1 ? '' : 's'}
                              </small>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        {m.canUpdateRole ? (
                          <select
                            className="project-role-select"
                            aria-label={`Project role for ${m.name}`}
                            value={m.projectRole}
                            disabled={roleBusyId === m.id}
                            onChange={(e) => void changeRole(m, e.target.value)}
                          >
                            {ROLE_OPTIONS.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="account-tag">{m.projectRole}</span>
                        )}
                      </td>
                      <td>
                        <div className="project-team-status-stack">
                          <span className={`badge ${accBadge.tone}`}>
                            <span />
                            {accBadge.label}
                          </span>
                          {m.hasRunningTimer && <small className="cell-sub">Timer running</small>}
                        </div>
                      </td>
                      <td>
                        {project?.isLeadsLinked ? (
                          <small className="cell-sub">Managed via Leads-linked workflow</small>
                        ) : (
                          <button
                            type="button"
                            className="button row-action danger-button"
                            disabled={Boolean(removingId) || m.hasRunningTimer}
                            title={
                              m.hasRunningTimer
                                ? 'Stop the running timer before removing access.'
                                : `Remove ${m.name} from ${projectName}`
                            }
                            onClick={() => setConfirmRemove(m)}
                          >
                            <UserMinus size={14} />
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!team.length && (
                  <tr>
                    <td colSpan={4}>
                      <div className="empty compact">
                        <Users size={22} />
                        <p>No employees assigned to this project yet.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p className="project-team-footnote">
            <ShieldCheck size={14} />
            Saving unrelated project settings never overwrites this team list.
          </p>
        </>
      )}
    </div>
  );
}
