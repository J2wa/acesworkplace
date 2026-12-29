'use client';
import { path } from './zone/shared';
import { useMemo, useState } from 'react';
import {
  AlertCircle, ArrowRight, ArrowUpRight, Ban, CalendarDays, Check, CheckCheck,
  Clock3, Download, FileSpreadsheet, FolderKanban, Hand,
  ListChecks, Play, Plus, RotateCcw, Search, Settings, ShieldCheck, SlidersHorizontal,
  Square, Trash2, Users, Wallet, ExternalLink, FileText, X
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
  zoneProjects: Row[];
  canManageWorkspace: boolean;
  management: boolean;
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
  open: (type: string, row?: Row, initialTab?: 'settings' | 'team') => void;
  setForm: React.Dispatch<React.SetStateAction<Row>>;
  act: (path: string, body: Row, close?: boolean) => Promise<void>;
  mutate: (path: string, body: Row) => Promise<Row>;
  reload: () => Promise<void>;
  renderProjectActions: (projectId: string) => React.ReactNode;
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
    tasks, rawTasks, times, totalSeconds, payRows, projects, allowedProjects, timerProjects,
    accounts, users, active, selectedTaskIds, setSelectedTaskIds, hoursApprovalProgress,
    search, setSearch, person, project, account, canApproveTask, canApproveHours,
    canFailTask, canReturnTask,
    canSelectTask, mutationReason, go, open, setForm, act, mutate, reload,
    approveTasks, approveSelectedHours, confirmTaskDeletion, confirmTaskBulkAction,
    delegateTask, setTimeUser, setWeek, setToast, setError, exportFile, downloading,
    onGoProfilePayment
  } = props;

  const { management, zoneProjects, canManageWorkspace } = props;
  const [projectQuery, setProjectQuery] = useState('');
  const [queueTab, setQueueTab] = useState<string>('');
  const [historyTab, setHistoryTab] = useState<'tasks' | 'timesheet'>('tasks');
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [employeeProjectFilter, setEmployeeProjectFilter] = useState<'all' | 'tracking' | 'task' | 'hourly'>('all');
  const [adminProjectFilter, setAdminProjectFilter] = useState<'all' | 'needs_review' | 'direct' | 'leads'>('all');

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

  const userPhotoMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const u of users) map.set(String(u.id), (u.photo as string | null | undefined) ?? null);
    return map;
  }, [users]);
  const userPhoto = (id: string) => userPhotoMap.get(String(id)) ?? null;

  type ProjectStats = {
    totalTasks: number;
    approvedTasks: number;
    pendingTasks: number;
    returnedTasks: number;
    loggedSeconds: number;
    overdueClaims: number;
    pendingReviews: number;
    assignedMembers: Row[];
    projectAccounts: Row[];
  };

  const projectStatsMap = useMemo(() => {
    const map = new Map<string, ProjectStats>();
    const ensure = (pid: string): ProjectStats => {
      let stats = map.get(pid);
      if (!stats) {
        stats = {
          totalTasks: 0,
          approvedTasks: 0,
          pendingTasks: 0,
          returnedTasks: 0,
          loggedSeconds: 0,
          overdueClaims: 0,
          pendingReviews: 0,
          assignedMembers: [],
          projectAccounts: [],
        };
        map.set(pid, stats);
      }
      return stats;
    };

    const userById = new Map<string, Row>();
    for (const u of users) {
      if (!u.deleted_at) userById.set(String(u.id), u);
    }
    for (const a of (data.assignments ?? []) as Row[]) {
      const member = userById.get(String(a.user_id));
      if (!member) continue;
      const stats = ensure(String(a.project_id));
      if (!stats.assignedMembers.some(m => m.id === member.id)) {
        stats.assignedMembers.push(member);
      }
    }
    for (const acc of myAccounts) {
      ensure(String(acc.project_id)).projectAccounts.push(acc);
    }
    for (const c of pool) {
      if (c.status === 'CLAIMED' && c.overdue === 1) {
        ensure(String(c.project_id)).overdueClaims += 1;
      }
    }

    for (const t of rawTasks) {
      if (t.deleted_at || t.status === 'FAILED') continue;
      if (!isAdmin && t.user_id !== user.id) continue;
      if (isAdmin && filters.employee && t.user_id !== filters.employee) continue;
      if (filters.from && t.date < filters.from) continue;
      if (filters.to && t.date > filters.to) continue;
      const stats = ensure(String(t.project_id));
      stats.totalTasks += 1;
      if (t.status === 'APPROVED') stats.approvedTasks += 1;
      else if (t.status === 'PENDING') stats.pendingTasks += 1;
      else if (t.status === 'RETURNED') stats.returnedTasks += 1;
      if (isAdmin) {
        if (canApproveTask(t) && t.status === 'PENDING') stats.pendingReviews += 1;
        if (canApproveHours(t) && t.hours_status === 'PENDING') stats.pendingReviews += 1;
      }
    }

    const allTimes = ((data.times ?? []) as Row[]).filter(tm => {
      if (!isAdmin && tm.user_id !== user.id) return false;
      if (isAdmin && filters.employee && tm.user_id !== filters.employee) return false;
      return true;
    });
    for (const tm of allTimes) {
      const stats = ensure(String(tm.project_id));
      for (const slice of splitDays(tm.start_ms, tm.end_ms ?? now)) {
        if (filters.from && slice.date < filters.from) continue;
        if (filters.to && slice.date > filters.to) continue;
        stats.loggedSeconds += slice.seconds;
      }
    }

    return map;
  }, [rawTasks, data.times, data.assignments, myAccounts, pool, users, isAdmin, user.id, filters.employee, filters.from, filters.to, now, canApproveTask, canApproveHours]);

  const missingPayoutCount = useMemo(() => {
    if (!isAdmin) return 0;
    const statusMap = (data.payout_status_by_user ?? {}) as Record<string, { complete?: boolean }>;
    const readyPeople = (selectedPay.people ?? []) as Row[];
    if (readyPeople.length > 0) {
      const uniqueIds = new Set(readyPeople.map(p => String(p.user_id ?? p.id)));
      let missing = 0;
      for (const uid of uniqueIds) {
        if (statusMap[uid] && statusMap[uid].complete === false) missing += 1;
      }
      return missing;
    }
    return activeMembers.filter(u => u.role === 'EMPLOYEE' && statusMap[String(u.id)]?.complete === false).length;
  }, [isAdmin, data.payout_status_by_user, selectedPay.people, activeMembers]);

  const employeeProjects = useMemo(() => {
    if (employeeProjectFilter === 'tracking') return allowedProjects.filter(p => active?.project_id === p.id);
    if (employeeProjectFilter === 'task') return allowedProjects.filter(p => p.pay_basis === 'TASK');
    if (employeeProjectFilter === 'hourly') return allowedProjects.filter(p => (p.pay_basis ?? 'WORKING_HOUR') !== 'TASK');
    return allowedProjects;
  }, [allowedProjects, employeeProjectFilter, active]);

  const adminProjects = useMemo(() => {
    if (adminProjectFilter === 'needs_review') {
      return activeProjects.filter(p => {
        const s = projectStatsMap.get(String(p.id));
        return (s?.pendingReviews ?? 0) > 0 || (s?.overdueClaims ?? 0) > 0;
      });
    }
    if (adminProjectFilter === 'direct') return activeProjects.filter(p => !p.is_leads_linked);
    if (adminProjectFilter === 'leads') return activeProjects.filter(p => !!p.is_leads_linked);
    return activeProjects;
  }, [activeProjects, adminProjectFilter, projectStatsMap]);

  const adminNeedsReviewCount = useMemo(
    () => activeProjects.filter(p => {
      const s = projectStatsMap.get(String(p.id));
      return (s?.pendingReviews ?? 0) > 0 || (s?.overdueClaims ?? 0) > 0;
    }).length,
    [activeProjects, projectStatsMap]
  );
  const adminDirectCount = useMemo(() => activeProjects.filter(p => !p.is_leads_linked).length, [activeProjects]);
  const adminLeadsCount = useMemo(() => activeProjects.filter(p => !!p.is_leads_linked).length, [activeProjects]);

  const employeeTrackingCount = useMemo(
    () => allowedProjects.filter(p => active?.project_id === p.id).length,
    [allowedProjects, active]
  );
  const employeeTaskCount = useMemo(
    () => allowedProjects.filter(p => p.pay_basis === 'TASK').length,
    [allowedProjects]
  );
  const employeeHourlyCount = useMemo(
    () => allowedProjects.filter(p => (p.pay_basis ?? 'WORKING_HOUR') !== 'TASK').length,
    [allowedProjects]
  );

  const emptyProjectStats: ProjectStats = {
    totalTasks: 0,
    approvedTasks: 0,
    pendingTasks: 0,
    returnedTasks: 0,
    loggedSeconds: 0,
    overdueClaims: 0,
    pendingReviews: 0,
    assignedMembers: [],
    projectAccounts: [],
  };

  const scopedProjectName = filters.project ? (project(filters.project)?.name ?? 'Selected project') : '';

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

  const summaryStrip = (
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
  );

  const hoursCard = (
    <article className="bento-card bento-hours">
      <div className="bento-card__head">
        <div>
          <span className="bento-eyebrow">{taskProgressView ? 'APPROVED TASKS' : isAdmin ? 'TEAM WORKING HOURS' : 'WEEKLY ACTIVITY'}</span>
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
                <span className="hours-col__day">{d.label}</span>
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
  );

  const earningsCard = (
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
  );

  const queueCard = (
    <article className="bento-card bento-queue" id={isAdmin ? 'pending-reviews-card' : 'work-queue-card'}>
      <div className="bento-queue__head">
        <div>
          <h2>{isAdmin ? 'Pending Reviews' : 'Work Queue'}</h2>
          <p className="bento-queue__sub">
            {isAdmin
              ? 'Approve tasks, hours, timesheets, or claim requests.'
              : 'Claimed assignments, open pool tasks, and returned fixes.'}
          </p>
        </div>
        <span className={'queue-count tabular' + (isAdmin && adminTotalPending > 0 ? ' is-warning' : '')}>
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
                    <div className="queue-item__head">
                      <AvatarCircle size="sm" name={person(t.user_id)} photo={userPhoto(t.user_id)} />
                      <div className="queue-item__main">
                        <button type="button" className="queue-item__title" onClick={() => open('task', t)}>
                          {t.video_id}
                        </button>
                        <span className="queue-item__meta">
                          {project(t.project_id)?.name.split(' – ')[0]} · {person(t.user_id)} · {shortDate(t.date)}
                        </span>
                      </div>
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
                    <div className="queue-item__head">
                      <AvatarCircle size="sm" name={person(t.user_id)} photo={userPhoto(t.user_id)} />
                      <div className="queue-item__main">
                        <button type="button" className="queue-item__title" onClick={() => open('task', t)}>
                          {t.video_id}
                        </button>
                        <span className="queue-item__meta">
                          {person(t.user_id)} · <strong className="tabular">{duration(t.spent_seconds)}</strong> logged · {shortDate(t.date)}
                        </span>
                      </div>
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
                    <div className="queue-item__head">
                      <AvatarCircle size="sm" name={person(s.user_id)} photo={userPhoto(s.user_id)} />
                      <div className="queue-item__main">
                        <span className="queue-item__title">{person(s.user_id)}</span>
                        <span className="queue-item__meta">Week of {shortDate(s.week_start)}</span>
                      </div>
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
                    <div className="queue-item__head">
                      <AvatarCircle size="sm" name={person(c.claimed_by)} photo={userPhoto(c.claimed_by)} />
                      <div className="queue-item__main">
                        <span className="queue-item__title">{c.video_id}</span>
                        <span className="queue-item__meta">
                          {person(c.claimed_by)} · {project(c.project_id)?.name.split(' – ')[0]}
                        </span>
                        {c.deadline_at != null && (
                          <ClaimBadge deadline={c.deadline_at} status={c.status} overdue={c.overdue} now={now} />
                        )}
                      </div>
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
  );

  const adminInsightsCard = (
    <article className="bento-card admin-insights-card">
      <div className="bento-card__head">
        <div>
          <span className="bento-eyebrow">PAYROLL, POOL &amp; EXPORTS</span>
          <h2>Operations shortcuts</h2>
        </div>
        <button type="button" className="text-button" onClick={() => go('Payroll')}>
          <Wallet size={14} />
          Review &amp; pay
          <ArrowRight size={13} />
        </button>
      </div>

      <div className="admin-insights-grid">
        <div className="admin-insights-box">
          <span className="admin-insights-box__label">Task pool &amp; claims</span>
          <div className="detail-kv">
            <span>Available in pool</span>
            <b className="tabular">{availableClaims.length}</b>
          </div>
          <div className="detail-kv">
            <span>Overdue claims</span>
            <b className={'tabular' + (overdueCount > 0 ? ' text-danger' : '')}>{overdueCount}</b>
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

        <div className="admin-insights-box">
          <span className="admin-insights-box__label">Reports &amp; finance</span>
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
          </div>
          <div className="admin-insights-links">
            <button type="button" className="text-button" onClick={() => open('export')}>
              Export builder…
            </button>
            <button type="button" className="text-button" onClick={() => go('Company profit')}>
              Company profit
              <ArrowUpRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );

  const details = new Map(zoneProjects.map(p => [p.id, p]));
  const assignedAccountIds = new Set((data.account_assignments ?? []).map((a: Row) => a.account_id));
  const nextProject = allowedProjects
    .filter(p => details.get(p.id)?.due >= todayManila)
    .sort((a, b) => details.get(a.id)?.due.localeCompare(details.get(b.id)?.due))[0];
  const directory = activeProjects.filter(p =>
    (!filters.project || p.id === filters.project) &&
    p.name.toLowerCase().includes(projectQuery.trim().toLowerCase()));
  function deadline(id: string) {
    const due = details.get(id)?.due;
    return due ? <time className="dashboard-deadline" dateTime={due}>
      <CalendarDays size={14} aria-hidden="true" /> Due {shortDate(due)}
    </time> : null;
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
            {management ? 'Super Admin' : isAdmin ? 'Operations overview' : `Welcome back, ${firstName}`}
          </h1>
          <p className="overview-subtitle">
            {management ? 'Manage project teams, work accounts, quality reviews and approvals.' : isAdmin
              ? 'Review pending tasks, working hours, timesheets, and team payroll from one place.'
              : 'Your assigned work, logged hours, and approved earnings at a glance.'}
          </p>
        </div>
        <div className="heading-actions">
          {canManageWorkspace && (
            <button type="button" className="button" onClick={() => go(management ? 'Overview' : 'Super Admin')}>
              <ShieldCheck size={16} />{management ? 'Overview' : 'Super Admin'}
            </button>
          )}
          {management ? (
            <button type="button" className="button primary"
              onClick={() => document.getElementById('pending-reviews-card')?.scrollIntoView({block: 'start'})}>
              <ListChecks size={16} />Pending reviews ({adminTotalPending})
            </button>
          ) : <>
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
          </>}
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

      {!isAdmin && (
        <section className="work-summary" aria-label="Work summary">
          <button type="button" onClick={() => go('Payroll')}>
            <span><Wallet size={16} />Approved earnings</span>
            <strong>{money(employeeApprovedCents / 100)}</strong>
          </button>
          <button type="button" onClick={() => document.getElementById('work-queue-card')?.scrollIntoView({block: 'start'})}>
            <span><ListChecks size={16} />Work queue</span>
            <strong>{employeeQueueTotal}</strong>
          </button>
          {nextProject ? (
            <a href={path(nextProject.id)}>
              <span><CalendarDays size={16} />Next deadline · {shortDate(details.get(nextProject.id)?.due)}</span>
              <strong>{nextProject.name}</strong>
            </a>
          ) : (
            <button type="button" onClick={() => go('Projects')}>
              <span><FolderKanban size={16} />Active projects</span>
              <strong>{allowedProjects.length}</strong>
            </button>
          )}
        </section>
      )}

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

      {!isAdmin ? (
        <>
          {/* Employee Spotlight: My Assigned Projects (above the fold) */}
          <section className="overview-projects-section is-employee" aria-label="My Assigned Projects">
            <div className="overview-projects-head">
              <div className="overview-projects-head__title">
                <h2>
                  My Assigned Projects
                  <span className="count-pill tabular">{allowedProjects.length} Active</span>
                </h2>
                {filters.project && (
                  <button
                    type="button"
                    className="overview-scope-chip"
                    onClick={() => setFilters(prev => ({ ...prev, project: '', account: '' }))}
                    title="Clear project filter"
                  >
                    Scoped: {scopedProjectName.split(' – ')[0]}
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="overview-project-filters" role="tablist" aria-label="Filter assigned projects">
                {([
                  ['all', `All Assigned`, allowedProjects.length],
                  ['tracking', 'Tracking Live', employeeTrackingCount],
                  ['task', 'Task-Based', employeeTaskCount],
                  ['hourly', 'Hourly', employeeHourlyCount],
                ] as const).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={employeeProjectFilter === key}
                    className={'overview-filter-chip' + (employeeProjectFilter === key ? ' is-active' : '')}
                    onClick={() => setEmployeeProjectFilter(key)}
                  >
                    {label}
                    <span className="tabular">{count}</span>
                  </button>
                ))}
              </div>
            </div>

            {employeeProjects.length > 0 ? (
              <div className="overview-projects-grid is-employee">
                {employeeProjects.map(p => {
                  const stats = projectStatsMap.get(String(p.id)) ?? emptyProjectStats;
                  const basis = (p.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES;
                  const isTaskBasis = basis === 'TASK';
                  const isTracking = active?.project_id === p.id;
                  const isScoped = filters.project === p.id;
                  const rateLabel = isTaskBasis
                    ? `${money(p.rate_cents / 100)} / task`
                    : `${money(p.rate_cents / 100)} / hr`;
                  const progressPct = isTaskBasis
                    ? stats.totalTasks > 0
                      ? Math.min(100, Math.round((stats.approvedTasks / stats.totalTasks) * 100))
                      : 0
                    : p.hourly_target > 0
                      ? Math.min(100, Math.round((stats.loggedSeconds / 3600 / p.hourly_target) * 100))
                      : stats.totalTasks > 0
                        ? Math.min(100, Math.round((stats.approvedTasks / stats.totalTasks) * 100))
                        : 0;
                  const canTimer = !isTaskBasis && timerProjects.some(tp => tp.id === p.id);

                  return (
                    <article
                      key={p.id}
                      className={'overview-project-card' + (isScoped ? ' is-scoped' : '') + (isTracking ? ' is-tracking' : '')}
                    >
                      <a
                        className="overview-project-card__select"
                        href={path(p.id)}
                        aria-label={`Open project ${p.name}`}
                      >
                        <div className="overview-project-card__top">
                          <h3 className="overview-project-card__title">{p.name}</h3>
                          {isTracking && active ? (
                            <span className="tracking-pill tabular">
                              <span className="tracking-pill__dot" />
                              Tracking · {duration((now - active.start_ms) / 1000)}
                            </span>
                          ) : (
                            <span className="badge active">
                              <span />
                              Active
                            </span>
                          )}
                        </div>

                        <div className="overview-project-card__meta">
                          <span className="overview-project-card__rate tabular">{rateLabel}</span>
                          {deadline(p.id)}
                          <span className="basis-chip">{PAY_BASES[basis]}</span>
                        </div>

                        <div className="project-progress-block">
                          <div className="project-progress-track" aria-hidden="true">
                            <span
                              className={'project-progress-fill' + (isTracking ? ' is-tracking' : '')}
                              style={{ width: `${Math.max(stats.totalTasks > 0 || stats.loggedSeconds > 0 ? 6 : 0, progressPct)}%` }}
                            />
                          </div>
                          <div className="project-progress-caption tabular">
                            {isTaskBasis ? (
                              <>
                                <b>{stats.approvedTasks}</b> approved · <span>{stats.pendingTasks} pending</span>
                              </>
                            ) : (
                              <>
                                <b>{hours(stats.loggedSeconds)} hrs</b> logged · <span>{stats.approvedTasks} approved</span> · <span>{stats.pendingTasks} pending</span>
                              </>
                            )}
                          </div>
                        </div>

                        {stats.projectAccounts.length > 0 && (
                          <div className="project-account-chips">
                            {stats.projectAccounts.slice(0, 2).map(acc => (
                              <span key={acc.id} className="project-account-chip">{acc.name}</span>
                            ))}
                            {stats.projectAccounts.length > 2 && (
                              <span className="project-account-chip is-more">+{stats.projectAccounts.length - 2}</span>
                            )}
                          </div>
                        )}
                      </a>

                      <div className="overview-project-card__actions">
                        {props.renderProjectActions(p.id)}
                        {canTimer && (
                          isTracking ? (
                            <button
                              type="button"
                              className="button row-action timer-stop-chip"
                              disabled={busy}
                              onClick={e => {
                                e.stopPropagation();
                                void act('timer', { action: 'stop' }, false);
                              }}
                            >
                              <Square size={11} />
                              Stop timer
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="button row-action"
                              disabled={busy || !!active}
                              title={active ? 'Stop your active timer first' : 'Start focus timer for this project'}
                              onClick={e => {
                                e.stopPropagation();
                                open('timer');
                                setForm(prev => ({ ...prev, project_id: p.id }));
                              }}
                            >
                              <Play size={12} />
                              Start timer
                            </button>
                          )
                        )}
                        {p.assistant_enabled === 1 && p.assistant_url && (
                          <a
                            className="button row-action"
                            href={p.assistant_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={e => e.stopPropagation()}
                          >
                            AI assistant
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="bento-card overview-projects-empty">
                <FolderKanban size={24} />
                <h3>
                  {allowedProjects.length === 0
                    ? 'No assigned projects yet'
                    : 'No projects match this filter'}
                </h3>
                <p>
                  {allowedProjects.length === 0
                    ? 'Once an administrator assigns you to a project, it will appear here for one-click access.'
                    : 'Switch back to All Assigned to view all of your active projects.'}
                </p>
                {employeeProjectFilter !== 'all' && (
                  <button type="button" className="button row-action" onClick={() => setEmployeeProjectFilter('all')}>
                    Show all assigned
                  </button>
                )}
              </div>
            )}
          </section>

          {summaryStrip}

          {/* 3-Column Employee Supporting Metrics Row */}
          <section className="overview-metrics-row is-employee" aria-label="Employee metrics and work queue">
            {hoursCard}
            {earningsCard}
            {queueCard}
          </section>
        </>
      ) : (
        <>
          {/* Admin 4-Card Command KPI Strip */}
          {!management && <section className="admin-kpi-strip" aria-label="Admin command metrics">
            <button
              type="button"
              className={'admin-kpi-card' + (adminTotalPending > 0 ? ' is-attention' : '')}
              onClick={() => {
                setQueueTab(pendingReviewTasks.length ? 'tasks' : pendingReviewHours.length ? 'hours' : submittedSheets.length ? 'sheets' : 'claims');
                document.getElementById('pending-reviews-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              }}
            >
              <div className="admin-kpi-card__top">
                <span>Pending Reviews</span>
                <Clock3 size={16} aria-hidden="true" />
              </div>
              <strong className={'tabular' + (adminTotalPending > 0 ? ' text-warning' : '')}>
                {adminTotalPending}
              </strong>
              <small className="tabular">
                {pendingReviewTasks.length} tasks · {pendingReviewHours.length} hours · {submittedSheets.length} sheets · {attentionClaims.length} claims
              </small>
            </button>

            <button type="button" className="admin-kpi-card" onClick={() => go('Projects')}>
              <div className="admin-kpi-card__top">
                <span>Active Projects</span>
                <FolderKanban size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">{activeProjects.length}</strong>
              <small className="tabular">
                {activeMembers.length} active members · {activeContributors} active in period
              </small>
            </button>

            <button type="button" className="admin-kpi-card" onClick={() => go('Payroll')}>
              <div className="admin-kpi-card__top">
                <span>Payable Payroll</span>
                <Wallet size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">{money(selectedPay.total_cents / 100)}</strong>
              <div className="admin-kpi-card__foot">
                <small className="tabular">{selectedPay.people.length} ready</small>
                {missingPayoutCount > 0 && (
                  <span className="payout-warning-chip tabular">
                    <AlertCircle size={12} aria-hidden="true" />
                    {missingPayoutCount} missing payout info
                  </span>
                )}
              </div>
            </button>

            <button
              type="button"
              className="admin-kpi-card"
              onClick={() => go(taskProgressView ? 'Task log' : 'Timesheets')}
            >
              <div className="admin-kpi-card__top">
                <span>{taskProgressView ? 'Team Output' : 'Team Hours'}</span>
                <ListChecks size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">
                {taskProgressView ? approvedPerTask.length.toLocaleString() : hours(totalSeconds)}
                <span className="admin-kpi-unit">{taskProgressView ? 'tasks' : 'hrs'}</span>
              </strong>
              <small className="tabular">
                This week: {chartValue(dailyBars.weekTotal)} {chartUnits}
              </small>
            </button>
          </section>}

          {/* Admin Asymmetric Command Split: Active Projects (65%) + Pending Reviews (35%) */}
          <section className="admin-command-split" aria-label="Projects and pending reviews">
            {management ? (
              <section className="bento-card management-panel" aria-label="Project administration">
                <h2>Project administration <span className="count-pill">{directory.length}</span></h2>
                <input type="search" placeholder="Search active projects" aria-label="Search active projects"
                  value={projectQuery} onChange={e => setProjectQuery(e.target.value)} />
                {directory.map(p => {
                  const stats = projectStatsMap.get(String(p.id)) ?? emptyProjectStats;
                  const assigned = stats.projectAccounts.filter(a => assignedAccountIds.has(a.id)).length;
                  const pending = details.get(p.id)?.pending;
                  return (
                    <article key={p.id} className="management-row">
                      <a className="management-name" href={path(p.id)}>{p.name} <ArrowUpRight size={16} /></a>
                      <div className="management-stats">
                        <span>{stats.assignedMembers.length} team {stats.assignedMembers.length === 1 ? 'member' : 'members'}</span>
                        <span>{stats.projectAccounts.length
                          ? `Accounts assigned · ${assigned} of ${stats.projectAccounts.length}`
                          : 'No work accounts'}</span>
                        {deadline(p.id)}
                        {pending > 0 && <span className="qa-pending">{pending} pending QA</span>}
                      </div>
                      <div className="management-tools">
                        <button type="button" className="button primary" onClick={() => open('project', p, 'team')}>
                          <Users size={15} />Manage Team
                        </button>
                        <a className="button" href={path(p.id, 'accounts')}>Accounts</a>
                        <a className="button" href={path(p.id, 'quality')}>Quality</a>
                        <button type="button" className="button" onClick={() => open('project', p, 'settings')}>Settings</button>
                      </div>
                    </article>
                  );
                })}
                {!directory.length && <p>No active projects match your filters.</p>}
              </section>
            ) : (
            <article className="bento-card admin-projects-panel">
              <div className="overview-projects-head">
                <div className="overview-projects-head__title">
                  <h2>
                    Active Projects
                    <span className="count-pill tabular">{activeProjects.length}</span>
                  </h2>
                  {filters.project && (
                    <button
                      type="button"
                      className="overview-scope-chip"
                      onClick={() => setFilters(prev => ({ ...prev, project: '', account: '' }))}
                      title="Clear project filter"
                    >
                      Scoped: {scopedProjectName.split(' – ')[0]}
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <button type="button" className="text-button" onClick={() => go('Projects')}>
                  Manage all
                  <ArrowRight size={14} />
                </button>
              </div>

              <div className="overview-project-filters" role="tablist" aria-label="Filter active projects">
                {([
                  ['all', 'All', activeProjects.length],
                  ['needs_review', 'Needs Review', adminNeedsReviewCount],
                  ['direct', 'Direct', adminDirectCount],
                  ['leads', 'Leads-Linked', adminLeadsCount],
                ] as const).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={adminProjectFilter === key}
                    className={'overview-filter-chip' + (adminProjectFilter === key ? ' is-active' : '')}
                    onClick={() => setAdminProjectFilter(key)}
                  >
                    {label}
                    <span className="tabular">{count}</span>
                  </button>
                ))}
              </div>

              {adminProjects.length > 0 ? (
                <div className="overview-projects-grid is-admin">
                  {adminProjects.map(p => {
                    const stats = projectStatsMap.get(String(p.id)) ?? emptyProjectStats;
                    const basis = (p.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES;
                    const isLeadsLinked = !!p.is_leads_linked;
                    const isScoped = filters.project === p.id;
                    const rateLabel = basis === 'TASK'
                      ? `${money(p.rate_cents / 100)} / task`
                      : `${money(p.rate_cents / 100)} / hr`;

                    return (
                      <article
                        key={p.id}
                        className={'overview-project-card is-admin' + (isScoped ? ' is-scoped' : '')}
                      >
                        <a
                          className="overview-project-card__select"
                          href={path(p.id)}
                          aria-label={`Open project ${p.name}`}
                        >
                          <div className="overview-project-card__top">
                            <h3 className="overview-project-card__title">{p.name}</h3>
                            <span className={'origin-pill ' + (isLeadsLinked ? 'is-leads' : 'is-direct')}>
                              {isLeadsLinked ? 'Leads-Linked' : 'Direct'}
                            </span>
                          </div>

                          <div className="overview-project-card__meta">
                            <span className="overview-project-card__rate tabular">{rateLabel}</span>
                          {deadline(p.id)}
                            <span className="basis-chip">{PAY_BASES[basis]}</span>
                          </div>

                          <div className="admin-project-card__status-row">
                            <div className="project-avatar-stack">
                              <div className="avatar-stack">
                                {stats.assignedMembers.slice(0, 4).map(m => (
                                  <AvatarCircle
                                    key={m.id}
                                    size="sm"
                                    name={String(m.name)}
                                    photo={(m.photo as string | null | undefined) ?? null}
                                  />
                                ))}
                              </div>
                              <span className="tabular">
                                {stats.assignedMembers.length > 4
                                  ? `+${stats.assignedMembers.length - 4} · ${stats.assignedMembers.length} members`
                                  : `${stats.assignedMembers.length} ${stats.assignedMembers.length === 1 ? 'member' : 'members'}`}
                              </span>
                            </div>

                            {stats.overdueClaims > 0 ? (
                              <span className="attention-pill is-danger tabular">
                                {stats.overdueClaims} overdue {stats.overdueClaims === 1 ? 'claim' : 'claims'}
                              </span>
                            ) : stats.pendingReviews > 0 ? (
                              <span className="attention-pill is-warning tabular">
                                {stats.pendingReviews} pending review
                              </span>
                            ) : (
                              <span className="attention-pill is-ok">All reviewed</span>
                            )}
                          </div>
                        </a>

                        <div className="overview-project-card__actions is-admin">
                          <button
                            type="button"
                            className="button primary row-action"
                            onClick={e => {
                              e.stopPropagation();
                              open('project', p, 'team');
                            }}
                          >
                            <Users size={13} />
                            Manage Team
                          </button>
                          <a className="button row-action" href={path(p.id, 'accounts')}>Accounts</a>
                          <button
                            type="button"
                            className="button row-action"
                            onClick={e => {
                              e.stopPropagation();
                              open('project', p, 'settings');
                            }}
                          >
                            <Settings size={13} />
                            Settings
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="overview-projects-empty">
                  <FolderKanban size={24} />
                  <h3>No projects match this filter</h3>
                  <p>Select another filter chip or create a new project.</p>
                  {adminProjectFilter !== 'all' ? (
                    <button type="button" className="button row-action" onClick={() => setAdminProjectFilter('all')}>
                      Show all active projects
                    </button>
                  ) : (
                    <button type="button" className="button primary row-action" onClick={() => open('project')}>
                      <Plus size={14} />
                      New project
                    </button>
                  )}
                </div>
              )}
            </article>
            )}

            {queueCard}
          </section>

          {summaryStrip}

          {/* Lower Admin Insights Row */}
          <section className="admin-insights-row" aria-label="Activity and operations shortcuts">
            {hoursCard}
            {adminInsightsCard}
          </section>
        </>
      )}

      {/* Full-Width Task History & Weekly Timesheet Card */}
      <section className="overview-history-wrap" aria-label="Recent activity log">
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
      </section>
    </div>
  );
}
