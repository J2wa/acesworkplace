'use client';

import { useMemo, useState } from 'react';
import { ArrowUpRight, KeyRound, Plus, Search, X } from 'lucide-react';
import RecordDeletion from './record-deletion';
import { path } from './zone/shared';
import type { Row } from '@/lib/workspace-row';

export type AccountInventoryStatus =
  | 'available'
  | 'assigned'
  | 'shared'
  | 'reserved'
  | 'rotation'
  | 'setup'
  | 'disabled'
  | 'deleted';

export function classifyAccountStatus(
  account: Row,
  assigneesCount: number,
): { key: AccountInventoryStatus; label: string; tone: string } {
  if (account.deleted_at) return { key: 'deleted', label: 'Deleted', tone: 'returned' };
  if (!account.active) return { key: 'disabled', label: 'Disabled', tone: 'inactive' };
  if (assigneesCount > 1) return { key: 'shared', label: `Shared (${assigneesCount})`, tone: 'pending' };
  if (assigneesCount === 1) return { key: 'assigned', label: 'Assigned', tone: 'paid' };
  if (Number(account.rotation_required) === 1) return { key: 'rotation', label: 'Rotation required', tone: 'returned' };
  if (Number(account.reserved) === 1) return { key: 'reserved', label: 'Reserved', tone: 'pending' };
  if (!Number(account.configured) && Number(account.dedicated) === 1) {
    return { key: 'setup', label: 'Setup required', tone: 'pending' };
  }
  return { key: 'available', label: 'Available', tone: 'active' };
}

export default function AdminAccountInventory({
  accounts,
  projects,
  users,
  accountAssignments,
  showDeleted,
  onToggleShowDeleted,
  initialAvailability = '',
  onClearInitialAvailability,
  onAddAccount,
  onEditAccount,
  onReload,
  onNotice,
}: {
  accounts: Row[];
  projects: Row[];
  users: Row[];
  accountAssignments: Row[];
  showDeleted: boolean;
  onToggleShowDeleted: (checked: boolean) => void;
  initialAvailability?: string;
  onClearInitialAvailability?: () => void;
  onAddAccount: () => void;
  onEditAccount: (account: Row) => void;
  onReload: () => Promise<void>;
  onNotice: (msg: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [memberFilter, setMemberFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState(initialAvailability);
  const [prevInitialAvailability, setPrevInitialAvailability] = useState(initialAvailability);

  if (initialAvailability !== prevInitialAvailability) {
    setPrevInitialAvailability(initialAvailability);
    if (initialAvailability) {
      setAvailabilityFilter(initialAvailability);
    }
  }

  const projectById = useMemo(
    () => new Map<string, Row>(projects.map((p) => [String(p.id), p])),
    [projects],
  );
  const userById = useMemo(
    () => new Map<string, Row>(users.map((u) => [String(u.id), u])),
    [users],
  );

  const enriched = useMemo(() => {
    const assigneesByAccount = new Map<string, Row[]>();
    for (const row of accountAssignments) {
      const aid = String(row.account_id);
      const u = userById.get(String(row.user_id));
      if (!u) continue;
      const list = assigneesByAccount.get(aid) ?? [];
      list.push(u);
      assigneesByAccount.set(aid, list);
    }
    return accounts
      .filter((a) => !projectById.get(String(a.project_id))?.deleted_at)
      .map((a) => {
        const assignees = assigneesByAccount.get(String(a.id)) ?? [];
        const status = classifyAccountStatus(a, assignees.length);
        const proj = projectById.get(String(a.project_id));
        const typeLabel =
          assignees.length > 1
            ? 'Shared'
            : Number(a.dedicated) === 1 || Number(a.configured) === 1
              ? 'Individual'
              : 'Tracking only';
        return {
          account: a,
          project: proj,
          assignees,
          status,
          typeLabel,
        };
      });
  }, [accounts, accountAssignments, projectById, userById]);

  const activeRows = useMemo(() => enriched.filter((r) => !r.account.deleted_at), [enriched]);

  const counts = useMemo(() => {
    const map = {
      total: activeRows.length,
      available: 0,
      assigned: 0,
      shared: 0,
      reserved: 0,
      needs_attention: 0,
      disabled: 0,
    };
    for (const r of activeRows) {
      if (r.status.key === 'available') map.available += 1;
      else if (r.status.key === 'assigned') map.assigned += 1;
      else if (r.status.key === 'shared') map.shared += 1;
      else if (r.status.key === 'reserved') map.reserved += 1;
      else if (r.status.key === 'rotation' || r.status.key === 'setup') map.needs_attention += 1;
      else if (r.status.key === 'disabled') map.disabled += 1;
    }
    return map;
  }, [activeRows]);

  const projectAvailability = useMemo(() => {
    const map = new Map<string, { id: string; name: string; total: number; available: number }>();
    for (const r of activeRows) {
      const pid = String(r.account.project_id);
      const existing = map.get(pid) ?? {
        id: pid,
        name: String(r.project?.name ?? 'Project').split(' – ')[0],
        total: 0,
        available: 0,
      };
      existing.total += 1;
      if (r.status.key === 'available') existing.available += 1;
      map.set(pid, existing);
    }
    return Array.from(map.values()).sort((a, b) => a.available - b.available || a.name.localeCompare(b.name));
  }, [activeRows]);

  const projectAvailabilityMap = useMemo(
    () => new Map(projectAvailability.map((item) => [item.id, item])),
    [projectAvailability],
  );

  const memberOptions = useMemo(() => {
    const countsByUser = new Map<string, number>();
    for (const r of activeRows) {
      for (const m of r.assignees) {
        const uid = String(m.id);
        countsByUser.set(uid, (countsByUser.get(uid) ?? 0) + 1);
      }
    }
    return users
      .filter((u) => !u.deleted_at && (countsByUser.get(String(u.id)) ?? 0) > 0)
      .map((u) => ({
        id: String(u.id),
        name: String(u.name),
        count: countsByUser.get(String(u.id)) ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [activeRows, users]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((r) => {
      if (r.account.deleted_at && !showDeleted) return false;
      if (projectFilter && String(r.account.project_id) !== projectFilter) return false;
      if (memberFilter === '__unassigned__' && r.assignees.length > 0) return false;
      if (
        memberFilter &&
        memberFilter !== '__unassigned__' &&
        !r.assignees.some((m) => String(m.id) === memberFilter)
      ) {
        return false;
      }
      if (availabilityFilter) {
        if (availabilityFilter === 'needs_attention') {
          if (r.status.key !== 'rotation' && r.status.key !== 'setup') return false;
        } else if (r.status.key !== availabilityFilter) {
          return false;
        }
      }
      if (!q) return true;
      const hay = [
        r.account.name,
        r.project?.name ?? '',
        r.typeLabel,
        r.status.label,
        ...r.assignees.map((m) => `${m.name} ${m.email ?? ''}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [enriched, showDeleted, projectFilter, memberFilter, availabilityFilter, search]);

  const hasFilters = Boolean(search.trim() || projectFilter || memberFilter || availabilityFilter);

  function clearFilters() {
    setSearch('');
    setProjectFilter('');
    setMemberFilter('');
    setAvailabilityFilter('');
    onClearInitialAvailability?.();
  }

  return (
    <section id="work-accounts-section" className="aai-panel" aria-label="Work account inventory">
      <div className="section-heading aai-heading">
        <div>
          <h2>
            Work accounts <span className="count-pill tabular">{filtered.length}</span>
          </h2>
          <p>Search account inventory by project, member, or availability. Manage sharing and rotation per project.</p>
          <label className="timer-preference">
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(e) => onToggleShowDeleted(e.target.checked)}
            />
            Show deleted work accounts
          </label>
        </div>
        <button type="button" className="button primary" onClick={onAddAccount}>
          <Plus size={15} aria-hidden="true" />
          Add account
        </button>
      </div>

      <div className="aai-summary-strip" role="group" aria-label="Filter accounts by availability">
        {(
          [
            ['', 'All active', counts.total, 'neutral'],
            ['available', 'Available', counts.available, 'ok'],
            ['assigned', 'Assigned', counts.assigned, 'info'],
            ['shared', 'Shared', counts.shared, 'warn'],
            ['reserved', 'Reserved', counts.reserved, 'warn'],
            ['needs_attention', 'Setup / Rotation', counts.needs_attention, 'danger'],
            ['disabled', 'Disabled', counts.disabled, 'muted'],
          ] as const
        ).map(([key, label, value, tone]) => (
          <button
            key={key || 'all'}
            type="button"
            aria-pressed={availabilityFilter === key}
            className={`aai-stat-chip tone-${tone}${availabilityFilter === key ? ' is-active' : ''}`}
            onClick={() => {
              setAvailabilityFilter(availabilityFilter === key ? '' : key);
              if (key !== initialAvailability) onClearInitialAvailability?.();
            }}
          >
            <span>{label}</span>
            <strong className="tabular">{value}</strong>
          </button>
        ))}
      </div>

      {projectAvailability.length > 0 && (
        <div className="aai-project-chips" aria-label="Remaining availability by project">
          <span className="aai-project-chips__label">Availability by project:</span>
          {projectAvailability.map((item) => {
            const active = projectFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                className={`aai-proj-pill${item.available === 0 ? ' is-empty' : ' is-ready'}${active ? ' is-active' : ''}`}
                onClick={() => setProjectFilter(active ? '' : item.id)}
              >
                <span>{item.name}</span>
                <b className="tabular">
                  {item.available}/{item.total} open
                </b>
              </button>
            );
          })}
        </div>
      )}

      <div className="card aai-card">
        <div className="aai-toolbar">
          <label className="search-box aai-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search work accounts"
              placeholder="Search account, project, or member…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <select
            aria-label="Filter accounts by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
          >
            <option value="">All projects</option>
            {projectAvailability.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.available} of {p.total} available)
              </option>
            ))}
          </select>
          <select
            aria-label="Filter accounts by member"
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value)}
          >
            <option value="">All members</option>
            <option value="__unassigned__">Unassigned only</option>
            {memberOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.count})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter accounts by availability"
            value={availabilityFilter}
            onChange={(e) => {
              setAvailabilityFilter(e.target.value);
              onClearInitialAvailability?.();
            }}
          >
            <option value="">All statuses</option>
            <option value="available">Available</option>
            <option value="assigned">Assigned</option>
            <option value="shared">Shared</option>
            <option value="reserved">Reserved</option>
            <option value="needs_attention">Needs setup / rotation</option>
            <option value="disabled">Disabled</option>
            {showDeleted && <option value="deleted">Deleted</option>}
          </select>
          {hasFilters && (
            <button type="button" className="button row-action" onClick={clearFilters}>
              <X size={14} aria-hidden="true" />
              Clear
            </button>
          )}
        </div>

        <div className="table-scroll">
          <table className="aai-table" aria-label="Work accounts inventory">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col">Project &amp; availability</th>
                <th scope="col">Assignees</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(({ account: a, project, assignees, status, typeLabel }) => {
                const projAvail = projectAvailabilityMap.get(String(a.project_id));
                const projLabel = String(project?.name ?? 'Project').split(' – ')[0];
                return (
                  <tr key={String(a.id)}>
                    <td data-label="Account">
                      <div className="aai-account-cell">
                        <b>{String(a.name)}</b>
                        <span
                          className={`aai-type-pill${
                            typeLabel === 'Shared'
                              ? ' is-shared'
                              : typeLabel === 'Individual'
                                ? ' is-individual'
                                : ''
                          }`}
                        >
                          {typeLabel}
                        </span>
                      </div>
                    </td>
                    <td data-label="Project">
                      <div className="aai-project-cell">
                        <a href={path(String(a.project_id), 'accounts')} className="aai-proj-link">
                          {projLabel}
                        </a>
                        {projAvail && (
                          <small className={`cell-sub tabular${projAvail.available === 0 ? ' text-warning' : ''}`}>
                            {projAvail.available} of {projAvail.total} available
                          </small>
                        )}
                      </div>
                    </td>
                    <td data-label="Assignees">
                      {assignees.length > 0 ? (
                        <div className="aai-assignees">
                          {assignees.map((m) => (
                            <span key={String(m.id)} className="aai-member-chip">
                              {String(m.name)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="muted">Unassigned</span>
                      )}
                    </td>
                    <td data-label="Status">
                      <span className={`badge ${status.tone}`}>
                        <span />
                        {status.label}
                      </span>
                    </td>
                    <td data-label="Actions">
                      <div className="record-actions">
                        {!a.deleted_at && project?.status === 'active' && (
                          <a
                            className="button row-action"
                            href={path(String(a.project_id), 'accounts')}
                            aria-label={`Manage access for ${String(a.name)}`}
                          >
                            Manage
                            <ArrowUpRight size={13} aria-hidden="true" />
                          </a>
                        )}
                        {!a.deleted_at && (
                          <button type="button" className="button row-action" onClick={() => onEditAccount(a)}>
                            Edit
                          </button>
                        )}
                        <RecordDeletion
                          entity="accounts"
                          id={String(a.id)}
                          label={String(a.name)}
                          deleted={Boolean(a.deleted_at)}
                          onReload={onReload}
                          onNotice={onNotice}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!filtered.length && (
          <div className="empty compact">
            <KeyRound size={22} aria-hidden="true" />
            <p>
              {accounts.length
                ? 'No work accounts match the current search or filters.'
                : 'Add a work account before your team starts logging tasks.'}
            </p>
            {hasFilters && (
              <button type="button" className="button" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
