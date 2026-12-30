'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Eye,
  FolderKanban,
  KeyRound,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { hours } from '@/lib/core.mjs';
import RecordDeletion from './record-deletion';
import { path } from './zone/shared';
import type { Row } from '@/lib/workspace-row';

export type PresenceEntry = {
  id: string;
  online: number;
  last_active_at: number | null;
};

export type PayoutStatusEntry = {
  complete: boolean;
  missingFields: string[];
  missingLabels: string[];
};

const money = (cents: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }).format(cents / 100);

const formatManilaShort = (ms: number) =>
  `${new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(ms)} PHT`;

function DirAvatar({ name, photo, small = false }: { name: string; photo?: string | null; small?: boolean }) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const initials = (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .map((x) => x[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  const hues = [217, 199, 162, 232, 32, 345];
  let hash = 0;
  for (const ch of name || 'U') hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  if (photo && failedPhoto !== photo) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        className={`avatar avatar-img${small ? ' small' : ''}`}
        src={photo}
        alt={name}
        onError={() => setFailedPhoto(photo)}
      />
    );
  }
  return (
    <span
      className={`avatar${small ? ' small' : ''}`}
      style={{ '--avatar-hue': hues[hash % hues.length] } as React.CSSProperties}
    >
      {initials}
    </span>
  );
}

export function MemberProfileDrawer({
  member,
  projects,
  assignments,
  accounts,
  accountAssignments,
  rawTasks,
  rawTimes,
  payRows,
  presence,
  pendingOnboarding,
  payoutStatus,
  isSuperAdminMember,
  canPreviewEmployee,
  onClose,
  onViewTasks,
  onOpenTimesheet,
  onEditUser,
  onManageProjectTeam,
  onPreviewEmployee,
}: {
  member: Row;
  projects: Row[];
  assignments: Row[];
  accounts: Row[];
  accountAssignments: Row[];
  rawTasks: Row[];
  rawTimes: Row[];
  payRows: Row[];
  presence?: PresenceEntry;
  pendingOnboarding: boolean;
  payoutStatus?: PayoutStatusEntry;
  isSuperAdminMember: boolean;
  canPreviewEmployee: boolean;
  onClose: () => void;
  onViewTasks: (userId: string) => void;
  onOpenTimesheet: (userId: string) => void;
  onEditUser: (member: Row) => void;
  onManageProjectTeam: (project: Row) => void;
  onPreviewEmployee?: (userId: string) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const uid = String(member.id);
  const memberProjects = assignments
    .filter((a) => String(a.user_id) === uid)
    .map((a) => projects.find((p) => String(p.id) === String(a.project_id)))
    .filter((p): p is Row => Boolean(p && !p.deleted_at));

  const memberAccounts = accountAssignments
    .filter((a) => String(a.user_id) === uid)
    .map((a) => accounts.find((acc) => String(acc.id) === String(a.account_id)))
    .filter((acc): acc is Row => Boolean(acc && !acc.deleted_at));

  const memberTasks = rawTasks.filter((t) => String(t.user_id) === uid && t.status !== 'FAILED');
  const approvedCount = memberTasks.filter((t) => t.status === 'APPROVED').length;
  const pendingCount = memberTasks.filter((t) => t.status === 'PENDING').length;
  const returnedCount = memberTasks.filter((t) => t.status === 'RETURNED').length;
  const loggedSeconds = rawTimes
    .filter((t) => String(t.user_id) === uid && t.end_ms)
    .reduce((sum, t) => sum + (Number(t.end_ms) - Number(t.start_ms)) / 1000, 0);

  const memberPay = payRows.filter((r) => String(r.user_id) === uid);
  const approvedCents = memberPay.reduce(
    (sum, r) => sum + Number(r.paid_invoice_id ? r.cents : r.approved_cents || 0),
    0,
  );
  const estimatedCents = memberPay.reduce((sum, r) => sum + Number(r.cents || 0), 0);
  const firstName = String(member.name || 'member').split(' ')[0];
  const isOnline = Boolean(presence?.online);

  return createPortal(
    <div
      className="side-drawer-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="side-drawer" role="dialog" aria-modal="true" aria-label="Employee quick profile">
        <header className="side-drawer__head">
          <div className="side-drawer__identity">
            <DirAvatar name={String(member.name)} photo={member.photo as string | null | undefined} />
            <div>
              <h2>{String(member.name)}</h2>
              <small>{String(member.email)}</small>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="button side-drawer__close"
            aria-label="Close employee profile"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="side-drawer__body">
          <div className="side-drawer__pills">
            <span className={`badge ${member.deleted_at ? 'returned' : member.active ? 'active' : 'inactive'}`}>
              <span />
              {member.deleted_at ? 'Deleted' : member.active ? 'Active' : 'Inactive'}
            </span>
            <span className="badge paid">
              <span />
              {isSuperAdminMember ? 'Super Admin' : member.role === 'ADMIN' ? 'Administrator' : 'Contributor'}
            </span>
            {presence && (
              <span className={`presence-status ${isOnline ? 'is-online' : 'is-offline'}`}>
                <span aria-hidden="true" />
                {isOnline ? 'Online now' : presence.last_active_at ? `Last seen ${formatManilaShort(presence.last_active_at)}` : 'Offline'}
              </span>
            )}
          </div>

          {(member.department || member.position || member.employment || member.code || member.availability) && (
            <section className="side-drawer__section">
              <h3>Profile details</h3>
              <dl className="side-drawer__kv">
                {member.code && (
                  <>
                    <dt>Employee ID</dt>
                    <dd>{String(member.code)}</dd>
                  </>
                )}
                {member.department && (
                  <>
                    <dt>Department</dt>
                    <dd>{String(member.department)}</dd>
                  </>
                )}
                {member.position && (
                  <>
                    <dt>Position</dt>
                    <dd>{String(member.position)}</dd>
                  </>
                )}
                {member.employment && (
                  <>
                    <dt>Employment</dt>
                    <dd>{String(member.employment)}</dd>
                  </>
                )}
                {member.availability && (
                  <>
                    <dt>Availability</dt>
                    <dd>{String(member.availability)}</dd>
                  </>
                )}
              </dl>
            </section>
          )}

          {member.role === 'EMPLOYEE' && (
            <section className="side-drawer__section">
              <h3>Readiness</h3>
              <div className="side-drawer__readiness">
                <div className="side-drawer__readiness-row">
                  <span>Onboarding &amp; agreements</span>
                  {pendingOnboarding ? (
                    <span className="badge pending">
                      <AlertCircle size={12} aria-hidden="true" /> Pending onboarding
                    </span>
                  ) : (
                    <span className="badge active">
                      <CheckCircle2 size={12} aria-hidden="true" /> Complete
                    </span>
                  )}
                </div>
                <div className="side-drawer__readiness-row">
                  <span>Payment profile</span>
                  {payoutStatus && !payoutStatus.complete ? (
                    <span className="badge pending" title={payoutStatus.missingLabels.join(', ')}>
                      <AlertCircle size={12} aria-hidden="true" /> Missing: {payoutStatus.missingLabels.join(', ')}
                    </span>
                  ) : (
                    <span className="badge active">
                      <CheckCircle2 size={12} aria-hidden="true" /> Complete
                    </span>
                  )}
                </div>
              </div>
            </section>
          )}

          <section className="side-drawer__section">
            <h3>Period activity &amp; pay snapshot</h3>
            <div className="side-drawer__stats">
              <div>
                <small>Approved</small>
                <strong className="tabular">{approvedCount}</strong>
              </div>
              <div>
                <small>Pending QA</small>
                <strong className="tabular">{pendingCount}</strong>
              </div>
              <div>
                <small>Returned</small>
                <strong className="tabular">{returnedCount}</strong>
              </div>
              <div>
                <small>Hours logged</small>
                <strong className="tabular">{hours(loggedSeconds)}h</strong>
              </div>
              <div>
                <small>Approved pay</small>
                <strong className="tabular">{money(approvedCents)}</strong>
              </div>
              <div>
                <small>Estimated pay</small>
                <strong className="tabular">{money(estimatedCents)}</strong>
              </div>
            </div>
          </section>

          <section className="side-drawer__section">
            <h3>Assigned projects ({memberProjects.length})</h3>
            {memberProjects.length ? (
              <ul className="side-drawer__list">
                {memberProjects.map((proj) => (
                  <li key={String(proj.id)}>
                    <a href={path(String(proj.id))} className="side-drawer__link">
                      <FolderKanban size={14} aria-hidden="true" />
                      <span>{String(proj.name)}</span>
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      className="button row-action"
                      onClick={() => {
                        onClose();
                        onManageProjectTeam(proj);
                      }}
                    >
                      Team
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Not assigned to any active projects yet.</p>
            )}
          </section>

          <section className="side-drawer__section">
            <h3>Assigned work accounts ({memberAccounts.length})</h3>
            {memberAccounts.length ? (
              <ul className="side-drawer__list">
                {memberAccounts.map((acc) => {
                  const proj = projects.find((p) => String(p.id) === String(acc.project_id));
                  const ownerCount = accountAssignments.filter((x) => String(x.account_id) === String(acc.id)).length;
                  return (
                    <li key={String(acc.id)}>
                      <a href={path(String(acc.project_id), 'accounts')} className="side-drawer__link">
                        <KeyRound size={14} aria-hidden="true" />
                        <span>
                          <b>{String(acc.name)}</b>
                          <small className="cell-sub">{String(proj?.name ?? 'Project').split(' – ')[0]}</small>
                        </span>
                      </a>
                      <span className={`badge ${ownerCount > 1 ? 'pending' : acc.active ? 'active' : 'inactive'}`}>
                        <span />
                        {ownerCount > 1 ? `Shared (${ownerCount})` : acc.active ? 'Active' : 'Disabled'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted">No work accounts assigned yet.</p>
            )}
          </section>
        </div>

        <footer className="side-drawer__footer">
          <button
            type="button"
            className="button"
            onClick={() => {
              onClose();
              onViewTasks(uid);
            }}
          >
            View tasks
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              onClose();
              onOpenTimesheet(uid);
            }}
          >
            <Clock3 size={14} aria-hidden="true" />
            Timesheet
          </button>
          {!member.deleted_at && (
            <button
              type="button"
              className="button"
              onClick={() => {
                onClose();
                onEditUser(member);
              }}
            >
              Manage
            </button>
          )}
          {canPreviewEmployee && member.role === 'EMPLOYEE' && !member.deleted_at && onPreviewEmployee && (
            <button
              type="button"
              className="button primary"
              onClick={() => {
                onClose();
                onPreviewEmployee(uid);
              }}
            >
              <Eye size={14} aria-hidden="true" />
              Preview as {firstName}
            </button>
          )}
        </footer>
      </aside>
    </div>,
    document.body,
  );
}

export default function AdminDirectoryPanel({
  users,
  projects,
  assignments,
  accounts,
  accountAssignments,
  rawTasks,
  rawTimes,
  payRows,
  presenceMap,
  pendingOnboardingIds,
  payoutStatusByUser,
  canPreviewEmployee,
  isLive,
  showDeleted,
  onToggleShowDeleted,
  externalFilter,
  onFilterChange,
  onViewTasks,
  onOpenTimesheet,
  onEditUser,
  onManageProjectTeam,
  onPreviewEmployee,
  onOpenBulkAssignPicker,
  onReload,
  onNotice,
  compact = false,
  selectedMemberForDrawer,
  onSelectMemberForDrawer,
  superAdminUserId,
}: {
  users: Row[];
  projects: Row[];
  assignments: Row[];
  accounts: Row[];
  accountAssignments: Row[];
  rawTasks: Row[];
  rawTimes: Row[];
  payRows: Row[];
  presenceMap?: Map<string, PresenceEntry>;
  pendingOnboardingIds?: Set<string>;
  payoutStatusByUser?: Record<string, PayoutStatusEntry>;
  canPreviewEmployee: boolean;
  isLive: boolean;
  showDeleted: boolean;
  onToggleShowDeleted?: (checked: boolean) => void;
  externalFilter?: string;
  onFilterChange?: (next: string) => void;
  onViewTasks: (userId: string) => void;
  onOpenTimesheet: (userId: string) => void;
  onEditUser: (member: Row) => void;
  onManageProjectTeam: (project: Row) => void;
  onPreviewEmployee?: (userId: string) => void;
  onOpenBulkAssignPicker?: () => void;
  onReload: () => Promise<void>;
  onNotice: (msg: string) => void;
  compact?: boolean;
  selectedMemberForDrawer?: Row | null;
  onSelectMemberForDrawer?: (member: Row | null) => void;
  superAdminUserId?: string;
}) {
  const [search, setSearch] = useState('');
  const [localFilter, setLocalFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'online' | 'projects' | 'tasks' | 'hours'>('name');
  const [internalDrawerMember, setInternalDrawerMember] = useState<Row | null>(null);

  const activeFilter = externalFilter ?? localFilter;
  const setFilter = (next: string) => {
    setLocalFilter(next);
    onFilterChange?.(next);
  };

  const drawerMember = selectedMemberForDrawer !== undefined ? selectedMemberForDrawer : internalDrawerMember;
  const setDrawerMember = (member: Row | null) => {
    if (onSelectMemberForDrawer) onSelectMemberForDrawer(member);
    else setInternalDrawerMember(member);
  };

  const projectById = useMemo(
    () => new Map<string, Row>(projects.map((p) => [String(p.id), p])),
    [projects],
  );

  const enriched = useMemo(() => {
    return users.map((u) => {
      const uid = String(u.id);
      const userProjects = assignments
        .filter((a) => String(a.user_id) === uid)
        .map((a) => projectById.get(String(a.project_id)))
        .filter((p): p is Row => Boolean(p && !p.deleted_at && p.status === 'active'));
      const taskCount = rawTasks.filter((t) => String(t.user_id) === uid && t.status !== 'FAILED').length;
      const loggedSeconds = rawTimes
        .filter((t) => String(t.user_id) === uid && t.end_ms)
        .reduce((sum, t) => sum + (Number(t.end_ms) - Number(t.start_ms)) / 1000, 0);
      const online = Boolean(presenceMap?.get(uid)?.online);
      const isPendingOnboarding = Boolean(pendingOnboardingIds?.has(uid));
      const missingPayout =
        u.role === 'EMPLOYEE' && payoutStatusByUser?.[uid] ? !payoutStatusByUser[uid].complete : false;
      const unassigned = u.role === 'EMPLOYEE' && Boolean(u.active) && !u.deleted_at && userProjects.length === 0;
      return {
        user: u,
        projects: userProjects,
        taskCount,
        loggedSeconds,
        online,
        isPendingOnboarding,
        missingPayout,
        unassigned,
      };
    });
  }, [users, assignments, projectById, rawTasks, rawTimes, presenceMap, pendingOnboardingIds, payoutStatusByUser]);

  const counts = useMemo(() => {
    const visiblePool = enriched.filter((r) => !r.user.deleted_at);
    return {
      all: visiblePool.length,
      online: visiblePool.filter((r) => r.online).length,
      unassigned: visiblePool.filter((r) => r.unassigned).length,
      onboarding: visiblePool.filter((r) => r.isPendingOnboarding).length,
      missing_payout: visiblePool.filter((r) => r.missingPayout).length,
      admins: visiblePool.filter((r) => r.user.role === 'ADMIN').length,
      inactive: visiblePool.filter((r) => !r.user.active).length,
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = enriched.filter((r) => {
      if (r.user.deleted_at && !showDeleted) return false;
      if (projectFilter && !r.projects.some((p) => String(p.id) === projectFilter)) return false;
      if (activeFilter === 'online' && !r.online) return false;
      if (activeFilter === 'unassigned' && !r.unassigned) return false;
      if (activeFilter === 'onboarding' && !r.isPendingOnboarding) return false;
      if (activeFilter === 'missing_payout' && !r.missingPayout) return false;
      if (activeFilter === 'admins' && r.user.role !== 'ADMIN') return false;
      if (activeFilter === 'inactive' && r.user.active) return false;
      if (!q) return true;
      const hay = [
        r.user.name,
        r.user.email,
        r.user.department ?? '',
        r.user.position ?? '',
        r.user.code ?? '',
        ...r.projects.map((p) => p.name),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'online') return Number(b.online) - Number(a.online) || String(a.user.name).localeCompare(String(b.user.name));
      if (sortBy === 'projects') return b.projects.length - a.projects.length || String(a.user.name).localeCompare(String(b.user.name));
      if (sortBy === 'tasks') return b.taskCount - a.taskCount || String(a.user.name).localeCompare(String(b.user.name));
      if (sortBy === 'hours') return b.loggedSeconds - a.loggedSeconds || String(a.user.name).localeCompare(String(b.user.name));
      return String(a.user.name).localeCompare(String(b.user.name));
    });
  }, [enriched, showDeleted, projectFilter, activeFilter, search, sortBy]);

  return (
    <section className="card adir-panel" aria-label="Employee directory">
      <div className="adir-head">
        <div>
          <h2>
            <Users size={18} aria-hidden="true" />
            Employee directory <span className="count-pill tabular">{filtered.length}</span>
          </h2>
          <p className="muted">
            Search members, inspect onboarding or payout readiness, and open quick profiles without leaving the page.
          </p>
        </div>
        <div className="adir-head-actions">
          {onOpenBulkAssignPicker && (
            <button type="button" className="button" onClick={onOpenBulkAssignPicker}>
              <UserPlus size={15} aria-hidden="true" />
              Bulk assign
            </button>
          )}
          {onToggleShowDeleted && (
            <label className="deleted-toggle" style={{ margin: 0 }}>
              <span>
                <input
                  type="checkbox"
                  checked={showDeleted}
                  onChange={(e) => onToggleShowDeleted(e.target.checked)}
                />{' '}
                Show deleted
              </span>
            </label>
          )}
        </div>
      </div>

      <div className="adir-chips" role="group" aria-label="Filter employees">
        {(
          [
            ['all', 'All', counts.all],
            ...(presenceMap ? [['online', 'Online', counts.online] as const] : []),
            ['unassigned', 'Unassigned', counts.unassigned],
            ['onboarding', 'Pending onboarding', counts.onboarding],
            ['missing_payout', 'Missing payout', counts.missing_payout],
            ['admins', 'Admins', counts.admins],
            ['inactive', 'Inactive', counts.inactive],
          ] as const
        ).map(([key, label, value]) => (
          <button
            key={key}
            type="button"
            aria-pressed={activeFilter === key}
            className={`overview-filter-chip${activeFilter === key ? ' is-active' : ''}`}
            onClick={() => setFilter(key)}
          >
            {label}
            <span className="tabular">{value}</span>
          </button>
        ))}
      </div>

      <div className="adir-toolbar">
        <label className="search-box adir-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search employees"
            placeholder="Search name, email, department, or project…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select
          aria-label="Filter employees by project"
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
        >
          <option value="">All projects</option>
          {projects
            .filter((p) => !p.deleted_at && p.status === 'active')
            .map((p) => (
              <option key={String(p.id)} value={String(p.id)}>
                {String(p.name).split(' – ')[0]}
              </option>
            ))}
        </select>
        <select
          aria-label="Sort employees"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
        >
          <option value="name">Sort: Name</option>
          {presenceMap && <option value="online">Sort: Online first</option>}
          <option value="projects">Sort: Assigned projects</option>
          <option value="tasks">Sort: Tasks logged</option>
          <option value="hours">Sort: Working hours</option>
        </select>
      </div>

      <div className="table-scroll">
        <table className="adir-table">
          <thead>
            <tr>
              <th>Team member</th>
              <th>Role</th>
              <th>Assigned projects</th>
              <th>Readiness</th>
              <th>Tasks</th>
              <th>Hours</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(({ user: u, projects: userProjects, taskCount, loggedSeconds, online, isPendingOnboarding, missingPayout }) => (
              <tr key={String(u.id)}>
                <td data-label="Member">
                  <div className="person-cell">
                    <div className="adir-avatar-wrap">
                      <DirAvatar name={String(u.name)} photo={u.photo as string | null | undefined} small />
                      {presenceMap && (
                        <span
                          className={`adir-online-dot${online ? ' is-online' : ''}`}
                          title={online ? 'Online' : 'Offline'}
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <span>
                      <button
                        type="button"
                        className="id-link"
                        onClick={() => setDrawerMember(u)}
                      >
                        {String(u.name)}
                      </button>
                      <small className="cell-sub">{String(u.email)}</small>
                      {u.department ? <small className="cell-sub">{String(u.department)}</small> : null}
                    </span>
                  </div>
                </td>
                <td data-label="Role">{u.role === 'ADMIN' ? 'Administrator' : 'Contributor'}</td>
                <td data-label="Projects">
                  {userProjects.length > 0 ? (
                    <span title={userProjects.map((p) => String(p.name)).join(', ')}>
                      {userProjects.slice(0, 2).map((p) => String(p.name).split(' – ')[0]).join(', ')}
                      {userProjects.length > 2 ? ` +${userProjects.length - 2}` : ''}
                    </span>
                  ) : (
                    <span className="muted">Unassigned</span>
                  )}
                </td>
                <td data-label="Readiness">
                  {u.role === 'ADMIN' ? (
                    <span className="badge paid">
                      <ShieldCheck size={11} aria-hidden="true" /> Admin
                    </span>
                  ) : isPendingOnboarding ? (
                    <span className="badge pending">
                      <span /> Onboarding
                    </span>
                  ) : missingPayout ? (
                    <span className="badge returned">
                      <span /> Payout missing
                    </span>
                  ) : (
                    <span className="badge active">
                      <span /> Ready
                    </span>
                  )}
                </td>
                <td data-label="Tasks" className="tabular">{taskCount}</td>
                <td data-label="Hours" className="tabular">{hours(loggedSeconds)}h</td>
                <td data-label="Status">
                  <span className={`badge ${u.deleted_at ? 'returned' : u.active ? 'active' : 'inactive'}`}>
                    <span />
                    {u.deleted_at ? 'Deleted' : u.active ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td data-label="Actions">
                  <div className="record-actions">
                    <button
                      type="button"
                      className="button row-action"
                      onClick={() => setDrawerMember(u)}
                    >
                      Profile
                    </button>
                    {!u.deleted_at && (
                      <>
                        <button
                          type="button"
                          className="button row-action"
                          onClick={() => onViewTasks(String(u.id))}
                        >
                          View tasks
                        </button>
                        <button
                          type="button"
                          className="button row-action"
                          onClick={() => onEditUser(u)}
                        >
                          Manage
                        </button>
                      </>
                    )}
                    {!compact && u.role === 'EMPLOYEE' && isLive && (
                      <RecordDeletion
                        entity="users"
                        id={String(u.id)}
                        label={String(u.name)}
                        deleted={Boolean(u.deleted_at)}
                        onReload={onReload}
                        onNotice={onNotice}
                      />
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!filtered.length && (
        <div className="empty compact">
          <Users size={22} aria-hidden="true" />
          <p>No team members match your search or filters.</p>
          {(search || activeFilter !== 'all' || projectFilter) && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setSearch('');
                setFilter('all');
                setProjectFilter('');
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {drawerMember && (
        <MemberProfileDrawer
          member={drawerMember}
          projects={projects}
          assignments={assignments}
          accounts={accounts}
          accountAssignments={accountAssignments}
          rawTasks={rawTasks}
          rawTimes={rawTimes}
          payRows={payRows}
          presence={presenceMap?.get(String(drawerMember.id))}
          pendingOnboarding={Boolean(pendingOnboardingIds?.has(String(drawerMember.id)))}
          payoutStatus={payoutStatusByUser?.[String(drawerMember.id)]}
          isSuperAdminMember={Boolean(superAdminUserId && String(drawerMember.id) === superAdminUserId)}
          canPreviewEmployee={canPreviewEmployee}
          onClose={() => setDrawerMember(null)}
          onViewTasks={onViewTasks}
          onOpenTimesheet={onOpenTimesheet}
          onEditUser={onEditUser}
          onManageProjectTeam={onManageProjectTeam}
          onPreviewEmployee={onPreviewEmployee}
        />
      )}
    </section>
  );
}
