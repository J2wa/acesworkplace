'use client';

import { useEffect, useMemo, useState } from 'react';
import { History, RefreshCw, Search } from 'lucide-react';
import type { Row } from '@/lib/workspace-row';

type AuditEntry = {
  id: string;
  actor?: string | null;
  actor_id?: string | null;
  entity: string;
  entity_id?: string | null;
  action: string;
  before_json?: string | null;
  after_json?: string | null;
  created_at: number;
};

type CategoryKey = 'all' | 'accounts' | 'projects' | 'tasks' | 'payroll' | 'users';

function categorizeAudit(entity: string, action: string): Exclude<CategoryKey, 'all'> {
  const e = entity.toLowerCase();
  const a = action.toLowerCase();
  if (e.includes('account') || e.includes('credential') || a.includes('share') || a.includes('rotat')) return 'accounts';
  if (e.includes('project') || e.includes('direct_assign') || e.includes('wz_') || e.includes('invite') || e.includes('recruit')) return 'projects';
  if (e.includes('task') || e.includes('claim')) return 'tasks';
  if (e.includes('invoice') || e.includes('payment') || e.includes('payroll') || e.includes('timesheet') || e.includes('time_')) return 'payroll';
  return 'users';
}

const formatManila = (ts: number) =>
  `${new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(ts)} PHT`;

function parseJsonSafe(raw?: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export default function AdminActivityPanel({
  isLive,
  inPreview,
  demoAudit,
  projects,
  accounts,
  users,
  onOpenFullAudit,
}: {
  isLive: boolean;
  inPreview: boolean;
  demoAudit?: AuditEntry[];
  projects: Row[];
  accounts: Row[];
  users: Row[];
  onOpenFullAudit: () => void;
}) {
  const [rows, setRows] = useState<AuditEntry[]>(() => (isLive ? [] : demoAudit ?? []));
  const [loading, setLoading] = useState(isLive && !inPreview);
  const [error, setError] = useState('');
  const [category, setCategory] = useState<CategoryKey>('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(15);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!isLive || inPreview) return;
    const controller = new AbortController();
    fetch('/api/audit', { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const j = await res.json().catch(() => []);
        if (!res.ok) throw new Error((j as { error?: string }).error || 'Unable to load activity history.');
        if (!controller.signal.aborted) {
          setRows(Array.isArray(j) ? (j as AuditEntry[]) : []);
          setError('');
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to load activity history.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [isLive, inPreview, version]);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [String(p.id), String(p.name)])),
    [projects],
  );
  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [String(a.id), String(a.name)])),
    [accounts],
  );
  const userMap = useMemo(
    () => new Map(users.map((u) => [String(u.id), String(u.name)])),
    [users],
  );

  const sourceRows = useMemo(() => (isLive ? rows : demoAudit ?? []), [isLive, rows, demoAudit]);

  const counts = useMemo(() => {
    const map: Record<CategoryKey, number> = {
      all: sourceRows.length,
      accounts: 0,
      projects: 0,
      tasks: 0,
      payroll: 0,
      users: 0,
    };
    for (const r of sourceRows) {
      map[categorizeAudit(r.entity, r.action)] += 1;
    }
    return map;
  }, [sourceRows]);

  const resolveSummary = (entry: AuditEntry): string => {
    const after = parseJsonSafe(entry.after_json);
    const before = parseJsonSafe(entry.before_json);
    const payload = after ?? before ?? {};
    const parts: string[] = [];
    const targetName =
      (entry.entity_id &&
        (projectMap.get(entry.entity_id) ||
          accountMap.get(entry.entity_id) ||
          userMap.get(entry.entity_id))) ||
      (typeof payload.name === 'string' ? payload.name : '') ||
      (typeof payload.video_id === 'string' ? payload.video_id : '');
    if (targetName) parts.push(targetName);
    if (typeof payload.project_id === 'string' && projectMap.has(payload.project_id)) {
      const pName = projectMap.get(payload.project_id)!;
      if (pName !== targetName) parts.push(pName);
    }
    if (typeof payload.user_id === 'string' && userMap.has(payload.user_id)) {
      const uName = userMap.get(payload.user_id)!;
      if (uName !== targetName) parts.push(uName);
    }
    return parts.join(' · ');
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sourceRows.filter((entry) => {
      if (category !== 'all' && categorizeAudit(entry.entity, entry.action) !== category) return false;
      if (!q) return true;
      const hay = [
        entry.actor ?? '',
        entry.entity,
        entry.action,
        entry.entity_id ?? '',
        entry.before_json ?? '',
        entry.after_json ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [sourceRows, category, search]);

  const shown = filtered.slice(0, limit);

  return (
    <section className="card aact-panel" aria-label="Administrative activity history">
      <div className="aact-head">
        <div>
          <h2>
            <History size={18} aria-hidden="true" />
            Administrative activity history <span className="count-pill tabular">{filtered.length}</span>
          </h2>
          <p className="muted">Recent changes to accounts, teams, projects, approvals, and security (Manila time).</p>
        </div>
        <div className="aact-head-actions">
          {isLive && !inPreview && (
            <button
              type="button"
              className="button row-action"
              onClick={() => {
                setLoading(true);
                setVersion((v) => v + 1);
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              Refresh
            </button>
          )}
          <button type="button" className="button row-action" onClick={onOpenFullAudit}>
            Open full audit modal
          </button>
        </div>
      </div>

      <div className="aact-controls">
        <div className="adir-chips" role="group" aria-label="Filter activity by category">
          {(
            [
              ['all', 'All', counts.all],
              ['accounts', 'Accounts & Access', counts.accounts],
              ['projects', 'Projects & Team', counts.projects],
              ['tasks', 'Tasks & QA', counts.tasks],
              ['payroll', 'Payroll & Time', counts.payroll],
              ['users', 'Users & Security', counts.users],
            ] as const
          ).map(([key, label, value]) => (
            <button
              key={key}
              type="button"
              aria-pressed={category === key}
              className={`overview-filter-chip${category === key ? ' is-active' : ''}`}
              onClick={() => setCategory(key)}
            >
              {label}
              <span className="tabular">{value}</span>
            </button>
          ))}
        </div>
        <label className="search-box aact-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search administrative activity"
            placeholder="Filter by actor, action, entity…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>

      {error && (
        <p className="error-inline" role="alert">
          {error}
        </p>
      )}
      {loading && <p className="muted" role="status">Loading activity history…</p>}

      {!loading && shown.length > 0 && (
        <ul className="aact-list">
          {shown.map((entry) => {
            const cat = categorizeAudit(entry.entity, entry.action);
            const summary = resolveSummary(entry);
            const beforeObj = parseJsonSafe(entry.before_json);
            const afterObj = parseJsonSafe(entry.after_json);
            return (
              <li key={entry.id} className="aact-item">
                <div className="aact-item__top">
                  <div className="aact-item__title">
                    <b>{entry.actor || 'System'}</b>
                    <span className="badge paid">
                      <span />
                      {entry.action}
                    </span>
                    <span className="aact-entity">{entry.entity}</span>
                    {summary && <span className="muted">· {summary}</span>}
                  </div>
                  <time className="aact-time tabular" dateTime={new Date(entry.created_at).toISOString()}>
                    {formatManila(entry.created_at)}
                  </time>
                </div>
                <div className="aact-item__meta">
                  <span className={`aact-cat-tag is-${cat}`}>{cat}</span>
                  {(beforeObj || afterObj) && (
                    <details className="aact-diff">
                      <summary>View recorded changes</summary>
                      {beforeObj && (
                        <>
                          <small>Before</small>
                          <pre>{JSON.stringify(beforeObj, null, 2)}</pre>
                        </>
                      )}
                      {afterObj && (
                        <>
                          <small>After</small>
                          <pre>{JSON.stringify(afterObj, null, 2)}</pre>
                        </>
                      )}
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!loading && !shown.length && !error && (
        <div className="empty compact">
          <History size={20} aria-hidden="true" />
          <p>{sourceRows.length ? 'No activity entries match these filters.' : 'No recorded changes yet.'}</p>
        </div>
      )}

      {filtered.length > limit && (
        <div className="aact-more">
          <button type="button" className="button" onClick={() => setLimit((prev) => prev + 35)}>
            Show more ({filtered.length - limit} remaining)
          </button>
        </div>
      )}
    </section>
  );
}
