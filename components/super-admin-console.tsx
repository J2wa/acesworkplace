'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  CheckCircle2,
  KeyRound,
  Settings,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { profitSummary } from '@/lib/profit-core.mjs';
import {
  computeProjectProgress,
  formatDeadlinePht,
} from '@/lib/project-display';
import {
  deleteManagementFilter,
  getSavedManagementFilters,
  NAV_PREFS_EVENT,
  saveManagementFilter,
  type SavedManagementFilter,
} from '@/lib/nav-preferences';
import { classifyAccountStatus } from './admin-account-inventory';
import AdminDirectoryPanel, { type PayoutStatusEntry, type PresenceEntry } from './admin-directory';
import AdminActivityPanel from './admin-activity-panel';
import HelpTip from './help-tip';
import { path } from './zone/shared';
import type { Row } from '@/lib/workspace-row';

const money = (cents: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }).format(cents / 100);

export default function SuperAdminConsole({
  data,
  users,
  projects,
  activeProjects,
  accounts,
  rawTasks,
  rawTimes,
  payRows,
  selectedPay,
  zoneProjects,
  filters,
  period,
  applyPeriod,
  setFilters,
  projectQuery,
  setProjectQuery,
  adminTotalPending,
  overdueCount,
  returnedCount,
  completedTasksCount,
  onJumpToQueueTab,
  queueCard,
  isLive,
  inPreview,
  canPreviewEmployee,
  onOpen,
  onGo,
  onViewTasks,
  onOpenTimesheet,
  onPreviewEmployee,
  onBulkAssign,
  onOpenAvailableAccounts,
  onOpenFullAudit,
  onReload,
  onNotice,
  inspectedMember,
  onInspectMember,
  superAdminUserId,
  onOpenBulkAssignPicker,
}: {
  data: Row;
  users: Row[];
  projects: Row[];
  activeProjects: Row[];
  accounts: Row[];
  rawTasks: Row[];
  rawTimes: Row[];
  payRows: Row[];
  selectedPay: { total_cents: number; people: Row[]; task_count: number };
  zoneProjects: Row[];
  filters: Row;
  period: string;
  applyPeriod: (value: string) => void;
  setFilters: React.Dispatch<React.SetStateAction<Row>>;
  projectQuery: string;
  setProjectQuery: (v: string) => void;
  adminTotalPending: number;
  overdueCount: number;
  returnedCount: number;
  completedTasksCount: number;
  onJumpToQueueTab: (tab: 'tasks' | 'hours' | 'sheets' | 'claims') => void;
  queueCard: React.ReactNode;
  isLive: boolean;
  inPreview: boolean;
  canPreviewEmployee: boolean;
  onOpen: (type: string, row?: Row, initialTab?: 'settings' | 'team') => void;
  onGo: (page: string) => void;
  onViewTasks: (userId: string) => void;
  onOpenTimesheet: (userId: string) => void;
  onPreviewEmployee?: (userId: string) => void;
  onBulkAssign?: (project: Row) => void;
  onOpenAvailableAccounts: () => void;
  onOpenFullAudit: () => void;
  onReload: () => Promise<void>;
  onNotice: (msg: string) => void;
  inspectedMember: Row | null;
  onInspectMember: (member: Row | null) => void;
  superAdminUserId?: string;
  onOpenBulkAssignPicker?: () => void;
}) {
  const [presenceMap, setPresenceMap] = useState<Map<string, PresenceEntry> | undefined>(undefined);
  const [projectFilter, setProjectFilter] = useState<'all' | 'needs_review' | 'low_accounts' | 'deadlines' | 'direct' | 'leads'>('all');
  const [projectSort, setProjectSort] = useState<'name' | 'deadline' | 'pending' | 'available_accounts' | 'team'>('name');
  const [memberFilter, setMemberFilter] = useState('all');
  const [savedPresets, setSavedPresets] = useState<SavedManagementFilter[]>(() =>
    typeof window !== 'undefined' ? getSavedManagementFilters() : [],
  );
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');

  useEffect(() => {
    const syncPresets = () => setSavedPresets(getSavedManagementFilters());
    window.addEventListener(NAV_PREFS_EVENT, syncPresets);
    window.addEventListener('storage', syncPresets);
    return () => {
      window.removeEventListener(NAV_PREFS_EVENT, syncPresets);
      window.removeEventListener('storage', syncPresets);
    };
  }, []);

  useEffect(() => {
    if (!isLive || inPreview) return;
    let stopped = false;
    let running = false;
    const controller = new AbortController();
    async function loadPresence() {
      if (stopped || running || document.visibilityState !== 'visible') return;
      running = true;
      try {
        const res = await fetch('/api/admin/presence', { cache: 'no-store', signal: controller.signal });
        if (!res.ok) return;
        const j = await res.json();
        if (!stopped && Array.isArray(j.users)) {
          const next = new Map<string, PresenceEntry>();
          for (const u of j.users as PresenceEntry[]) next.set(String(u.id), u);
          setPresenceMap(next);
        }
      } catch {
        /* Non-blocking live presence refresh. */
      } finally {
        running = false;
      }
    }
    void loadPresence();
    const timer = window.setInterval(() => void loadPresence(), 30000);
    const onVis = () => void loadPresence();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isLive, inPreview]);

  const assignments: Row[] = useMemo(() => data.assignments ?? [], [data.assignments]);
  const accountAssignments: Row[] = useMemo(() => data.account_assignments ?? [], [data.account_assignments]);
  const payoutStatusByUser = useMemo(
    () => (data.payout_status_by_user ?? {}) as Record<string, PayoutStatusEntry>,
    [data.payout_status_by_user],
  );
  const pendingOnboardingIds = useMemo(
    () => new Set<string>((data.pending_onboarding_user_ids ?? []).map(String)),
    [data.pending_onboarding_user_ids],
  );
  const detailsById = useMemo(
    () => new Map<string, Row>(zoneProjects.map((p) => [String(p.id), p])),
    [zoneProjects],
  );

  // --- Workforce metrics ---
  const activeEmployees = useMemo(
    () => users.filter((u) => u.role === 'EMPLOYEE' && Boolean(u.active) && !u.deleted_at),
    [users],
  );
  const activeProjectIdSet = useMemo(() => new Set(activeProjects.map((p) => String(p.id))), [activeProjects]);
  const unassignedMembersCount = useMemo(
    () =>
      activeEmployees.filter(
        (u) => !assignments.some((a) => String(a.user_id) === String(u.id) && activeProjectIdSet.has(String(a.project_id))),
      ).length,
    [activeEmployees, assignments, activeProjectIdSet],
  );
  const onlineCount = useMemo(() => {
    if (!presenceMap) return null;
    let total = 0;
    for (const u of users) {
      if (!u.deleted_at && presenceMap.get(String(u.id))?.online) total += 1;
    }
    return total;
  }, [presenceMap, users]);
  const missingPayoutCount = useMemo(
    () => activeEmployees.filter((u) => payoutStatusByUser[String(u.id)]?.complete === false).length,
    [activeEmployees, payoutStatusByUser],
  );

  const projectRows = useMemo(() => {
    return activeProjects.map((p) => {
      const pid = String(p.id);
      const detail = detailsById.get(pid);
      const projMembers = assignments
        .filter((a) => String(a.project_id) === pid)
        .map((a) => String(a.user_id))
        .filter((uid) => users.some((u) => String(u.id) === uid && !u.deleted_at));
      const projAccounts = accounts.filter((a) => String(a.project_id) === pid && !a.deleted_at);
      let availableAccounts = 0;
      let assignedAccounts = 0;
      let sharedAccounts = 0;
      for (const acc of projAccounts) {
        const ownersCount = accountAssignments.filter((x) => String(x.account_id) === String(acc.id)).length;
        const st = classifyAccountStatus(acc, ownersCount);
        if (st.key === 'available') availableAccounts += 1;
        if (st.key === 'assigned' || st.key === 'shared') assignedAccounts += 1;
        if (st.key === 'shared') sharedAccounts += 1;
      }
      const pendingQa = Number(detail?.pending ?? 0);
      const returnedQa = Number(detail?.returned ?? 0);
      const approvedQa = Number(detail?.approved ?? 0);
      const dueRaw = detail?.due ?? p.due;
      const dueInfo = formatDeadlinePht(dueRaw);
      const hoursLogged =
        detail?.hours != null
          ? Number(detail.hours)
          : rawTimes
              .filter((t) => String(t.project_id) === pid && t.end_ms)
              .reduce((sum, t) => sum + (Number(t.end_ms) - Number(t.start_ms)) / 3600000, 0);
      const prog = computeProjectProgress({
        pay_basis: p.pay_basis,
        hourly_target: p.hourly_target,
        task_target: p.task_target ?? detail?.target,
        approved: approvedQa,
        pending: pendingQa,
        returned: returnedQa,
        hours: hoursLogged,
        submitted_total: Number(detail?.submitted_total ?? approvedQa + pendingQa + returnedQa),
      });
      return {
        project: p,
        detail,
        teamCount: new Set(projMembers).size,
        totalAccounts: projAccounts.length,
        availableAccounts,
        assignedAccounts,
        sharedAccounts,
        pendingQa,
        returnedQa,
        approvedQa,
        dueInfo,
        prog,
        isLeadsLinked: Boolean(p.is_leads_linked),
      };
    });
  }, [activeProjects, detailsById, assignments, users, accounts, accountAssignments, rawTimes]);

  const totalAvailableAccounts = useMemo(
    () => projectRows.reduce((sum, r) => sum + r.availableAccounts, 0),
    [projectRows],
  );
  const zeroAccountProjectsCount = useMemo(
    () => projectRows.filter((r) => r.totalAccounts > 0 && r.availableAccounts === 0).length,
    [projectRows],
  );
  const upcomingDeadlinesCount = useMemo(
    () => projectRows.filter((r) => r.dueInfo.urgency === 'overdue' || r.dueInfo.urgency === 'soon').length,
    [projectRows],
  );
  const averageProgress = useMemo(() => {
    const withPct = projectRows.filter((r) => r.prog.percent !== null);
    if (!withPct.length) return null;
    return Math.round(withPct.reduce((sum, r) => sum + (r.prog.percent ?? 0), 0) / withPct.length);
  }, [projectRows]);

  // --- Finance metrics ---
  const estimatedPayrollCents = useMemo(
    () => payRows.reduce((sum, r) => sum + Number(r.cents || 0), 0),
    [payRows],
  );
  const financeSummary = useMemo(() => {
    const groups = profitSummary(data.profit_rows ?? [], filters);
    return groups.reduce(
      (acc: { revenue: number; profit: number }, g: Row) => ({
        revenue: acc.revenue + Number(g.revenue_cents || 0),
        profit: acc.profit + Number(g.profit_cents || 0),
      }),
      { revenue: 0, profit: 0 },
    );
  }, [data.profit_rows, filters]);
  const unpaidInvoicesCount = useMemo(() => {
    const deletedSet = new Set((data.invoices ?? []).filter((i: Row) => i.deleted_at).map((i: Row) => i.id));
    return (data.invoices ?? []).filter((i: Row) => !deletedSet.has(i.id) && i.status && i.status !== 'PAID').length;
  }, [data.invoices]);

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    const list = projectRows.filter((r) => {
      if (filters.project && String(r.project.id) !== String(filters.project)) return false;
      if (q && !String(r.project.name).toLowerCase().includes(q)) return false;
      if (projectFilter === 'needs_review' && r.pendingQa === 0 && r.returnedQa === 0) return false;
      if (projectFilter === 'low_accounts' && !(r.totalAccounts > 0 && r.availableAccounts === 0)) return false;
      if (projectFilter === 'deadlines' && r.dueInfo.urgency !== 'overdue' && r.dueInfo.urgency !== 'soon') return false;
      if (projectFilter === 'direct' && r.isLeadsLinked) return false;
      if (projectFilter === 'leads' && !r.isLeadsLinked) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (projectSort === 'deadline') {
        return (a.dueInfo.timestamp ?? Number.MAX_SAFE_INTEGER) - (b.dueInfo.timestamp ?? Number.MAX_SAFE_INTEGER);
      }
      if (projectSort === 'pending') return b.pendingQa - a.pendingQa || String(a.project.name).localeCompare(String(b.project.name));
      if (projectSort === 'available_accounts') return a.availableAccounts - b.availableAccounts || String(a.project.name).localeCompare(String(b.project.name));
      if (projectSort === 'team') return b.teamCount - a.teamCount || String(a.project.name).localeCompare(String(b.project.name));
      return String(a.project.name).localeCompare(String(b.project.name));
    });
  }, [projectRows, filters.project, projectQuery, projectFilter, projectSort]);

  function scrollToSection(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function applyPreset(preset: SavedManagementFilter) {
    if (preset.period) applyPeriod(preset.period);
    setFilters((prev) => ({
      ...prev,
      ...(preset.from !== undefined ? { from: preset.from } : {}),
      ...(preset.to !== undefined ? { to: preset.to } : {}),
      project: preset.project ?? '',
      employee: preset.employee ?? '',
      status: preset.status ?? '',
    }));
    setProjectQuery(preset.projectQuery ?? '');
    if (preset.projectFilter) {
      setProjectFilter(preset.projectFilter as typeof projectFilter);
    }
    if (preset.memberFilter) {
      setMemberFilter(preset.memberFilter);
    }
  }

  function handleSavePreset(e: React.FormEvent) {
    e.preventDefault();
    if (!presetName.trim()) return;
    const next = saveManagementFilter({
      name: presetName,
      period,
      from: filters.from,
      to: filters.to,
      project: filters.project,
      employee: filters.employee,
      status: filters.status,
      projectQuery,
      projectFilter,
      memberFilter,
    });
    setSavedPresets(next);
    setPresetName('');
    setSavingPreset(false);
  }

  const exceptions: Array<{ key: string; label: string; count: number; tone: 'danger' | 'warn' | 'info'; onClick: () => void }> = [];
  if (overdueCount > 0) {
    exceptions.push({
      key: 'overdue',
      label: `${overdueCount} overdue claim${overdueCount === 1 ? '' : 's'}`,
      count: overdueCount,
      tone: 'danger',
      onClick: () => {
        onJumpToQueueTab('claims');
        scrollToSection('pending-reviews-card');
      },
    });
  }
  if (adminTotalPending > 0) {
    exceptions.push({
      key: 'pending',
      label: `${adminTotalPending} pending approval${adminTotalPending === 1 ? '' : 's'}`,
      count: adminTotalPending,
      tone: 'warn',
      onClick: () => scrollToSection('pending-reviews-card'),
    });
  }
  if (unassignedMembersCount > 0) {
    exceptions.push({
      key: 'unassigned',
      label: `${unassignedMembersCount} unassigned member${unassignedMembersCount === 1 ? '' : 's'}`,
      count: unassignedMembersCount,
      tone: 'info',
      onClick: () => {
        setMemberFilter('unassigned');
        scrollToSection('sa-directory-section');
      },
    });
  }
  if (zeroAccountProjectsCount > 0) {
    exceptions.push({
      key: 'zero-accts',
      label: `${zeroAccountProjectsCount} project${zeroAccountProjectsCount === 1 ? '' : 's'} with 0 open accounts`,
      count: zeroAccountProjectsCount,
      tone: 'warn',
      onClick: () => {
        setProjectFilter('low_accounts');
        scrollToSection('sa-projects-section');
      },
    });
  }
  if (pendingOnboardingIds.size > 0) {
    exceptions.push({
      key: 'onboarding',
      label: `${pendingOnboardingIds.size} pending onboarding`,
      count: pendingOnboardingIds.size,
      tone: 'warn',
      onClick: () => {
        setMemberFilter('onboarding');
        scrollToSection('sa-directory-section');
      },
    });
  }
  if (missingPayoutCount > 0) {
    exceptions.push({
      key: 'payout',
      label: `${missingPayoutCount} missing payout info`,
      count: missingPayoutCount,
      tone: 'warn',
      onClick: () => {
        setMemberFilter('missing_payout');
        scrollToSection('sa-directory-section');
      },
    });
  }

  return (
    <div className="sa-console">
      {/* Operational Exceptions Strip */}
      {exceptions.length > 0 && (
        <section className="sa-exceptions" aria-label="Operational exceptions">
          <span className="sa-exceptions__label">
            <AlertCircle size={14} aria-hidden="true" />
            Needs attention:
          </span>
          <div className="sa-exceptions__list">
            {exceptions.map((ex) => (
              <button
                key={ex.key}
                type="button"
                className={`sa-exception-pill is-${ex.tone}`}
                onClick={ex.onClick}
              >
                {ex.label}
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Saved Management Filters */}
      <section className="sa-saved-filters" aria-label="Saved management filters">
        <div className="sa-saved-filters__left">
          <span className="sa-saved-filters__label">
            <Bookmark size={14} aria-hidden="true" />
            Saved views
          </span>
          {savedPresets.length > 0 ? (
            <div className="sa-saved-chips">
              {savedPresets.map((preset) => (
                <div key={preset.id} className="sa-saved-chip">
                  <button type="button" onClick={() => applyPreset(preset)}>
                    {preset.name}
                  </button>
                  <button
                    type="button"
                    className="sa-saved-chip__del"
                    aria-label={`Delete saved view ${preset.name}`}
                    onClick={() => setSavedPresets(deleteManagementFilter(preset.id))}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <span className="muted sa-saved-empty">Save the current date, project, and directory filters for one-click access.</span>
          )}
        </div>
        {savingPreset ? (
          <form className="sa-saved-form" onSubmit={handleSavePreset}>
            <input
              type="text"
              aria-label="Saved view name"
              placeholder="e.g. Audio QA Weekly"
              maxLength={60}
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              autoFocus
            />
            <button type="submit" className="button primary row-action" disabled={!presetName.trim()}>
              Save
            </button>
            <button type="button" className="button row-action" onClick={() => { setSavingPreset(false); setPresetName(''); }}>
              Cancel
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="button row-action"
            onClick={() => setSavingPreset(true)}
          >
            <Bookmark size={13} aria-hidden="true" />
            Save current view
          </button>
        )}
      </section>

      {/* 3-Domain Executive KPI Grid: Workforce | Production | Finance */}
      <section className="sa-kpi-domains" aria-label="Super Admin metrics">
        <div className="sa-kpi-group">
          <div className="sa-kpi-group__head">
            <Users size={15} aria-hidden="true" />
            <span>Workforce</span>
            <HelpTip
              label="Workforce metrics"
              text="Online members: active within the last 2 minutes. Unassigned members: active employees without an active project. Pending onboarding: accounts requiring password change or contract signature."
            />
          </div>
          <div className="sa-kpi-list">
            <button type="button" className="sa-kpi-tile" onClick={() => { setMemberFilter('all'); scrollToSection('sa-directory-section'); }}>
              <span>Active contributors</span>
              <strong className="tabular">{activeEmployees.length}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => { setMemberFilter('online'); scrollToSection('sa-directory-section'); }}>
              <span>Online members</span>
              <strong className="tabular">{onlineCount === null ? '—' : onlineCount}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => { setMemberFilter('unassigned'); scrollToSection('sa-directory-section'); }}>
              <span>Unassigned members</span>
              <strong className={`tabular${unassignedMembersCount > 0 ? ' text-warning' : ''}`}>{unassignedMembersCount}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={onOpenAvailableAccounts}>
              <span>Available accounts</span>
              <strong className="tabular">{totalAvailableAccounts}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => { setMemberFilter('onboarding'); scrollToSection('sa-directory-section'); }}>
              <span>Pending onboarding</span>
              <strong className={`tabular${pendingOnboardingIds.size > 0 ? ' text-warning' : ''}`}>{pendingOnboardingIds.size}</strong>
            </button>
          </div>
        </div>

        <div className="sa-kpi-group">
          <div className="sa-kpi-group__head">
            <CheckCircle2 size={15} aria-hidden="true" />
            <span>Production</span>
          </div>
          <div className="sa-kpi-list">
            <button type="button" className="sa-kpi-tile" onClick={() => onGo('Task log')}>
              <span>Completed tasks</span>
              <strong className="tabular">{completedTasksCount}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => scrollToSection('pending-reviews-card')}>
              <span>Pending reviews</span>
              <strong className={`tabular${adminTotalPending > 0 ? ' text-warning' : ''}`}>{adminTotalPending}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => onGo('Task log')}>
              <span>Returned tasks</span>
              <strong className={`tabular${returnedCount > 0 ? ' text-danger' : ''}`}>{returnedCount}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => { setProjectFilter('deadlines'); scrollToSection('sa-projects-section'); }}>
              <span>Upcoming deadlines</span>
              <strong className="tabular">{upcomingDeadlinesCount}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => { setProjectFilter('all'); scrollToSection('sa-projects-section'); }}>
              <span>Project progress</span>
              <strong className="tabular">{averageProgress === null ? `${activeProjects.length} active` : `${averageProgress}%`}</strong>
            </button>
          </div>
        </div>

        <div className="sa-kpi-group">
          <div className="sa-kpi-group__head">
            <Wallet size={15} aria-hidden="true" />
            <span>Finance</span>
          </div>
          <div className="sa-kpi-list">
            <button type="button" className="sa-kpi-tile" onClick={() => onGo('Payroll')}>
              <span>Estimated payroll</span>
              <strong className="tabular">{money(estimatedPayrollCents)}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => onGo('Payroll')}>
              <span>Approved payroll</span>
              <strong className="tabular">{money(selectedPay.total_cents)}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => onGo('Company profit')}>
              <span>Client revenue</span>
              <strong className="tabular">{money(financeSummary.revenue)}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => onGo('Company profit')}>
              <span>Gross profit</span>
              <strong className="tabular">{money(financeSummary.profit)}</strong>
            </button>
            <button type="button" className="sa-kpi-tile" onClick={() => onGo('Payroll')}>
              <span>Outstanding invoices</span>
              <strong className="tabular">
                {unpaidInvoicesCount > 0 ? unpaidInvoicesCount : selectedPay.people.length > 0 ? `${selectedPay.people.length} ready` : 0}
              </strong>
            </button>
          </div>
        </div>
      </section>

      {/* Unified Project Table + Centralized Approval Queue */}
      <section className="admin-command-split sa-command-split" aria-label="Projects and pending reviews">
        <section
          id="sa-projects-section"
          className="bento-card management-panel"
          aria-label="Project administration"
        >
          <div className="sa-proj-head">
            <h2>
              Project administration <span className="count-pill tabular">{filteredProjects.length}</span>
            </h2>
            <select
              aria-label="Sort administered projects"
              value={projectSort}
              onChange={(e) => setProjectSort(e.target.value as typeof projectSort)}
            >
              <option value="name">Sort: Name</option>
              <option value="deadline">Sort: Deadline</option>
              <option value="pending">Sort: Pending QA</option>
              <option value="available_accounts">Sort: Fewest open accounts</option>
              <option value="team">Sort: Team size</option>
            </select>
          </div>

          <input
            type="search"
            placeholder="Search active projects"
            aria-label="Search active projects"
            value={projectQuery}
            onChange={(e) => setProjectQuery(e.target.value)}
          />

          <div className="overview-project-filters" role="group" aria-label="Filter administered projects">
            {(
              [
                ['all', 'All', projectRows.length],
                ['needs_review', 'Needs review', projectRows.filter((r) => r.pendingQa > 0 || r.returnedQa > 0).length],
                ['low_accounts', '0 open accounts', zeroAccountProjectsCount],
                ['deadlines', 'Deadlines', upcomingDeadlinesCount],
                ['direct', 'Direct', projectRows.filter((r) => !r.isLeadsLinked).length],
                ['leads', 'Leads-Linked', projectRows.filter((r) => r.isLeadsLinked).length],
              ] as const
            ).map(([key, label, value]) => (
              <button
                key={key}
                type="button"
                aria-pressed={projectFilter === key}
                className={`overview-filter-chip${projectFilter === key ? ' is-active' : ''}`}
                onClick={() => setProjectFilter(key)}
              >
                {label}
                <span className="tabular">{value}</span>
              </button>
            ))}
          </div>

          {filteredProjects.length > 0 && (
            <div className="sa-proj-cols" aria-hidden="true">
              <span>Project &amp; staffing</span>
              <span>Progress &amp; QA</span>
              <span>Actions</span>
            </div>
          )}

          {filteredProjects.map((row) => {
            const p = row.project;
            return (
              <article key={String(p.id)} className="management-row">
                <div className="sa-proj-cell-main">
                  <div className="sa-proj-title-row">
                    <a className="management-name" href={path(String(p.id))}>
                      {String(p.name)}
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </a>
                    <span className={`origin-pill ${row.isLeadsLinked ? 'is-leads' : 'is-direct'}`}>
                      {row.isLeadsLinked ? 'Leads-Linked' : 'Direct'}
                    </span>
                  </div>
                  <div className="management-stats">
                    <span>
                      <Users size={13} aria-hidden="true" /> {row.teamCount} team {row.teamCount === 1 ? 'member' : 'members'}
                    </span>
                    <span className={row.totalAccounts > 0 && row.availableAccounts === 0 ? 'text-warning' : undefined}>
                      <KeyRound size={13} aria-hidden="true" />{' '}
                      {row.totalAccounts > 0
                        ? `${row.availableAccounts} of ${row.totalAccounts} accounts open`
                        : 'No work accounts'}
                    </span>
                    {row.dueInfo.exact && (
                      <time
                        className={`dashboard-deadline${
                          row.dueInfo.urgency === 'overdue'
                            ? ' is-overdue'
                            : row.dueInfo.urgency === 'soon'
                              ? ' is-soon'
                              : ''
                        }`}
                        dateTime={String(row.detail?.due ?? p.due ?? '')}
                      >
                        <CalendarDays size={13} aria-hidden="true" />
                        {row.dueInfo.exact}
                        {row.dueInfo.remaining ? ` · ${row.dueInfo.remaining}` : ''}
                      </time>
                    )}
                  </div>
                </div>

                <div className="sa-proj-cell-progress">
                  <div className="project-progress-labels tabular">
                    <span>{row.prog.label}</span>
                    <b className={row.prog.percent === null ? 'is-muted' : undefined}>{row.prog.shortPct}</b>
                  </div>
                  {row.prog.percent !== null && (
                    <div
                      className="project-progress-track"
                      role="progressbar"
                      aria-label={row.prog.ariaLabel}
                      aria-valuemin={0}
                      aria-valuemax={row.prog.barMax}
                      aria-valuenow={row.prog.barValue}
                    >
                      <span className="project-progress-fill" style={{ width: `${row.prog.percent}%` }} />
                    </div>
                  )}
                  <div className="sa-qa-badges">
                    {row.approvedQa > 0 && (
                      <span className="muted tabular" style={{ fontSize: 12 }}>
                        {row.approvedQa} approved
                      </span>
                    )}
                    {row.pendingQa > 0 && <span className="qa-pending">{row.pendingQa} pending QA</span>}
                    {row.returnedQa > 0 && <span className="attention-pill is-danger">{row.returnedQa} returned</span>}
                    {row.pendingQa === 0 && row.returnedQa === 0 && (
                      <span className="muted" style={{ fontSize: 12 }}>All reviewed</span>
                    )}
                  </div>
                </div>

                <div className="management-tools">
                  <button type="button" className="button primary" onClick={() => onOpen('project', p, 'team')}>
                    <Users size={15} />
                    Manage Team
                  </button>
                  {!row.isLeadsLinked && onBulkAssign && (
                    <button type="button" className="button" onClick={() => onBulkAssign(p)}>
                      <UserPlus size={14} />
                      Bulk assign
                    </button>
                  )}
                  <a className="button" href={path(String(p.id), 'accounts')}>
                    Accounts
                  </a>
                  <a className="button" href={path(String(p.id), 'quality')}>
                    Quality
                  </a>
                  <button type="button" className="button" onClick={() => onOpen('project', p, 'settings')}>
                    <Settings size={14} />
                    Settings
                  </button>
                </div>
              </article>
            );
          })}
          {!filteredProjects.length && <p className="muted">No active projects match your filters.</p>}
        </section>

        {queueCard}
      </section>

      {/* Embedded Searchable Employee Directory + Quick Profile Side Panel */}
      <div id="sa-directory-section">
        <AdminDirectoryPanel
          users={users}
          projects={projects}
          assignments={assignments}
          accounts={accounts}
          accountAssignments={accountAssignments}
          rawTasks={rawTasks}
          rawTimes={rawTimes}
          payRows={payRows}
          presenceMap={presenceMap}
          pendingOnboardingIds={pendingOnboardingIds}
          payoutStatusByUser={payoutStatusByUser}
          canPreviewEmployee={canPreviewEmployee}
          isLive={isLive}
          showDeleted={false}
          externalFilter={memberFilter}
          onFilterChange={setMemberFilter}
          onViewTasks={onViewTasks}
          onOpenTimesheet={onOpenTimesheet}
          onEditUser={(u) => onOpen('user', u)}
          onManageProjectTeam={(proj) => onOpen('project', proj, 'team')}
          onPreviewEmployee={onPreviewEmployee}
          superAdminUserId={superAdminUserId}
          onOpenBulkAssignPicker={
            onOpenBulkAssignPicker ??
            (onBulkAssign && activeProjects.some((p) => !p.is_leads_linked)
              ? () => {
                  const firstDirect = activeProjects.find((p) => !p.is_leads_linked);
                  if (firstDirect) onBulkAssign(firstDirect);
                }
              : undefined)
          }
          onReload={onReload}
          onNotice={onNotice}
          compact
          selectedMemberForDrawer={inspectedMember}
          onSelectMemberForDrawer={onInspectMember}
        />
      </div>

      {/* Administrative Activity History */}
      <AdminActivityPanel
        isLive={isLive}
        inPreview={inPreview}
        demoAudit={data.audit}
        projects={projects}
        accounts={accounts}
        users={users}
        onOpenFullAudit={onOpenFullAudit}
      />
    </div>
  );
}
