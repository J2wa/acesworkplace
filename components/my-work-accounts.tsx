'use client';
import { useEffect, useMemo, useState } from 'react';
import { KeyRound, Plus, FolderKanban, Search, CheckCircle2, AlertTriangle } from 'lucide-react';
import AccountCredentials from './account-credentials';
import { ProjectWorkAction } from './project-accounts';
import { getSelectedAccount, setSelectedAccount, NAV_PREFS_EVENT } from '@/lib/nav-preferences';
import { getBlockedActionMessage } from '@/lib/project-display';
import type { Row } from '@/lib/workspace-row';

type FilterTab = 'all' | 'individual' | 'shared' | 'attention';

type Props = {
  projects: Row[];
  accounts: Row[];
  reload: () => Promise<void>;
  onLogTask: (projectId: string, accountId?: string) => void;
  onOpenProject: (projectId: string) => void;
  preview?: boolean;
};

function accountStatusInfo(a: Row): { label: string; tone: 'ok' | 'warn' | 'muted'; needsAttention: boolean } {
  if (a.deleted_at) return { label: 'Deleted', tone: 'warn', needsAttention: true };
  if (!a.active) return { label: 'Disabled', tone: 'warn', needsAttention: true };
  if (Number(a.rotation_required) === 1) return { label: 'Rotation required', tone: 'warn', needsAttention: true };
  if (Number(a.reserved) === 1) return { label: 'Reserved', tone: 'warn', needsAttention: true };
  if (!a.configured && Number(a.dedicated) === 1) {
    return { label: 'Setup required', tone: 'warn', needsAttention: true };
  }
  return { label: 'Active', tone: 'ok', needsAttention: false };
}

export default function MyWorkAccounts({
  projects,
  accounts,
  reload,
  onLogTask,
  onOpenProject,
  preview = false,
}: Props) {
  const [tab, setTab] = useState<FilterTab>('all');
  const [query, setQuery] = useState('');
  const [selectedMap, setSelectedMap] = useState<Record<string, string>>({});

  const projectMap = useMemo(() => new Map(projects.map((p) => [String(p.id), p])), [projects]);

  useEffect(() => {
    const sync = () => {
      const next: Record<string, string> = {};
      for (const p of projects) {
        const saved = getSelectedAccount(String(p.id));
        if (saved) next[String(p.id)] = saved;
      }
      setSelectedMap(next);
    };
    sync();
    window.addEventListener(NAV_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(NAV_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [projects]);

  const enrichedAccounts = useMemo(() => {
    return accounts
      .filter((a) => !a.deleted_at && projectMap.has(String(a.project_id)))
      .map((a) => {
        const proj = projectMap.get(String(a.project_id))!;
        const isShared = Number(a.shared) === 1 || Number(a.owners_count ?? 1) > 1;
        const status = accountStatusInfo(a);
        return { account: a, project: proj, isShared, status };
      });
  }, [accounts, projectMap]);

  const unassignedProjects = useMemo(() => {
    const assignedProjectIds = new Set(enrichedAccounts.map((item) => String(item.project.id)));
    return projects.filter(
      (p) => !p.deleted_at && p.status === 'active' && !assignedProjectIds.has(String(p.id)),
    );
  }, [projects, enrichedAccounts]);

  const counts = useMemo(() => {
    let individual = 0;
    let shared = 0;
    let attention = unassignedProjects.length;
    for (const item of enrichedAccounts) {
      if (item.isShared) shared++;
      else individual++;
      if (item.status.needsAttention) attention++;
    }
    return {
      all: enrichedAccounts.length + unassignedProjects.length,
      individual,
      shared,
      attention,
    };
  }, [enrichedAccounts, unassignedProjects]);

  const q = query.trim().toLowerCase();

  const visibleAccounts = enrichedAccounts.filter((item) => {
    if (tab === 'individual' && item.isShared) return false;
    if (tab === 'shared' && !item.isShared) return false;
    if (tab === 'attention' && !item.status.needsAttention) return false;
    if (!q) return true;
    return (
      String(item.account.name || '').toLowerCase().includes(q) ||
      String(item.project.name || '').toLowerCase().includes(q)
    );
  });

  const visibleUnassigned = unassignedProjects.filter((proj) => {
    if (tab === 'individual' || tab === 'shared') return false;
    if (!q) return true;
    return String(proj.name || '').toLowerCase().includes(q);
  });

  return (
    <section id="work-accounts-section" className="my-work-accounts" aria-label="My work accounts">
      <div className="section-heading">
        <div>
          <h2>My Work Accounts</h2>
          <p>
            Manage credentials, distinguish shared and individual accounts, and choose which account
            to pre-select when logging tasks.
          </p>
        </div>
      </div>

      <div className="mwa-toolbar">
        <div className="mwa-tabs" role="tablist" aria-label="Filter work accounts">
          {(
            [
              ['all', 'All', counts.all],
              ['individual', 'Individual', counts.individual],
              ['shared', 'Shared', counts.shared],
              ['attention', 'Needs attention', counts.attention],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`mwa-tab ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              <span>{label}</span>
              <span className="mwa-tab-count">{count}</span>
            </button>
          ))}
        </div>
        <label className="mwa-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search accounts or projects…"
            aria-label="Search work accounts"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>

      {visibleAccounts.length > 0 && (
        <div className="mwa-grid">
          {visibleAccounts.map(({ account, project, isShared, status }) => {
            const pid = String(project.id);
            const aid = String(account.id);
            const projectAccounts = enrichedAccounts.filter((x) => String(x.project.id) === pid);
            const savedId = selectedMap[pid];
            const isSelected = savedId === aid || (!savedId && projectAccounts.length === 1);
            return (
              <article key={aid} className={`card mwa-card ${isSelected ? 'is-selected' : ''}`}>
                <div className="mwa-card-head">
                  <div>
                    <div className="mwa-project-label">{project.name}</div>
                    <h3>{account.name}</h3>
                  </div>
                  <div className="mwa-badges">
                    <span className={`mwa-pill ${isShared ? 'shared' : 'individual'}`}>
                      {isShared ? 'Shared' : 'Individual'}
                    </span>
                    <span className={`mwa-pill tone-${status.tone}`}>{status.label}</span>
                  </div>
                </div>

                {projectAccounts.length > 1 && (
                  <p className="mwa-note">
                    {isSelected
                      ? 'Default account selected when logging tasks in this project.'
                      : 'Click "Use for logging" to pre-select this account in the task form.'}
                  </p>
                )}

                {status.needsAttention && (
                  <p className="mwa-warning" role="note">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>
                      {Number(account.rotation_required) === 1
                        ? 'Password rotation is required before resuming work on this account.'
                        : !account.active
                          ? 'This account is disabled. Contact your project manager.'
                          : !account.configured
                            ? 'Login credentials have not been configured yet. Ask your administrator.'
                            : 'This account is currently reserved. Contact your project manager.'}
                    </span>
                  </p>
                )}

                <div className="mwa-card-actions">
                  {projectAccounts.length > 1 && (
                    <button
                      type="button"
                      className={`button ${isSelected ? 'active-chip' : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedAccount(pid, aid)}
                    >
                      {isSelected && <CheckCircle2 size={14} aria-hidden="true" />}
                      {isSelected ? 'Selected for logging' : 'Use for logging'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button primary"
                    disabled={preview}
                    onClick={() => onLogTask(pid, aid)}
                  >
                    <Plus size={14} aria-hidden="true" />
                    Log task
                  </button>
                  <button type="button" className="button" onClick={() => onOpenProject(pid)}>
                    <FolderKanban size={14} aria-hidden="true" />
                    Open project
                  </button>
                </div>

                {Boolean(account.active) && !Number(account.rotation_required) && (
                  <AccountCredentials
                    accountId={aid}
                    isAdmin={false}
                    workUrl={project.work_enabled === 1 ? String(project.work_url || '') : ''}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}

      {visibleUnassigned.length > 0 && (
        <div className="mwa-unassigned">
          <h3>Projects needing a work account</h3>
          <div className="mwa-grid">
            {visibleUnassigned.map((proj) => {
              const pid = String(proj.id);
              const reason = getBlockedActionMessage(proj.work_action_reason);
              const canClaim = proj.work_action === 'claim';
              return (
                <article key={pid} className="card mwa-card mwa-card-empty">
                  <div className="mwa-card-head">
                    <div>
                      <div className="mwa-project-label">Active project</div>
                      <h3>{proj.name}</h3>
                    </div>
                    <span className="mwa-pill tone-warn">
                      {canClaim && Number(proj.available_account_count) > 0
                        ? `${proj.available_account_count} available`
                        : 'No account assigned'}
                    </span>
                  </div>
                  <p className="mwa-note">
                    {reason ||
                      (canClaim
                        ? 'Claim an available work account to view credentials and start working.'
                        : 'No work account is assigned to you yet. Open the project page or contact your project manager.')}
                  </p>
                  <div className="mwa-card-actions">
                    {proj.work_action && !preview && (
                      <ProjectWorkAction
                        projectId={pid}
                        name={String(proj.name)}
                        action={proj.work_action}
                        reload={reload}
                        preview={preview}
                      />
                    )}
                    <button type="button" className="button" onClick={() => onOpenProject(pid)}>
                      <FolderKanban size={14} aria-hidden="true" />
                      Open project
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {!visibleAccounts.length && !visibleUnassigned.length && (
        <div className="empty">
          <KeyRound size={24} aria-hidden="true" />
          <h3>No matching work accounts</h3>
          <p>
            {tab === 'attention'
              ? 'All assigned work accounts are active and ready.'
              : 'Try clearing your search or selecting another filter tab.'}
          </p>
        </div>
      )}
    </section>
  );
}
