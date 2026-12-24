'use client';
import { useMemo, useState } from 'react';
import {
  AlertCircle, ArrowRight, ArrowUpRight, Ban, CalendarDays, Check, CheckCheck, ChevronDown,
  Clock3, Download, FileSpreadsheet, FolderKanban, Hand,
  ListChecks, Play, Plus, RotateCcw, Search, ShieldCheck, SlidersHorizontal,
  Square, Trash2, Users, Wallet, ExternalLink, FileText
} from 'lucide-react';
import { day, weekStart, addDays, duration, hours, splitDays, PAY_BASES } from '@/lib/core.mjs';
import { payableWork } from '@/lib/payroll-core.mjs';
import { ClaimBadge } from './task-claims';

import type {Row} from '@/lib/workspace-row';

const money = (n: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }).format(n);
const shortDate = (d: string) =>
  new Date(d + 'T00:00:00+08:00').toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
const initials = (s: string) => s.split(' ').map(x => x[0]).slice(0, 2).join('');

function AvatarCircle({ name, photo, size = 'md' }: { name: string; photo?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const hues = [217, 199, 162, 232, 32, 345];
  let hash = 0;
  for (const ch of name || 'U') hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  if (photo && failedPhoto !== photo) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        className={'avatar avatar-img ' + (size === 'sm' ? 'small' : size === 'lg' ? 'large' : '')}
        src={photo}
        alt={name || 'User avatar'}
        onError={() => setFailedPhoto(photo)}
      />
    );
  }
  return (
    <span
      className={'avatar ' + (size === 'sm' ? 'small' : size === 'lg' ? 'large' : '')}
      style={{ '--avatar-hue': hues[hash % hues.length] } as React.CSSProperties}
    >
      {initials(name || '?')}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const label = status === 'SKIPPED (NO CHANGES)' ? 'Skipped' : status?.slice(0, 1) + status?.slice(1).toLowerCase();
  return (
    <span className={'badge ' + (status?.split(' ')[0].toLowerCase() ?? 'draft')}>
      <span />
      {label}
    </span>
  );
}

export interface OverviewBentoProps {
  data: Row;
  user: Row;
  isAdmin: boolean;
  now: number;
  busy: boolean;
  filters: Row;
  period: string;
  applyPeriod: (value: string) => void;
  setFilters: React.Dispatch<React.SetStateAction<Row>>;
  tasks: Row[];
  rawTasks: Row[];
  times: Row[];
  filteredTime: Row[];
  totalSeconds: number;
  payRows: Row[];
  projects: Row[];
  allowedProjects: Row[];
  timerProjects: Row[];
  accounts: Row[];
  users: Row[];
  active: Row | undefined;
  selectedTaskIds: string[];
  setSelectedTaskIds: React.Dispatch<React.SetStateAction<string[]>>;
  hoursApprovalProgress: string;
  search: string;
  setSearch: (v: string) => void;
  person: (id: string) => string;
  project: (id: string) => Row | undefined;
  account: (id: string) => Row | undefined;
  canApproveTask: (t: Row) => boolean;
  canApproveHours: (t: Row) => boolean;
  canFailTask: (t: Row) => boolean;
  canReturnTask: (t: Row) => boolean;
  canSelectTask: (t: Row) => boolean;
  mutationReason: (t: Row, deleting?: boolean) => string;
  go: (page: string) => void;
  open: (type: string, row?: Row) => void;
  setForm: React.Dispatch<React.SetStateAction<Row>>;
  act: (path: string, body: Row, close?: boolean) => Promise<void>;
  mutate: (path: string, body: Row) => Promise<Row>;
  reload: () => Promise<void>;
  approveTasks: (rows: Row[]) => Promise<void>;
  approveSelectedHours: () => Promise<void>;
  deleteLog: (kind: 'tasks' | 'time', row: Row) => Promise<void>;
  confirmTaskDeletion: (targets: Row[]) => void;
  confirmTaskBulkAction: (kind: 'fail' | 'return', targets: Row[]) => void;
  delegateTask: () => void;
  setTimeUser: (id: string) => void;
  setWeek: (w: string) => void;
  setToast: (msg: string) => void;
  setError: (msg: string) => void;
  exportFile: (kind?: string, format?: string, allTime?: boolean) => Promise<void>;
  downloading: boolean;
  onGoProfilePayment?: () => void;
}

export default function OverviewBento(props: OverviewBentoProps) {
  const {
    data, user, isAdmin, now, busy, filters, period, applyPeriod, setFilters,
    tasks, times, totalSeconds, payRows, projects, allowedProjects, timerProjects,
    accounts, users, active, selectedTaskIds, setSelectedTaskIds, hoursApprovalProgress,
    search, setSearch, person, project, account, canApproveTask, canApproveHours,
    canFailTask, canReturnTask,
    canSelectTask, mutationReason, go, open, setForm, act, mutate, reload,
    approveTasks, approveSelectedHours, confirmTaskDeletion, confirmTaskBulkAction,
    delegateTask, setTimeUser, setWeek, setToast, setError, exportFile, downloading,
    onGoProfilePayment
  } = props;

  const [queueTab, setQueueTab] = useState<string>('');
  const [historyTab, setHistoryTab] = useState<'tasks' | 'timesheet'>('tasks');
  const [claimingId, setClaimingId] = useState<string | null>(null);

  const todayManila = day(now);
  const currentWeek = weekStart(todayManila);
  const currentWeekEnd = addDays(currentWeek, 6);
  const projectScope = filters.project ? projects.filter(p => p.id === filters.project) : allowedProjects;
  const taskProgressView = projectScope.length > 0 && projectScope.every(p => p.pay_basis === 'TASK');
  const approvedPerTask = useMemo(() => tasks.filter(t => t.pay_basis === 'TASK' && t.status === 'APPROVED'), [tasks]);
  const chartWeek = taskProgressView ? weekStart(filters.to || todayManila) : currentWeek;

  // --- Task status distribution (from filtered tasks) ---
  const distribution = useMemo(() => {
    const counts = {
      APPROVED: 0,
      PENDING: 0,
      RETURNED: 0,
      'SKIPPED (NO CHANGES)': 0,
    };
    for (const t of tasks) {
      if (t.status in counts) counts[t.status as keyof typeof counts]++;
    }
    const total = tasks.length;
    return {
      total,
      segments: [
        { key: 'APPROVED', label: 'Approved', count: counts.APPROVED, tone: 'approved' },
        { key: 'PENDING', label: 'Pending', count: counts.PENDING, tone: 'pending' },
        { key: 'RETURNED', label: 'Returned', count: counts.RETURNED, tone: 'returned' },
        { key: 'SKIPPED (NO CHANGES)', label: 'Skipped', count: counts['SKIPPED (NO CHANGES)'], tone: 'skipped' },
      ],
    };
  }, [tasks]);

  // --- Mon-Sun Manila project activity ---
  const dailyBars = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(chartWeek, i);
      return {
        date,
        label: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
        value: 0,
        isToday: date === todayManila,
      };
    });
    const byDate = new Map(days.map(d => [d.date, d]));
    if (taskProgressView) {
      for (const task of approvedPerTask) {
        const slot = byDate.get(task.date);
        if (slot) slot.value++;
      }
    } else {
      for (const time of times) {
        for (const slice of splitDays(time.start_ms, time.end_ms ?? now)) {
          const slot = byDate.get(slice.date);
          if (slot) slot.value += slice.seconds;
        }
      }
    }
    const maxValue = Math.max(taskProgressView ? 1 : 3600, ...days.map(d => d.value));
    const weekTotal = days.reduce((sum, d) => sum + d.value, 0);
    return { days, maxValue, weekTotal };
  }, [times, approvedPerTask, chartWeek, todayManila, now, taskProgressView]);
  const chartUnits = taskProgressView ? 'approved tasks' : 'hrs';
  const chartValue = (value: number) => taskProgressView ? value.toLocaleString() : hours(value);

  // --- Scoped earnings (Employee) / Payable team payroll (Admin) ---
  const employeeApprovedCents = useMemo(
    () => payRows.reduce((sum: number, row: Row) => sum + (row.paid_invoice_id ? row.cents : row.approved_cents), 0),
    [payRows]
  );
  const employeeEstimatedCents = useMemo(
    () => payRows.reduce((sum: number, row: Row) => sum + row.cents, 0),
    [payRows]
  );
  const employeeUnpaidApprovedCents = useMemo(
    () => payRows.reduce((sum: number, row: Row) => sum + (row.paid_invoice_id ? 0 : row.approved_cents), 0),
    [payRows]
  );
  const selectedPay = useMemo(() => payableWork(data, filters), [data, filters]);

  const periodCaption = useMemo(() => {
    if (period === 'lifetime' || (!filters.from && !filters.to)) return 'All time · Asia/Manila';
    if (filters.from && filters.to && filters.from === filters.to) return `${shortDate(filters.from)}, ${filters.from.slice(0, 4)}`;
    if (filters.from && filters.to) return `${shortDate(filters.from)} – ${shortDate(filters.to)}, ${filters.to.slice(0, 4)}`;
    return 'Selected period';
  }, [period, filters.from, filters.to]);

  // --- Role-aware Work Queue datasets ---
  const pool: Row[] = useMemo(() => data.task_pool ?? [], [data.task_pool]);
  const myClaims = useMemo(
    () => pool.filter(p => p.claimed_by === user.id && p.status === 'CLAIMED'),
    [pool, user.id]
  );
  const availableClaims = useMemo(
    () => pool.filter(p => p.status === 'AVAILABLE'),
    [pool]
  );
  const returnedTasks = useMemo(
    () => tasks.filter(t => t.status === 'RETURNED' && !t.paid_invoice_id),
    [tasks]
  );

  // Admin review queues
  const pendingReviewTasks = useMemo(
    () => tasks.filter(t => canApproveTask(t) && t.status === 'PENDING'),
    [tasks, canApproveTask]
  );
  const pendingReviewHours = useMemo(
    () => tasks.filter(t => canApproveHours(t) && t.hours_status === 'PENDING'),
    [tasks, canApproveHours]
  );
  const submittedSheets = useMemo(
    () => (data.sheets ?? []).filter((s: Row) => s.status === 'SUBMITTED'),
    [data.sheets]
  );
  const attentionClaims = useMemo(
    () => pool.filter(p => p.status === 'CLAIMED' && (p.overdue === 1 || p.extension_status === 'PENDING')),
    [pool]
  );

  const adminTotalPending =
    pendingReviewTasks.length + pendingReviewHours.length + submittedSheets.length + attentionClaims.length;

  const activeAdminTab = useMemo(() => {
    if (queueTab && ['tasks', 'hours', 'sheets', 'claims'].includes(queueTab)) return queueTab;
    if (pendingReviewTasks.length) return 'tasks';
    if (pendingReviewHours.length) return 'hours';
    if (submittedSheets.length) return 'sheets';
    if (attentionClaims.length) return 'claims';
    return 'tasks';
  }, [queueTab, pendingReviewTasks.length, pendingReviewHours.length, submittedSheets.length, attentionClaims.length]);

  const activeEmployeeTab = useMemo(() => {
    if (queueTab && ['claimed', 'available', 'returned'].includes(queueTab)) return queueTab;
    if (myClaims.length) return 'claimed';
    if (returnedTasks.length) return 'returned';
    if (availableClaims.length) return 'available';
    return 'claimed';
  }, [queueTab, myClaims.length, returnedTasks.length, availableClaims.length]);

  const employeeQueueTotal = myClaims.length + availableClaims.length + returnedTasks.length;

  // --- Double-width History table selection & bulk state ---
  const historyRows = useMemo(() => tasks.slice(0, 12), [tasks]);
  const selectableHistory = useMemo(() => historyRows.filter(canSelectTask), [historyRows, canSelectTask]);
  const selectedHistory = useMemo(
    () => historyRows.filter(t => selectedTaskIds.includes(t.id)),
    [historyRows, selectedTaskIds]
  );
  const approvalSelected = useMemo(() => selectedHistory.filter(canApproveTask), [selectedHistory, canApproveTask]);
  const hoursSelected = useMemo(() => selectedHistory.filter(canApproveHours), [selectedHistory, canApproveHours]);
  const deleteSelected = useMemo(() => selectedHistory.filter(t => !mutationReason(t)), [selectedHistory, mutationReason]);
  const returnSelected = useMemo(() => selectedHistory.filter(canReturnTask), [selectedHistory, canReturnTask]);
  const failSelected = useMemo(() => selectedHistory.filter(canFailTask), [selectedHistory, canFailTask]);

  // --- Weekly timesheet snapshot for double-width card ---
  const timesheetUser = isAdmin ? (filters.employee || user.id) : user.id;
  const weekSheet = useMemo(
    () => (data.sheets ?? []).find((s: Row) => s.user_id === timesheetUser && s.week_start === currentWeek),
    [data.sheets, timesheetUser, currentWeek]
  );
  const weekTimesForUser = useMemo<Row[]>(() => {
    return times
      .filter(t => t.user_id === timesheetUser)
      .flatMap(t =>
        splitDays(t.start_ms, t.end_ms ?? now)
          .filter(d => d.date >= currentWeek && d.date <= currentWeekEnd)
          .map(d => ({ ...t, ...d }))
      );
  }, [times, timesheetUser, currentWeek, currentWeekEnd, now]);

  const activeMembers = useMemo(() => users.filter(u => u.active && !u.deleted_at), [users]);
  const activeProjects = useMemo(() => projects.filter(p => p.status === 'active' && !p.deleted_at), [projects]);
  const myAccounts = useMemo(
    () =>
      accounts.filter(
        a =>
          a.active &&
          !a.deleted_at &&
          !project(a.project_id)?.deleted_at &&
          (isAdmin || (data.account_assignments ?? []).some((x: Row) => x.account_id === a.id && x.user_id === user.id))
      ),
    [accounts, data.account_assignments, isAdmin, user.id, project]
  );

  const firstName = (user.name || 'there').split(' ')[0];
  const overdueCount = data.claim_counts?.overdue ?? attentionClaims.filter(c => c.overdue === 1).length;
  const activeContributors = useMemo(() => new Set(tasks.map(t => t.user_id)).size, [tasks]);

  async function quickClaim(item: Row) {
    if (busy || claimingId) return;
    setClaimingId(item.id);
    setError('');
    try {
      await mutate('claims/claim', { id: item.id, version: item.version });
      setToast('Task claimed. Find its entry in your work queue or Task log.');
      setQueueTab('claimed');
    } catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};
      setError(e?.message ?? 'Unable to claim task.');
      await reload().catch(() => {});
    } finally {
      setClaimingId(null);
    }
  }

  async function quickCompleteClaim(item: Row) {
    if (busy || claimingId) return;
    if (!window.confirm(`Submit claimed task ${item.video_id} to Task log for review?`)) return;
    setClaimingId(item.id);
    setError('');
    try {
      await mutate('claims/complete', { id: item.id, version: item.version });
      setToast(`Task ${item.video_id} submitted to Task log for review.`);
    } catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};
      setError(e?.message ?? 'Unable to submit claimed task.');
      await reload().catch(() => {});
    } finally {
      setClaimingId(null);
    }
  }

  return (
    <div className={'overview-bento-root ' + (isAdmin ? 'role-admin' : 'role-employee')}>
      {/* Page Header & Actions */}
      <div className="overview-hero">
        <div className="overview-hero__title">
          <div className="eyebrow">
            {new Intl.DateTimeFormat('en-US', {
              timeZone: 'Asia/Manila',
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            }).format(now)}
            {' · '}
            {isAdmin ? 'ADMIN CONSOLE' : 'ANNOTATOR WORKSPACE'}
          </div>
          <h1 className="overview-h1">
            {isAdmin ? 'Operations overview' : `Welcome back, ${firstName}`}
          </h1>
          <p className="overview-subtitle">
            {isAdmin
              ? 'Review pending tasks, working hours, timesheets, and team payroll from one place.'
              : 'Your assigned work, logged hours, and approved earnings at a glance.'}
          </p>
        </div>
        <div className="heading-actions">
          {isAdmin && (
            <button className="button" onClick={delegateTask}>
              <Users size={16} />
              Delegate task
            </button>
          )}
          <button className="button" onClick={() => open('export')}>
            <Download size={16} />
            Export
          </button>
          <button className="button" onClick={() => open('bulk-task')}>
            <FileSpreadsheet size={16} />
            Mass upload
          </button>
          <button className="button primary" onClick={() => open('task')}>
            <Plus size={17} />
            Log a task
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="filter-row overview-filters" data-period={period}>
        <select aria-label="Date period" value={period} onChange={e => applyPeriod(e.target.value)}>
          <option value="today">Today</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
          <option value="lifetime">Lifetime</option>
          <option value="custom">Custom dates</option>
        </select>
        <div className="date-range">
          <CalendarDays size={16} />
          <input
            aria-label="From date"
            type="date"
            value={filters.from}
            onChange={e => {
              applyPeriod('custom');
              setFilters(prev => ({ ...prev, from: e.target.value }));
            }}
          />
          <span>—</span>
          <input
            aria-label="To date"
            type="date"
            value={filters.to}
            onChange={e => {
              applyPeriod('custom');
              setFilters(prev => ({ ...prev, to: e.target.value }));
            }}
          />
        </div>
        <select
          aria-label="Filter by project"
          value={filters.project}
          onChange={e => setFilters(prev => ({ ...prev, project: e.target.value, account: '' }))}
        >
          <option value="">All projects</option>
          {projects.map((p: Row) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {isAdmin && (
          <select
            aria-label="Filter by employee"
            value={filters.employee}
            onChange={e => setFilters(prev => ({ ...prev, employee: e.target.value }))}
          >
            <option value="">All employees</option>
            {users.map((u: Row) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        )}
        <button className="button filter-button" onClick={() => open('filters')}>
          <SlidersHorizontal size={15} />
          Filters
          {(filters.account || filters.status) && <span className="online-dot" />}
        </button>
      </div>

      {/* Summary Strip (directly on page background) */}
      <section className="overview-summary" aria-label="Workspace summary">
        <div className="overview-summary__dist">
          <div className="dist-header">
            <span className="dist-title">
              {isAdmin ? 'Team task distribution' : 'Task distribution'}
            </span>
            <span className="dist-period">{periodCaption}</span>
          </div>
          <div className="dist-bar" role="img" aria-label={`Task breakdown across ${distribution.total} entries`}>
            {distribution.total > 0 ? (
              distribution.segments.map(seg =>
                seg.count > 0 ? (
                  <button
                    key={seg.key}
                    type="button"
                    className={'dist-segment tone-' + seg.tone + (filters.status === seg.key ? ' is-active' : '')}
                    style={{ width: `${(seg.count / distribution.total) * 100}%` }}
                    title={`${seg.label}: ${seg.count} (${Math.round((seg.count / distribution.total) * 100)}%) — click to filter`}
                    onClick={() => setFilters(prev => ({ ...prev, status: prev.status === seg.key ? '' : seg.key }))}
                  />
                ) : null
              )
            ) : (
              <div className="dist-segment tone-empty" style={{ width: '100%' }} />
            )}
          </div>
          <div className="dist-legend">
            {distribution.segments.map(seg => (
              <button
                key={seg.key}
                type="button"
                className={'dist-legend-item' + (filters.status === seg.key ? ' is-selected' : '')}
                onClick={() => setFilters(prev => ({ ...prev, status: prev.status === seg.key ? '' : seg.key }))}
              >
                <i className={'tone-' + seg.tone} />
                <span>{seg.label}</span>
                <b className="tabular">{seg.count}</b>
              </button>
            ))}
          </div>
        </div>

        <div className="overview-summary__totals">
          {isAdmin ? (
            <>
              <div className="summary-kpi">
                <strong className="tabular">{tasks.length}</strong>
                <span>Team tasks</span>
              </div>
              <div className="summary-kpi">
                <strong className={'tabular' + (adminTotalPending > 0 ? ' text-warning' : '')}>
                  {adminTotalPending}
                </strong>
                <span>Pending reviews</span>
              </div>
              <div className="summary-kpi">
                <strong className={'tabular' + (overdueCount > 0 ? ' text-danger' : '')}>
                  {overdueCount > 0 ? overdueCount : activeMembers.length}
                </strong>
                <span>{overdueCount > 0 ? 'Overdue claims' : 'Active team'}</span>
              </div>
            </>
          ) : (
            <>
              <div className="summary-kpi">
                <strong className="tabular">{tasks.length}</strong>
                <span>Tasks logged</span>
              </div>
              <div className="summary-kpi">
                <strong className="tabular">
                  {tasks.filter(t => !t.paid_invoice_id && t.status === 'PENDING').length}
                </strong>
                <span>Awaiting review</span>
              </div>
              <div className="summary-kpi">
                <strong className="tabular">{myClaims.length}</strong>
                <span>Active claims</span>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Non-blocking Profile Incomplete notice for employees */}
      {!isAdmin && data.profile_completion && !data.profile_completion.complete && (
        <div className="dashboard-profile-notice" role="status">
          <div className="dashboard-profile-notice__copy">
            <AlertCircle size={17} aria-hidden="true" />
            <div>
              <strong>Profile Incomplete</strong>
              <span>
                Missing: {(data.profile_completion.missingLabels ?? []).join(', ')}. You still have access to your assigned projects.
              </span>
            </div>
          </div>
          <button
            type="button"
            className="button primary row-action"
            onClick={() => (onGoProfilePayment ? onGoProfilePayment() : go('Profile'))}
          >
            Complete Payment Details
          </button>
        </div>
      )}

      {/* 4-Column Bento Grid */}
      <div className="bento-grid">
        {/* Column 1, Top — Profile (Employee) / Operations Command (Admin) */}
        <article className={'bento-card bento-profile ' + (isAdmin ? 'is-admin' : 'is-employee')}>
          <div className="bento-profile__top">
            <AvatarCircle name={user.name} photo={user.photo} size="lg" />
            <span className={'role-pill ' + (isAdmin ? 'is-admin' : 'is-employee')}>
              {isAdmin ? <ShieldCheck size={13} /> : <Check size={13} />}
              {data.super_admin ? 'Super admin' : isAdmin ? 'Admin Console' : 'Annotator'}
            </span>
          </div>

          {isAdmin ? (
            <div className="bento-profile__metrics">
              <button type="button" className="mini-metric" onClick={() => setQueueTab('tasks')}>
                <b className="tabular">{pendingReviewTasks.length}</b>
                <span>Tasks</span>
              </button>
              <button type="button" className="mini-metric" onClick={() => setQueueTab('hours')}>
                <b className="tabular">{pendingReviewHours.length}</b>
                <span>Hours</span>
              </button>
              <button type="button" className="mini-metric" onClick={() => setQueueTab('sheets')}>
                <b className="tabular">{submittedSheets.length}</b>
                <span>Sheets</span>
              </button>
              <button type="button" className="mini-metric" onClick={() => setQueueTab('claims')}>
                <b className={'tabular' + (attentionClaims.length ? ' text-warning' : '')}>{attentionClaims.length}</b>
                <span>Claims</span>
              </button>
            </div>
          ) : (
            <div className="bento-profile__timer">
              <div className="bento-profile__timer-meta">
                <span className={'online-dot' + (active ? '' : ' is-idle')} />
                <span>
                  {active
                    ? `Tracking · ${project(active.project_id)?.name.split(' – ')[0] ?? 'Project'}`
                    : `${allowedProjects.length} assigned ${allowedProjects.length === 1 ? 'project' : 'projects'}`}
                </span>
              </div>
              {active ? (
                <div className="bento-profile__timer-row">
                  <strong className="tabular">{duration((now - active.start_ms) / 1000)}</strong>
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy}
                    onClick={() => act('timer', { action: 'stop' }, false)}
                  >
                    <Square size={12} />
                    Stop
                  </button>
                </div>
              ) : (
                <div className="bento-profile__timer-row">
                  <button
                    type="button"
                    className="button"
                    disabled={busy || !timerProjects.length}
                    title={timerProjects.length ? 'Start a focus timer' : 'Time tracking is disabled in project settings'}
                    onClick={() => open('timer')}
                  >
                    <Play size={13} />
                    Start timer
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="bento-profile__identity">
            <h2>{user.name}</h2>
            <p>{isAdmin ? `${data.super_admin ? 'Super administrator' : 'Workspace administrator'} · ${activeMembers.length} active members` : user.email}</p>
          </div>
        </article>

        {/* Column 2, Top — Project activity */}
        <article className="bento-card bento-hours">
          <div className="bento-card__head">
            <div>
              <span className="bento-eyebrow">{taskProgressView ? 'APPROVED TASKS' : isAdmin ? 'TEAM WORKING HOURS' : 'LOGGED HOURS'}</span>
              <div className="bento-kpi-value tabular">
                {taskProgressView ? approvedPerTask.length.toLocaleString() : hours(totalSeconds)}
                <span>{taskProgressView ? 'tasks' : 'hrs'}</span>
              </div>
            </div>
            <button
              type="button"
              className="icon-button bento-corner-link"
              title={taskProgressView ? 'Open Task log' : 'Open Timesheets'}
              aria-label={taskProgressView ? 'Open Task log' : 'Open Timesheets'}
              onClick={() => go(taskProgressView ? 'Task log' : 'Timesheets')}
            >
              <ArrowUpRight size={17} />
            </button>
          </div>

          <div className="hours-chart" aria-label={'Monday to Sunday · '+chartUnits+' · Asia/Manila'}>
            <div className="hours-guides" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="hours-bars">
              {dailyBars.days.map(d => {
                const pct = d.value > 0 ? Math.max(8, Math.round((d.value / dailyBars.maxValue) * 100)) : 4;
                return (
                  <div key={d.date} className={'hours-col' + (d.isToday ? ' is-today' : '')}>
                    <div className="hours-col__track" title={`${d.label} (${shortDate(d.date)}): ${chartValue(d.value)} ${chartUnits}`}>
                      <span
                        className={'hours-col__bar' + (d.value === 0 ? ' is-zero' : '')}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <span className="hours-col__day">{d.label[0]}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bento-card__foot">
            <span className="tabular">
              {chartWeek === currentWeek ? 'This week' : 'Week of '+shortDate(chartWeek)} · <b>{chartValue(dailyBars.weekTotal)} {chartUnits}</b>
            </span>
            <span>
              {isAdmin
                ? `${activeContributors} active ${activeContributors === 1 ? 'contributor' : 'contributors'}`
                : 'Mon–Sun · Manila'}
            </span>
          </div>
        </article>

        {/* Column 3, Top — Earnings (Employee) / Payable Team Payroll (Admin) */}
        <article className="bento-card bento-earnings">
          <div className="bento-card__head">
            <span className="bento-eyebrow">{isAdmin ? 'PAYABLE TEAM PAYROLL' : 'APPROVED EARNINGS'}</span>
            <button
              type="button"
              className="icon-button bento-corner-link"
              title="Open Payroll"
              aria-label="Open Payroll"
              onClick={() => go('Payroll')}
            >
              <ArrowUpRight size={17} />
            </button>
          </div>

          <div className="bento-earnings__center">
            <div className="bento-earnings__amount tabular">
              {isAdmin ? money(selectedPay.total_cents / 100) : money(employeeApprovedCents / 100)}
            </div>
            <div className="bento-earnings__period">{periodCaption}</div>
            <p className="bento-earnings__caption">
              {isAdmin
                ? `${selectedPay.task_count} approved tasks · ${selectedPay.people.length} ${selectedPay.people.length === 1 ? 'employee' : 'employees'} ready`
                : employeeUnpaidApprovedCents > 0
                  ? `${money(employeeUnpaidApprovedCents / 100)} unpaid approved · ${money(employeeEstimatedCents / 100)} est.`
                  : employeeEstimatedCents > employeeApprovedCents
                    ? `${money(employeeEstimatedCents / 100)} estimated (incl. pending)`
                    : 'Approved work in selected period'}
            </p>
          </div>

          <div className="bento-earnings__links">
            <button type="button" className="text-button" onClick={() => go('Payroll')}>
              <Wallet size={14} />
              {isAdmin ? 'Review & pay' : 'View payroll & invoices'}
              <ArrowRight size={14} />
            </button>
            {isAdmin && (
              <button type="button" className="text-button" onClick={() => go('Company profit')}>
                Company profit
                <ArrowUpRight size={14} />
              </button>
            )}
          </div>
        </article>

        {/* Column 4, Both Rows — Work Queue (Employee) / Pending Reviews (Admin) */}
        <article className="bento-card bento-queue">
          <div className="bento-queue__head">
            <div>
              <h2>{isAdmin ? 'Pending reviews' : 'Work queue'}</h2>
              <p className="bento-queue__sub">
                {isAdmin
                  ? 'Approve tasks, hours, timesheets, or claim requests.'
                  : 'Claimed assignments, open pool tasks, and returned fixes.'}
              </p>
            </div>
            <span className="queue-count tabular">
              {isAdmin ? adminTotalPending : employeeQueueTotal}
            </span>
          </div>

          {isAdmin ? (
            <div className="queue-tabs" role="tablist" aria-label="Pending review categories">
              {[
                ['tasks', 'Tasks', pendingReviewTasks.length],
                ['hours', 'Hours', pendingReviewHours.length],
                ['sheets', 'Sheets', submittedSheets.length],
                ['claims', 'Claims', attentionClaims.length],
              ].map(([key, label, count]) => (
                <button
                  key={String(key)}
                  type="button"
                  role="tab"
                  aria-selected={activeAdminTab === key}
                  className={activeAdminTab === key ? 'selected' : ''}
                  onClick={() => setQueueTab(String(key))}
                >
                  {label}
                  <b className="tabular">{count}</b>
                </button>
              ))}
            </div>
          ) : (
            <div className="queue-tabs" role="tablist" aria-label="Work queue categories">
              {[
                ['claimed', 'Claimed', myClaims.length],
                ['available', 'Available', availableClaims.length],
                ['returned', 'Returned', returnedTasks.length],
              ].map(([key, label, count]) => (
                <button
                  key={String(key)}
                  type="button"
                  role="tab"
                  aria-selected={activeEmployeeTab === key}
                  className={activeEmployeeTab === key ? 'selected' : ''}
                  onClick={() => setQueueTab(String(key))}
                >
                  {label}
                  <b className="tabular">{count}</b>
                </button>
              ))}
            </div>
          )}

          <div className="queue-list">
            {isAdmin ? (
              <>
                {activeAdminTab === 'tasks' &&
                  (pendingReviewTasks.length ? (
                    pendingReviewTasks.slice(0, 12).map(t => (
                      <div key={t.id} className="queue-item">
                        <div className="queue-item__main">
                          <button type="button" className="queue-item__title" onClick={() => open('task', t)}>
                            {t.video_id}
                          </button>
                          <span className="queue-item__meta">
                            {project(t.project_id)?.name.split(' – ')[0]} · {person(t.user_id)} · {shortDate(t.date)}
                          </span>
                        </div>
                        <div className="queue-item__foot">
                          <StatusBadge status={t.status} />
                          <div className="queue-item__actions">
                            <button type="button" className="button row-action" disabled={busy} onClick={() => open('task', t)}>
                              Review
                            </button>
                            <button
                              type="button"
                              className="button row-action task-delete-action"
                              disabled={busy || !canFailTask(t)}
                              title={mutationReason(t, false)}
                              onClick={() => confirmTaskBulkAction('fail', [t])}
                            >
                              Fail
                            </button>
                            <button
                              type="button"
                              className="button primary row-action"
                              disabled={busy}
                              onClick={() => approveTasks([t])}
                            >
                              <Check size={13} />
                              Approve
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="queue-empty">
                      <CheckCheck size={20} />
                      <p>All tasks in this period are reviewed.</p>
                    </div>
                  ))}

                {activeAdminTab === 'hours' &&
                  (pendingReviewHours.length ? (
                    pendingReviewHours.slice(0, 12).map(t => (
                      <div key={t.id} className="queue-item">
                        <div className="queue-item__main">
                          <button type="button" className="queue-item__title" onClick={() => open('task', t)}>
                            {t.video_id}
                          </button>
                          <span className="queue-item__meta">
                            {person(t.user_id)} · <strong className="tabular">{duration(t.spent_seconds)}</strong> logged · {shortDate(t.date)}
                          </span>
                        </div>
                        <div className="queue-item__foot">
                          <StatusBadge status={t.hours_status ?? 'PENDING'} />
                          <div className="queue-item__actions">
                            <button
                              type="button"
                              className="button primary row-action"
                              disabled={busy}
                              onClick={() =>
                                act('task-hours', { task_id: t.id, signature: t.hours_signature, action: 'approve' }, false)
                              }
                            >
                              <Check size={13} />
                              Approve hrs
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="queue-empty">
                      <Clock3 size={20} />
                      <p>No pending working hours to approve.</p>
                    </div>
                  ))}

                {activeAdminTab === 'sheets' &&
                  (submittedSheets.length ? (
                    submittedSheets.map((s: Row) => (
                      <div key={s.id} className="queue-item">
                        <div className="queue-item__main">
                          <span className="queue-item__title">{person(s.user_id)}</span>
                          <span className="queue-item__meta">Week of {shortDate(s.week_start)}</span>
                        </div>
                        <div className="queue-item__foot">
                          <StatusBadge status={s.status} />
                          <button
                            type="button"
                            className="button primary row-action"
                            onClick={() => {
                              setTimeUser(s.user_id);
                              setWeek(s.week_start);
                              go('Timesheets');
                            }}
                          >
                            Review
                            <ArrowRight size={13} />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="queue-empty">
                      <CalendarDays size={20} />
                      <p>No submitted timesheets awaiting review.</p>
                    </div>
                  ))}

                {activeAdminTab === 'claims' &&
                  (attentionClaims.length ? (
                    attentionClaims.map(c => (
                      <div key={c.id} className="queue-item">
                        <div className="queue-item__main">
                          <span className="queue-item__title">{c.video_id}</span>
                          <span className="queue-item__meta">
                            {person(c.claimed_by)} · {project(c.project_id)?.name.split(' – ')[0]}
                          </span>
                          {c.deadline_at != null && (
                            <ClaimBadge deadline={c.deadline_at} status={c.status} overdue={c.overdue} now={now} />
                          )}
                        </div>
                        <div className="queue-item__foot">
                          <StatusBadge status={c.overdue ? 'RETURNED' : 'PENDING'} />
                          <button type="button" className="button row-action" onClick={() => go('Projects')}>
                            Manage pool
                            <ArrowRight size={13} />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="queue-empty">
                      <ShieldCheck size={20} />
                      <p>No overdue claims or extension requests.</p>
                    </div>
                  ))}
              </>
            ) : (
              <>
                {activeEmployeeTab === 'claimed' &&
                  (myClaims.length ? (
                    myClaims.map(c => (
                      <div key={c.id} className="queue-item">
                        <div className="queue-item__main">
                          <span className="queue-item__title">{c.video_id}</span>
                          <span className="queue-item__meta">
                            {project(c.project_id)?.name.split(' – ')[0]} · {account(c.account_id)?.name}
                          </span>
                          {c.deadline_at != null && (
                            <ClaimBadge deadline={c.deadline_at} status={c.status} overdue={c.overdue} now={now} />
                          )}
                        </div>
                        <div className="queue-item__foot">
                          <StatusBadge status={c.overdue ? 'RETURNED' : 'RUNNING'} />
                          <div className="queue-item__actions">
                            <button
                              type="button"
                              className="button primary row-action"
                              disabled={busy || claimingId === c.id || !!c.overdue || (c.deadline_at != null && c.deadline_at <= now)}
                              onClick={() => void quickCompleteClaim(c)}
                            >
                              <Check size={13} />
                              Submit
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="queue-empty">
                      <ListChecks size={20} />
                      <p>No active claimed tasks right now.</p>
                      <button type="button" className="button row-action" onClick={() => open('task')}>
                        <Plus size={14} />
                        Log a task
                      </button>
                    </div>
                  ))}

                {activeEmployeeTab === 'available' &&
                  (availableClaims.length ? (
                    availableClaims.slice(0, 10).map(c => {
                      const limitReached =
                        myClaims.filter(m => m.project_id === c.project_id).length >=
                        (project(c.project_id)?.claim_max_active ?? 1);
                      return (
                        <div key={c.id} className="queue-item">
                          <div className="queue-item__main">
                            <span className="queue-item__title">{c.video_id}</span>
                            <span className="queue-item__meta">
                              {project(c.project_id)?.name.split(' – ')[0]} · {account(c.account_id)?.name}
                              {c.duration_seconds > 0 ? ` · ${duration(c.duration_seconds)}` : ''}
                            </span>
                          </div>
                          <div className="queue-item__foot">
                            <StatusBadge status="ACTIVE" />
                            <button
                              type="button"
                              className="button primary row-action"
                              disabled={busy || claimingId === c.id || limitReached}
                              onClick={() => void quickClaim(c)}
                            >
                              <Hand size={13} />
                              {claimingId === c.id ? 'Claiming…' : limitReached ? 'Limit reached' : 'Claim'}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="queue-empty">
                      <Hand size={20} />
                      <p>No open tasks in the claim pool.</p>
                    </div>
                  ))}

                {activeEmployeeTab === 'returned' &&
                  (returnedTasks.length ? (
                    returnedTasks.map(t => (
                      <div key={t.id} className="queue-item">
                        <div className="queue-item__main">
                          <button type="button" className="queue-item__title" onClick={() => open('task', t)}>
                            {t.video_id}
                          </button>
                          <span className="queue-item__meta">
                            {project(t.project_id)?.name.split(' – ')[0]} · {shortDate(t.date)}
                          </span>
                          {t.notes && <small className="queue-item__note">{t.notes}</small>}
                        </div>
                        <div className="queue-item__foot">
                          <StatusBadge status="RETURNED" />
                          <button
                            type="button"
                            className="button primary row-action"
                            disabled={busy || !!mutationReason(t, false)}
                            onClick={() => open('task', t)}
                          >
                            Fix task
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="queue-empty">
                      <CheckCheck size={20} />
                      <p>No returned tasks needing corrections.</p>
                    </div>
                  ))}
              </>
            )}
          </div>

          <div className="bento-queue__footer">
            {isAdmin ? (
              <button type="button" className="text-button" onClick={() => go('Task log')}>
                Open full Task log
                <ArrowRight size={14} />
              </button>
            ) : (
              <button type="button" className="text-button" onClick={() => go('Task log')}>
                Manage task claims &amp; log
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        </article>

        {/* Column 1, Bottom — Expandable Details */}
        <article className="bento-card bento-details">
          <div className="bento-details__head">
            <h2>{isAdmin ? 'Workspace details' : 'Assigned work & accounts'}</h2>
          </div>

          <div className="accordion-list">
            {isAdmin ? (
              <>
                <details className="accordion-row" open>
                  <summary>
                    <span>
                      <FolderKanban size={15} />
                      Active projects
                    </span>
                    <b className="tabular">{activeProjects.length}</b>
                    <ChevronDown size={15} className="accordion-chevron" />
                  </summary>
                  <div className="accordion-body">
                    {activeProjects.length ? (
                      activeProjects.slice(0, 5).map(p => (
                        <button
                          key={p.id}
                          type="button"
                          className="detail-link-row"
                          onClick={() => open('project', p)}
                        >
                          <div>
                            <b>{p.name.split(' – ')[0]}</b>
                            <small>
                              {money(p.rate_cents / 100)} · {PAY_BASES[(p.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES]}
                            </small>
                          </div>
                          <ArrowUpRight size={14} />
                        </button>
                      ))
                    ) : (
                      <p className="detail-empty">No active projects yet.</p>
                    )}
                    <button type="button" className="text-button detail-more" onClick={() => go('Projects')}>
                      Manage all projects
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </details>

                <details className="accordion-row">
                  <summary>
                    <span>
                      <Hand size={15} />
                      Task pool &amp; claims
                    </span>
                    <b className="tabular">{pool.filter(p => p.status !== 'COMPLETED' && p.status !== 'CANCELLED').length}</b>
                    <ChevronDown size={15} className="accordion-chevron" />
                  </summary>
                  <div className="accordion-body">
                    <div className="detail-kv">
                      <span>Available in pool</span>
                      <b className="tabular">{availableClaims.length}</b>
                    </div>
                    <div className="detail-kv">
                      <span>Overdue claims</span>
                      <b className="tabular">{overdueCount}</b>
                    </div>
                    <div className="detail-kv">
                      <span>Lifetime auto-releases</span>
                      <b className="tabular">{data.claim_counts?.expired ?? 0}</b>
                    </div>
                    <div className="detail-actions">
                      <button type="button" className="button row-action" onClick={delegateTask}>
                        <Plus size={13} />
                        Delegate
                      </button>
                      <button type="button" className="button row-action" onClick={() => go('Projects')}>
                        Manage pool
                      </button>
                    </div>
                  </div>
                </details>

                <details className="accordion-row">
                  <summary>
                    <span>
                      <FileSpreadsheet size={15} />
                      Reports &amp; exports
                    </span>
                    <b>XLSX · PDF</b>
                    <ChevronDown size={15} className="accordion-chevron" />
                  </summary>
                  <div className="accordion-body">
                    <p className="detail-note">
                      Download branded Excel (.xlsx) workbooks or print-ready PDF reports for all workspace data.
                    </p>
                    <div className="detail-actions">
                      <button type="button" className="button row-action" disabled={downloading} onClick={() => void exportFile('all', 'xlsx', true)}>
                        <FileSpreadsheet size={13} />
                        Full Excel
                      </button>
                      <button type="button" className="button row-action" disabled={downloading} onClick={() => void exportFile('all', 'pdf', true)}>
                        <FileText size={13} />
                        Full PDF
                      </button>
                      <button type="button" className="text-button" onClick={() => open('export')}>
                        Export builder…
                      </button>
                    </div>
                  </div>
                </details>
              </>
            ) : (
              <>
                <details className="accordion-row" open>
                  <summary>
                    <span>
                      <FolderKanban size={15} />
                      Assigned projects
                    </span>
                    <b className="tabular">{allowedProjects.length}</b>
                    <ChevronDown size={15} className="accordion-chevron" />
                  </summary>
                  <div className="accordion-body">
                    {allowedProjects.length ? (
                      allowedProjects.map(p => (
                        <div key={p.id} className="assigned-mini">
                          <div className="assigned-mini__head">
                            <b>{p.name}</b>
                            <small>{PAY_BASES[(p.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES]}</small>
                          </div>
                          <div className="assigned-mini__actions">
                            <button
                              type="button"
                              className="button row-action"
                              onClick={() => {
                                open('task');
                                setForm(prev => ({ ...prev, project_id: p.id, account_id: '' }));
                              }}
                            >
                              <Plus size={13} />
                              Log task
                            </button>
                            {p.work_enabled === 1 && p.work_url && (
                              <a
                                className="button primary row-action"
                                href={p.work_url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Start working
                                <ExternalLink size={12} />
                              </a>
                            )}
                            {p.assistant_enabled === 1 && p.assistant_url && (
                              <a
                                className="button row-action"
                                href={p.assistant_url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                AI assistant
                                <ExternalLink size={12} />
                              </a>
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="detail-empty">No active projects assigned yet.</p>
                    )}
                  </div>
                </details>

                <details className="accordion-row">
                  <summary>
                    <span>
                      <Users size={15} />
                      Work accounts
                    </span>
                    <b className="tabular">{myAccounts.length}</b>
                    <ChevronDown size={15} className="accordion-chevron" />
                  </summary>
                  <div className="accordion-body">
                    {myAccounts.length ? (
                      myAccounts.map(a => (
                        <div key={a.id} className="detail-kv">
                          <span>{a.name}</span>
                          <b>{project(a.project_id)?.name.split(' – ')[0]}</b>
                        </div>
                      ))
                    ) : (
                      <p className="detail-empty">No work accounts assigned yet.</p>
                    )}
                  </div>
                </details>

                <details className="accordion-row">
                  <summary>
                    <span>
                      <FileText size={15} />
                      Profile &amp; agreements
                    </span>
                    <ChevronDown size={15} className="accordion-chevron" />
                  </summary>
                  <div className="accordion-body">
                    <div className="detail-kv">
                      <span>Timezone</span>
                      <b>Asia/Manila (UTC+08)</b>
                    </div>
                    <div className="detail-actions">
                      <button type="button" className="text-button" onClick={() => go('Profile')}>
                        View contracts &amp; profile
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>
                </details>
              </>
            )}
          </div>
        </article>

        {/* Columns 2-3, Bottom — Double-Width Task History & Weekly Timesheet Card */}
        <article className="bento-card bento-history">
          <div className="bento-history__head">
            <div className="bento-history__title-group">
              <h2>
                {historyTab === 'tasks'
                  ? isAdmin
                    ? 'Recent team task log'
                    : 'Recent task history'
                  : 'Weekly timesheet'}
                {historyTab === 'tasks' && <span className="count-pill tabular">{tasks.length}</span>}
              </h2>
              <div className="segmented" role="tablist" aria-label="History view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={historyTab === 'tasks'}
                  className={historyTab === 'tasks' ? 'selected' : ''}
                  onClick={() => setHistoryTab('tasks')}
                >
                  Tasks
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={historyTab === 'timesheet'}
                  className={historyTab === 'timesheet' ? 'selected' : ''}
                  onClick={() => setHistoryTab('timesheet')}
                >
                  Timesheet
                </button>
              </div>
            </div>

            <div className="bento-history__controls">
              {historyTab === 'tasks' && (
                <label className="search-box">
                  <Search size={14} />
                  <input
                    placeholder="Search task ID, person…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => go(historyTab === 'tasks' ? 'Task log' : 'Timesheets')}
              >
                {historyTab === 'tasks' ? 'Full task log' : 'Open timesheets'}
                <ArrowRight size={14} />
              </button>
            </div>
          </div>

          {historyTab === 'tasks' ? (
            <>
              {selectedHistory.length > 0 && (
                <div className="bulk-approval overview-bulk" role="group" aria-label="Bulk task actions">
                  <span className="tabular">{selectedHistory.length} selected</span>
                  <div className="task-bulk-buttons">
                    {isAdmin && (
                      <button
                        type="button"
                        className="button primary row-action"
                        disabled={busy || !hoursSelected.length}
                        onClick={approveSelectedHours}
                      >
                        <Clock3 size={14} />
                        {hoursApprovalProgress || `Approve hours (${hoursSelected.length})`}
                      </button>
                    )}
                    {(isAdmin || projects.some(p => p.pay_basis === 'TASK' && p.employee_approval_enabled === 1)) && (
                      <button
                        type="button"
                        className="button primary row-action"
                        disabled={busy || !approvalSelected.length}
                        onClick={() => approveTasks(approvalSelected)}
                      >
                        <CheckCheck size={14} />
                        Approve tasks ({approvalSelected.length})
                      </button>
                    )}
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          className="button row-action"
                          disabled={busy || !returnSelected.length}
                          onClick={() => confirmTaskBulkAction('return', returnSelected)}
                        >
                          <RotateCcw size={14} />
                          Return ({returnSelected.length})
                        </button>
                        <button
                          type="button"
                          className="button danger-button row-action"
                          disabled={busy || !failSelected.length}
                          onClick={() => confirmTaskBulkAction('fail', failSelected)}
                        >
                          <Ban size={14} />
                          Fail ({failSelected.length})
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="button danger-button row-action"
                      disabled={busy || !deleteSelected.length}
                      onClick={() => confirmTaskDeletion(deleteSelected)}
                    >
                      <Trash2 size={14} />
                      Delete ({deleteSelected.length})
                    </button>
                    <button type="button" className="text-button" disabled={busy} onClick={() => setSelectedTaskIds([])}>
                      Clear
                    </button>
                  </div>
                </div>
              )}

              <div className="table-scroll">
                <table className="overview-history-table">
                  <thead>
                    <tr>
                      <th className="task-select">
                        <input
                          type="checkbox"
                          aria-label="Select all eligible tasks shown"
                          disabled={busy || !selectableHistory.length}
                          checked={
                            selectableHistory.length > 0 &&
                            selectableHistory.every(t => selectedTaskIds.includes(t.id))
                          }
                          onChange={e =>
                            setSelectedTaskIds(e.target.checked ? selectableHistory.map(t => t.id) : [])
                          }
                        />
                      </th>
                      <th>Task / project</th>
                      {isAdmin && <th>Annotator</th>}
                      <th>Time</th>
                      <th>Status</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRows.map(t => {
                      const isSel = selectedTaskIds.includes(t.id);
                      const editBlocked = !!mutationReason(t, false);
                      return (
                        <tr key={t.id} className={isSel ? 'is-selected' : undefined}>
                          <td className="task-select">
                            <input
                              type="checkbox"
                              aria-label={'Select task ' + t.video_id}
                              disabled={busy || (!canSelectTask(t) && !isSel)}
                              checked={isSel}
                              onChange={e =>
                                setSelectedTaskIds(ids =>
                                  e.target.checked ? [...new Set([...ids, t.id])] : ids.filter(id => id !== t.id)
                                )
                              }
                            />
                          </td>
                          <td>
                            {t.paid_invoice_id ? (
                              <span className="id-link">{t.video_id}</span>
                            ) : (
                              <button
                                type="button"
                                className="id-link"
                                disabled={busy || editBlocked}
                                title={mutationReason(t, false)}
                                onClick={() => open('task', t)}
                              >
                                {t.video_id}
                              </button>
                            )}
                            <small className="cell-sub">
                              {project(t.project_id)?.name.split(' – ')[0]} · {shortDate(t.date)}
                            </small>
                          </td>
                          {isAdmin && (
                            <td className="overview-annotator-cell">{person(t.user_id)}</td>
                          )}
                          <td className="tabular">
                            <strong>{t.pay_basis === 'TASK' ? 'Per task' : duration(t.spent_seconds)}</strong>
                            {t.pay_basis === 'VIDEO_HOUR' && (
                              <small className="cell-sub">Vid {duration(t.duration_seconds)}</small>
                            )}
                          </td>
                          <td>
                            <StatusBadge status={t.paid_invoice_id ? 'PAID' : t.status} />
                          </td>
                          <td>
                            <div className="overview-row-actions">
                              {canApproveTask(t) && (
                                <button
                                  type="button"
                                  className="button row-action"
                                  disabled={busy}
                                  onClick={() => approveTasks([t])}
                                >
                                  <Check size={13} />
                                  Approve
                                </button>
                              )}
                              {!t.paid_invoice_id ? (
                                <button
                                  type="button"
                                  className="button row-action"
                                  disabled={busy || editBlocked}
                                  title={mutationReason(t, false)}
                                  onClick={() => open('task', t)}
                                >
                                  Edit
                                </button>
                              ) : (
                                <span className="paid-lock">
                                  <ShieldCheck size={13} />
                                  Locked
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {!historyRows.length && (
                <div className="empty compact">
                  <ListChecks size={22} />
                  <p>No tasks logged in this period.</p>
                  <button type="button" className="button" onClick={() => open('task')}>
                    <Plus size={14} />
                    Log a task
                  </button>
                </div>
              )}

              {tasks.length > historyRows.length && (
                <div className="table-footer">
                  <span>
                    Showing {historyRows.length} of {tasks.length} entries in this period
                  </span>
                  <button type="button" className="text-button" onClick={() => go('Task log')}>
                    View all {tasks.length} tasks
                    <ArrowRight size={13} />
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="overview-sheet-meta">
                <span>
                  <b>{person(timesheetUser)}</b> · {shortDate(currentWeek)} – {shortDate(currentWeekEnd)} (Asia/Manila)
                </span>
                <div className="overview-sheet-status">
                  <strong className="tabular">
                    {hours(weekTimesForUser.reduce((s, t) => s + t.seconds, 0))} hrs
                  </strong>
                  <StatusBadge status={weekSheet?.status ?? 'DRAFT'} />
                </div>
              </div>
              <div className="table-scroll">
                <table className="overview-sheet-table">
                  <thead>
                    <tr>
                      <th>Project</th>
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => (
                        <th key={d} className={addDays(currentWeek, i) === todayManila ? 'is-today-col' : undefined}>
                          {d}
                        </th>
                      ))}
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projects
                      .filter(p => isAdmin || allowedProjects.some(ap => ap.id === p.id))
                      .map(p => {
                        const projTotal = weekTimesForUser
                          .filter(t => t.project_id === p.id)
                          .reduce((a, t) => a + t.seconds, 0);
                        return (
                          <tr key={p.id}>
                            <td>
                              <b>{p.name.split(' – ')[0]}</b>
                            </td>
                            {Array.from({ length: 7 }, (_, i) => {
                              const date = addDays(currentWeek, i);
                              const sec = weekTimesForUser
                                .filter(t => t.project_id === p.id && t.date === date)
                                .reduce((a, t) => a + t.seconds, 0);
                              return (
                                <td key={date} className={'tabular' + (date === todayManila ? ' is-today-col' : '')}>
                                  {sec ? hours(sec) : '—'}
                                </td>
                              );
                            })}
                            <td className="tabular">
                              <b>{hours(projTotal)}h</b>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <div className="table-footer">
                <span>Monday–Sunday · Asia/Manila</span>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setTimeUser(timesheetUser);
                    setWeek(currentWeek);
                    go('Timesheets');
                  }}
                >
                  Open full timesheet
                  <ArrowRight size={13} />
                </button>
              </div>
            </>
          )}
        </article>
      </div>
    </div>
  );
}
