'use client';
import dynamic from 'next/dynamic';
import { path } from './zone/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowRight, ArrowUpRight, Ban, Briefcase, CalendarDays, Check, CheckCheck,
  ChevronDown, ChevronUp, Clock3, Download, Eye, FileSpreadsheet, FileText, FolderKanban, Hand,
  Headphones, Image as ImageIcon, Layers, LayoutGrid, List, ListChecks, Megaphone, Play, Plus,
  RotateCcw, Search, Settings, ShieldCheck, SlidersHorizontal, Square, Star, Trash2, UserPlus, Users,
  Video, Wallet, X
} from 'lucide-react';
import { day, weekStart, addDays, duration, hours, splitDays, PAY_BASES } from '@/lib/core.mjs';
import { payableWork } from '@/lib/payroll-core.mjs';
import {
  DASHBOARD_WIDGET_IDS,
  NAV_PREFS_EVENT,
  getDashboardWidgets,
  getFavoriteProjects,
  getHideFinancialAmounts,
  getProjectViewMode,
  getRecentProjects,
  getSelectedAccount,
  resetDashboardWidgets,
  setDashboardWidgets,
  setProjectViewMode,
  toggleFavoriteProject,
  type DashboardWidgetId,
  type DashboardWidgetsPrefs,
  type ProjectViewMode,
} from '@/lib/nav-preferences';
import {
  computeProjectProgress,
  formatDeadlinePht,
  getProjectCategoryKind,
  normalizeProjectStatus,
  projectStatusTone,
} from '@/lib/project-display';
import { formatCurrencyMasked } from '@/lib/status-labels';
import { ClaimBadge } from './claim-badge';
import WorkspaceSkeleton from './workspace-skeleton';

import type {Row} from '@/lib/workspace-row';

const SuperAdminConsole = dynamic(() => import('./super-admin-console'), {
  ssr: false,
  loading: () => <WorkspaceSkeleton variant="cards" rows={3} />,
});

const WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  'current-work': 'Current work & deadlines',
  'assigned-projects': 'My assigned projects',
  'work-queue': 'Work queue',
  'weekly-summary': 'Weekly activity & earnings',
  'recent-activity': 'Recent activity & announcements',
};

function renderProjectCategoryIcon(category?: string | null, name?: string | null) {
  const kind = getProjectCategoryKind(category, name);
  if (kind === 'audio') return <Headphones size={16} aria-hidden="true" />;
  if (kind === 'video') return <Video size={16} aria-hidden="true" />;
  if (kind === 'image') return <ImageIcon size={16} aria-hidden="true" />;
  if (kind === 'text') return <FileText size={16} aria-hidden="true" />;
  if (kind === 'specialist') return <Briefcase size={16} aria-hidden="true" />;
  return <Layers size={16} aria-hidden="true" />;
}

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
  zonePosts?: Row[];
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
  isLive?: boolean;
  inPreview?: boolean;
  onOpenPreviewModal?: () => void;
  onPreviewEmployee?: (userId: string) => void;
  onBulkAssign?: (project: Row) => void;
  onOpenBulkAssignPicker?: () => void;
  onOpenAvailableAccounts?: () => void;
  onOpenFullAudit?: () => void;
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
    onGoProfilePayment, isLive = true, inPreview = false, onOpenPreviewModal,
    onPreviewEmployee, onBulkAssign, onOpenBulkAssignPicker, onOpenAvailableAccounts, onOpenFullAudit
  } = props;

  const { management, zoneProjects, canManageWorkspace } = props;
  const zonePosts: Row[] = useMemo(() => props.zonePosts ?? [], [props.zonePosts]);
  const [projectQuery, setProjectQuery] = useState('');
  const [inspectedMember, setInspectedMember] = useState<Row | null>(null);
  const [employeeProjectSearch, setEmployeeProjectSearch] = useState('');
  const [employeeProjectSort, setEmployeeProjectSort] = useState<'recent' | 'deadline' | 'name' | 'pending'>('recent');
  const [projectViewMode, setProjectViewModeState] = useState<ProjectViewMode>('grid');
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [selectedAccountsMap, setSelectedAccountsMap] = useState<Record<string, string>>({});
  const [widgetPrefs, setWidgetPrefs] = useState<DashboardWidgetsPrefs>({
    order: [...DASHBOARD_WIDGET_IDS],
    hidden: [],
  });
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const customizeRef = useRef<HTMLDivElement>(null);
  const [queueTab, setQueueTab] = useState<string>('');
  const [historyTab, setHistoryTab] = useState<'tasks' | 'timesheet' | 'announcements'>('tasks');
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [employeeProjectFilter, setEmployeeProjectFilter] = useState<'all' | 'favorites' | 'tracking' | 'task' | 'hourly'>('all');
  const [adminProjectFilter, setAdminProjectFilter] = useState<'all' | 'needs_review' | 'direct' | 'leads'>('all');
  const [hideAmounts, setHideAmounts] = useState(false);

  useEffect(() => {
    const syncPrivacy = () => setHideAmounts(getHideFinancialAmounts());
    const raf = requestAnimationFrame(syncPrivacy);
    window.addEventListener(NAV_PREFS_EVENT, syncPrivacy);
    window.addEventListener('storage', syncPrivacy);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener(NAV_PREFS_EVENT, syncPrivacy);
      window.removeEventListener('storage', syncPrivacy);
    };
  }, []);

  const fmtMoney = (n: number) => (hideAmounts ? formatCurrencyMasked(0, true) : money(n));

  useEffect(() => {
    const sync = () => {
      setFavoriteIds(getFavoriteProjects());
      setRecentIds(getRecentProjects());
      setProjectViewModeState(getProjectViewMode());
      setWidgetPrefs(getDashboardWidgets());
      const sel: Record<string, string> = {};
      for (const p of allowedProjects) {
        const saved = getSelectedAccount(String(p.id));
        if (saved) sel[String(p.id)] = saved;
      }
      setSelectedAccountsMap(sel);
    };
    sync();
    window.addEventListener(NAV_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(NAV_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [allowedProjects]);

  useEffect(() => {
    if (!customizeOpen) return;
    function onDocClick(e: MouseEvent) {
      if (customizeRef.current && !customizeRef.current.contains(e.target as Node)) {
        setCustomizeOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setCustomizeOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [customizeOpen]);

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
    if (queueTab && ['returned', 'claimed', 'available'].includes(queueTab)) return queueTab;
    if (returnedTasks.length) return 'returned';
    if (myClaims.length) return 'claimed';
    if (availableClaims.length) return 'available';
    return 'returned';
  }, [queueTab, myClaims.length, returnedTasks.length, availableClaims.length]);

  const personalQueueTotal = returnedTasks.length + myClaims.length;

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
    const q = employeeProjectSearch.trim().toLowerCase();
    const filtered = allowedProjects.filter(p => {
      if (employeeProjectFilter === 'favorites' && !favoriteIds.includes(String(p.id))) return false;
      if (employeeProjectFilter === 'tracking' && active?.project_id !== p.id) return false;
      if (employeeProjectFilter === 'task' && p.pay_basis !== 'TASK') return false;
      if (employeeProjectFilter === 'hourly' && (p.pay_basis ?? 'WORKING_HOUR') === 'TASK') return false;
      if (q && !String(p.name || '').toLowerCase().includes(q) && !String(p.category || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    const recentOrder = new Map(recentIds.map((id, idx) => [id, idx]));
    const detailMap = new Map(zoneProjects.map(z => [String(z.id), z]));
    return [...filtered].sort((a, b) => {
      if (employeeProjectSort === 'name') return String(a.name).localeCompare(String(b.name));
      if (employeeProjectSort === 'deadline') {
        const da = formatDeadlinePht(detailMap.get(String(a.id))?.due ?? a.due).timestamp ?? Number.MAX_SAFE_INTEGER;
        const db = formatDeadlinePht(detailMap.get(String(b.id))?.due ?? b.due).timestamp ?? Number.MAX_SAFE_INTEGER;
        return da - db;
      }
      if (employeeProjectSort === 'pending') {
        const sa = projectStatsMap.get(String(a.id));
        const sb = projectStatsMap.get(String(b.id));
        const na = (sa?.pendingTasks ?? 0) + (sa?.returnedTasks ?? 0);
        const nb = (sb?.pendingTasks ?? 0) + (sb?.returnedTasks ?? 0);
        if (nb !== na) return nb - na;
        return String(a.name).localeCompare(String(b.name));
      }
      const ra = recentOrder.get(String(a.id)) ?? 999;
      const rb = recentOrder.get(String(b.id)) ?? 999;
      if (ra !== rb) return ra - rb;
      if (active?.project_id === a.id) return -1;
      if (active?.project_id === b.id) return 1;
      return String(a.name).localeCompare(String(b.name));
    });
  }, [allowedProjects, employeeProjectFilter, employeeProjectSearch, employeeProjectSort, favoriteIds, recentIds, zoneProjects, projectStatsMap, active]);

  const employeeEarningsByProject = useMemo(() => {
    const byProject = new Map<string, { projectId: string; name: string; approvedCents: number; estimatedCents: number }>();
    for (const row of payRows) {
      const pid = String(row.project_id);
      const current = byProject.get(pid) ?? {
        projectId: pid,
        name: String(project(pid)?.name ?? 'Project'),
        approvedCents: 0,
        estimatedCents: 0,
      };
      current.approvedCents += Number(row.paid_invoice_id ? row.cents : row.approved_cents) || 0;
      current.estimatedCents += Number(row.cents) || 0;
      byProject.set(pid, current);
    }
    return Array.from(byProject.values()).sort((a, b) => b.approvedCents - a.approvedCents || b.estimatedCents - a.estimatedCents);
  }, [payRows, project]);

  const employeeFavoriteCount = useMemo(
    () => allowedProjects.filter(p => favoriteIds.includes(String(p.id))).length,
    [allowedProjects, favoriteIds]
  );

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
        <span className="bento-eyebrow">{isAdmin ? 'PAYABLE TEAM PAYROLL' : 'PERIOD EARNINGS BREAKDOWN'}</span>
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

      {isAdmin ? (
        <div className="bento-earnings__center">
          <div className="bento-earnings__amount tabular">{fmtMoney(selectedPay.total_cents / 100)}</div>
          <div className="bento-earnings__period">{periodCaption}</div>
          <p className="bento-earnings__caption">
            {`${selectedPay.task_count} approved tasks · ${selectedPay.people.length} ${selectedPay.people.length === 1 ? 'employee' : 'employees'} ready`}
          </p>
        </div>
      ) : (
        <div className="bento-earnings__breakdown">
          <div className="bento-earnings__period">{periodCaption}</div>
          {employeeEarningsByProject.length > 0 ? (
            <ul className="earnings-project-list">
              {employeeEarningsByProject.slice(0, 4).map(row => (
                <li key={row.projectId}>
                  <span className="earnings-project-list__name">{row.name.split(' – ')[0]}</span>
                  <span className="earnings-project-list__vals tabular">
                    <strong>{fmtMoney(row.approvedCents / 100)}</strong>
                    {row.estimatedCents > row.approvedCents && (
                      <small>{fmtMoney(row.estimatedCents / 100)} est.</small>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bento-earnings__caption">No earnings recorded in this period yet.</p>
          )}
          <p className="bento-earnings__caption">
            {employeeUnpaidApprovedCents > 0
              ? `${fmtMoney(employeeUnpaidApprovedCents / 100)} unpaid approved · ${fmtMoney(employeeEstimatedCents / 100)} est.`
              : employeeEstimatedCents > employeeApprovedCents
                ? `${fmtMoney(employeeEstimatedCents / 100)} estimated (incl. pending)`
                : 'Matches the Approved earnings KPI above.'}
          </p>
        </div>
      )}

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
              : 'Returned fixes, active claims, and open pool tasks.'}
          </p>
        </div>
        <div className="queue-head-badges">
          {!isAdmin && availableClaims.length > 0 && (
            <span className="queue-pool-pill tabular">+{availableClaims.length} in open pool</span>
          )}
          <span className={'queue-count tabular' + ((isAdmin ? adminTotalPending : personalQueueTotal) > 0 ? ' is-warning' : '')}>
            {isAdmin ? adminTotalPending : personalQueueTotal}
          </span>
        </div>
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
            ['returned', 'Returned', returnedTasks.length],
            ['claimed', 'Claimed', myClaims.length],
            ['available', 'Available', availableClaims.length],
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
                <>
                  {pendingReviewTasks.length > 1 && (
                    <div className="queue-bulk-bar">
                      <span className="muted">{Math.min(pendingReviewTasks.length, 12)} visible</span>
                      <button
                        type="button"
                        className="button primary row-action"
                        disabled={busy}
                        onClick={() => approveTasks(pendingReviewTasks.slice(0, 12))}
                      >
                        <CheckCheck size={13} />
                        Approve visible ({Math.min(pendingReviewTasks.length, 12)})
                      </button>
                    </div>
                  )}
                  {pendingReviewTasks.slice(0, 12).map(t => {
                    const taskMember = users.find(u => String(u.id) === String(t.user_id));
                    return (
                      <div key={t.id} className="queue-item">
                        <div className="queue-item__head">
                          <AvatarCircle size="sm" name={person(t.user_id)} photo={userPhoto(t.user_id)} />
                          <div className="queue-item__main">
                            <button type="button" className="queue-item__title" onClick={() => open('task', t)}>
                              {t.video_id}
                            </button>
                            <span className="queue-item__meta">
                              {project(t.project_id)?.name.split(' – ')[0]} ·{' '}
                              {management && taskMember ? (
                                <button type="button" className="queue-member-link" onClick={() => setInspectedMember(taskMember)}>
                                  {person(t.user_id)}
                                </button>
                              ) : (
                                person(t.user_id)
                              )}{' '}
                              · {shortDate(t.date)}
                            </span>
                          </div>
                        </div>
                        <div className="queue-item__foot">
                          <StatusBadge status={t.status} />
                          <div className="queue-item__actions">
                            <button type="button" className="button row-action" disabled={busy} onClick={() => open('task', t)}>
                              Review
                            </button>
                            {canReturnTask(t) && (
                              <button
                                type="button"
                                className="button row-action"
                                disabled={busy}
                                onClick={() => confirmTaskBulkAction('return', [t])}
                              >
                                Return
                              </button>
                            )}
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
                    );
                  })}
                </>
              ) : (
                <div className="queue-empty">
                  <CheckCheck size={20} />
                  <p>All tasks in this period are reviewed.</p>
                </div>
              ))}

            {activeAdminTab === 'hours' &&
              (pendingReviewHours.length ? (
                <>
                  {pendingReviewHours.length > 1 && (
                    <div className="queue-bulk-bar">
                      <span className="muted">{Math.min(pendingReviewHours.length, 12)} visible</span>
                      <button
                        type="button"
                        className="button primary row-action"
                        disabled={busy}
                        onClick={() => {
                          const targets = pendingReviewHours
                            .slice(0, 12)
                            .map(item => ({ task_id: item.id, signature: item.hours_signature }));
                          void mutate('task-hours/bulk', { tasks: targets })
                            .then(() => setToast(`Approved working hours for ${targets.length} tasks.`))
                            .catch((err: Error) => setError(err.message));
                        }}
                      >
                        <CheckCheck size={13} />
                        Approve visible ({Math.min(pendingReviewHours.length, 12)})
                      </button>
                    </div>
                  )}
                  {pendingReviewHours.slice(0, 12).map(t => {
                    const taskMember = users.find(u => String(u.id) === String(t.user_id));
                    return (
                      <div key={t.id} className="queue-item">
                        <div className="queue-item__head">
                          <AvatarCircle size="sm" name={person(t.user_id)} photo={userPhoto(t.user_id)} />
                          <div className="queue-item__main">
                            <button type="button" className="queue-item__title" onClick={() => open('task', t)}>
                              {t.video_id}
                            </button>
                            <span className="queue-item__meta">
                              {management && taskMember ? (
                                <button type="button" className="queue-member-link" onClick={() => setInspectedMember(taskMember)}>
                                  {person(t.user_id)}
                                </button>
                              ) : (
                                person(t.user_id)
                              )}{' '}
                              · <strong className="tabular">{duration(t.spent_seconds)}</strong> logged · {shortDate(t.date)}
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
                    );
                  })}
                </>
              ) : (
                <div className="queue-empty">
                  <Clock3 size={20} />
                  <p>No pending working hours to approve.</p>
                </div>
              ))}

            {activeAdminTab === 'sheets' &&
              (submittedSheets.length ? (
                submittedSheets.map((s: Row) => {
                  const sheetMember = users.find(u => String(u.id) === String(s.user_id));
                  return (
                    <div key={s.id} className="queue-item">
                      <div className="queue-item__head">
                        <AvatarCircle size="sm" name={person(s.user_id)} photo={userPhoto(s.user_id)} />
                        <div className="queue-item__main">
                          {management && sheetMember ? (
                            <button type="button" className="queue-item__title" onClick={() => setInspectedMember(sheetMember)}>
                              {person(s.user_id)}
                            </button>
                          ) : (
                            <span className="queue-item__title">{person(s.user_id)}</span>
                          )}
                          <span className="queue-item__meta">Week of {shortDate(s.week_start)}</span>
                        </div>
                      </div>
                      <div className="queue-item__foot">
                        <StatusBadge status={s.status} />
                        <div className="queue-item__actions">
                          <button
                            type="button"
                            className="button row-action"
                            onClick={() => {
                              setTimeUser(s.user_id);
                              setWeek(s.week_start);
                              go('Timesheets');
                            }}
                          >
                            Review
                            <ArrowRight size={13} />
                          </button>
                          <button
                            type="button"
                            className="button primary row-action"
                            disabled={busy}
                            onClick={() =>
                              void act('timesheets', { user_id: s.user_id, week_start: s.week_start, action: 'approve' }, false)
                            }
                          >
                            <Check size={13} />
                            Approve
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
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
                          disabled={inPreview || busy || claimingId === c.id || !!c.overdue || (c.deadline_at != null && c.deadline_at <= now)}
                          title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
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
                  <button
                    type="button"
                    className="button row-action"
                    disabled={inPreview}
                    title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
                    onClick={() => open('task')}
                  >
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
                          disabled={inPreview || busy || claimingId === c.id || limitReached}
                          title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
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
                      <button
                        type="button"
                        className="queue-item__title"
                        disabled={inPreview}
                        title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
                        onClick={() => open('task', t)}
                      >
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
                        disabled={inPreview || busy || !!mutationReason(t, false)}
                        title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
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
            <>
              {Boolean(data.capabilities?.employeePreview && !inPreview && onOpenPreviewModal) && (
                <button type="button" className="button" onClick={onOpenPreviewModal}>
                  <Eye size={15} aria-hidden="true" />
                  View as Employee
                </button>
              )}
              {(onOpenBulkAssignPicker || onBulkAssign) && activeProjects.some(p => !p.is_leads_linked) && (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    if (onOpenBulkAssignPicker) onOpenBulkAssignPicker();
                    else {
                      const firstDirect = activeProjects.find(p => !p.is_leads_linked);
                      if (firstDirect && onBulkAssign) onBulkAssign(firstDirect);
                    }
                  }}
                >
                  <UserPlus size={15} aria-hidden="true" />
                  Bulk assign
                </button>
              )}
              <button type="button" className="button primary"
                onClick={() => document.getElementById('pending-reviews-card')?.scrollIntoView({block: 'start'})}>
                <ListChecks size={16} />Pending reviews ({adminTotalPending})
              </button>
            </>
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
          <button
            className="button"
            disabled={inPreview}
            title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
            onClick={() => open('bulk-task')}
          >
            <FileSpreadsheet size={16} />
            Mass upload
          </button>
          <button
            className="button primary"
            disabled={inPreview}
            title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
            onClick={() => open('task')}
          >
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
        <div className="employee-summary-bar">
          <section className="work-summary" aria-label="Work summary">
            <button type="button" onClick={() => go('Projects')}>
              <span><FolderKanban size={16} aria-hidden="true" />Active projects</span>
              <strong className="tabular">{allowedProjects.length}</strong>
            </button>
            <button type="button" onClick={() => go('Timesheets')}>
              <span><Clock3 size={16} aria-hidden="true" />Hours worked</span>
              <strong className="tabular">{hours(totalSeconds)}h</strong>
            </button>
            <button
              type="button"
              onClick={() => document.getElementById('work-queue-card')?.scrollIntoView({ block: 'start' })}
            >
              <span><ListChecks size={16} aria-hidden="true" />Pending tasks</span>
              <strong className="tabular">{personalQueueTotal}</strong>
            </button>
            <button type="button" onClick={() => go('Payroll')}>
              <span><Wallet size={16} aria-hidden="true" />Approved earnings</span>
              <strong className="tabular">{fmtMoney(employeeApprovedCents / 100)}</strong>
            </button>
          </section>

          <div className="customize-layout-wrap" ref={customizeRef}>
            <button
              type="button"
              className="button row-action customize-layout-btn"
              aria-haspopup="menu"
              aria-expanded={customizeOpen}
              onClick={() => setCustomizeOpen(prev => !prev)}
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              Customize layout
            </button>
            {customizeOpen && (
              <div className="customize-layout-popover" role="region" aria-label="Customize dashboard layout">
                <div className="customize-layout-head">
                  <strong>Dashboard widgets</strong>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setWidgetPrefs(resetDashboardWidgets())}
                  >
                    Reset
                  </button>
                </div>
                <ul className="customize-layout-list">
                  {widgetPrefs.order.map((id, idx) => {
                    const isHidden = widgetPrefs.hidden.includes(id);
                    const toggleVisible = () => {
                      const nextHidden = isHidden
                        ? widgetPrefs.hidden.filter(h => h !== id)
                        : [...widgetPrefs.hidden, id];
                      const next = { ...widgetPrefs, hidden: nextHidden };
                      setWidgetPrefs(next);
                      setDashboardWidgets(next);
                    };
                    const move = (dir: -1 | 1) => {
                      const target = idx + dir;
                      if (target < 0 || target >= widgetPrefs.order.length) return;
                      const nextOrder = [...widgetPrefs.order];
                      [nextOrder[idx], nextOrder[target]] = [nextOrder[target], nextOrder[idx]];
                      const next = { ...widgetPrefs, order: nextOrder };
                      setWidgetPrefs(next);
                      setDashboardWidgets(next);
                    };
                    return (
                      <li key={id}>
                        <label className="customize-layout-toggle">
                          <input
                            type="checkbox"
                            checked={!isHidden}
                            onChange={toggleVisible}
                          />
                          <span>{WIDGET_LABELS[id]}</span>
                        </label>
                        <div className="customize-layout-moves">
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Move ${WIDGET_LABELS[id]} up`}
                            disabled={idx === 0}
                            onClick={() => move(-1)}
                          >
                            <ChevronUp size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Move ${WIDGET_LABELS[id]} down`}
                            disabled={idx === widgetPrefs.order.length - 1}
                            onClick={() => move(1)}
                          >
                            <ChevronDown size={14} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Non-blocking Profile Incomplete notice for employees */}
      {!isAdmin && data.profile_completion && !data.profile_completion.complete && (
        <div className="dashboard-profile-notice" role="status">
          <div className="dashboard-profile-notice__copy">
            <AlertCircle size={17} aria-hidden="true" />
            <div>
              <strong>Payment profile incomplete</strong>
              <span>
                Does not block project work · Required before payout. Missing:{' '}
                {(data.profile_completion.missingLabels ?? []).join(', ')}.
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
        (() => {
          const focusProject =
            (active ? allowedProjects.find(p => p.id === active.project_id) : undefined) ||
            recentIds
              .map(id => allowedProjects.find(p => String(p.id) === id))
              .find(Boolean) ||
            (rawTasks[0] ? allowedProjects.find(p => p.id === rawTasks[0].project_id) : undefined) ||
            allowedProjects[0];

          const focusStats = focusProject
            ? (projectStatsMap.get(String(focusProject.id)) ?? emptyProjectStats)
            : emptyProjectStats;
          const focusAccountId = focusProject ? selectedAccountsMap[String(focusProject.id)] : '';
          const focusAccount = focusProject
            ? (focusStats.projectAccounts.find(a => String(a.id) === focusAccountId) ??
              focusStats.projectAccounts[0])
            : undefined;
          const focusCanTimer = focusProject
            ? (focusProject.pay_basis ?? 'WORKING_HOUR') !== 'TASK' &&
              timerProjects.some(tp => tp.id === focusProject.id)
            : false;
          const focusTracking = !!focusProject && active?.project_id === focusProject.id;

          const upcomingDeadlines = [
            ...myClaims
              .filter(c => c.deadline_at != null)
              .map(c => ({
                key: 'claim-' + c.id,
                title: String(c.video_id),
                sub: String(project(c.project_id)?.name ?? 'Project').split(' – ')[0],
                href: path(c.project_id, 'tasks'),
                info: formatDeadlinePht(c.deadline_at, now),
                isOverdue: c.overdue === 1 || Number(c.deadline_at) <= now,
                kind: 'Claim',
              })),
            ...allowedProjects
              .map(p => ({
                p,
                info: formatDeadlinePht(details.get(p.id)?.due ?? p.due, now),
              }))
              .filter(x => x.info.timestamp != null)
              .map(({ p, info }) => ({
                key: 'proj-' + p.id,
                title: String(p.name),
                sub: 'Project deadline',
                href: path(p.id),
                info,
                isOverdue: info.urgency === 'overdue',
                kind: 'Project',
              })),
          ]
            .sort((a, b) => {
              if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
              return (a.info.timestamp ?? Number.MAX_SAFE_INTEGER) - (b.info.timestamp ?? Number.MAX_SAFE_INTEGER);
            })
            .slice(0, 5);

          const widgetNodes: Partial<Record<DashboardWidgetId, React.ReactNode>> = {
            'current-work': (
              <section key="current-work" className="current-work-grid" aria-label="Current work and upcoming deadlines">
                <article className="bento-card current-work-card">
                  <div className="bento-card__head">
                    <div>
                      <span className="bento-eyebrow">CURRENT WORK</span>
                      <h2 className="current-work-title">
                        {focusProject ? focusProject.name : 'No active project assigned'}
                      </h2>
                    </div>
                    {focusTracking && active ? (
                      <span className="tracking-pill tabular">
                        <span className="tracking-pill__dot" />
                        Live · {duration((now - active.start_ms) / 1000)}
                      </span>
                    ) : focusProject ? (
                      <span className="badge active">
                        <span />
                        {normalizeProjectStatus(focusProject.status, details.get(focusProject.id)?.phase ?? focusProject.phase)}
                      </span>
                    ) : null}
                  </div>

                  {focusProject ? (
                    <>
                      <div className="current-work-meta">
                        <span className="z-role-tag">{focusProject.project_role || 'Contributor'}</span>
                        <span className="basis-chip">
                          {PAY_BASES[(focusProject.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES]}
                        </span>
                        {focusAccount && (
                          <span className="project-account-chip">Account: {focusAccount.name}</span>
                        )}
                      </div>
                      <div className="current-work-actions">
                        <a className="button primary" href={path(focusProject.id)}>
                          Continue Working
                          <ArrowRight size={15} aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          className="button"
                          disabled={inPreview}
                          title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
                          onClick={() => {
                            open('task');
                            setForm(prev => ({
                              ...prev,
                              project_id: focusProject.id,
                              account_id: focusAccount ? String(focusAccount.id) : '',
                            }));
                          }}
                        >
                          <Plus size={15} aria-hidden="true" />
                          Log task
                        </button>
                        {focusCanTimer &&
                          (focusTracking ? (
                            <button
                              type="button"
                              className="button timer-stop-chip"
                              disabled={inPreview || busy}
                              title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
                              onClick={() => void act('timer', { action: 'stop' }, false)}
                            >
                              <Square size={13} aria-hidden="true" />
                              Stop timer
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="button"
                              disabled={inPreview || busy || !!active}
                              title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined}
                              onClick={() => {
                                open('timer');
                                setForm(prev => ({ ...prev, project_id: focusProject.id }));
                              }}
                            >
                              <Play size={13} aria-hidden="true" />
                              Start timer
                            </button>
                          ))}
                      </div>
                      {focusCanTimer && !focusTracking && active && (
                        <p className="project-action-hint" role="note" style={{ marginTop: 10 }}>
                          Timer is currently running on{' '}
                          <a href={path(String(active.project_id))} className="inline-link-btn">
                            {String(project(String(active.project_id))?.name ?? 'another project').split(' – ')[0]}
                          </a>{' '}
                          ({duration((now - Number(active.start_ms)) / 1000)}) — stop it before starting a new session.
                          {!inPreview && !busy && (
                            <>
                              {' '}
                              <button
                                type="button"
                                className="text-button inline-link-btn"
                                onClick={() => void act('timer', { action: 'stop' }, false)}
                              >
                                Stop timer
                              </button>
                            </>
                          )}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="current-work-empty">
                      Once assigned to an active project, your focus card and quick resume actions will appear here.
                    </p>
                  )}
                </article>

                <article className="bento-card upcoming-deadlines-card">
                  <div className="bento-card__head">
                    <span className="bento-eyebrow">UPCOMING DEADLINES</span>
                    <CalendarDays size={16} aria-hidden="true" />
                  </div>
                  {upcomingDeadlines.length > 0 ? (
                    <ul className="upcoming-deadlines-list">
                      {upcomingDeadlines.map(item => (
                        <li key={item.key}>
                          <a href={item.href}>
                            <div className="upcoming-deadlines-list__main">
                              <strong>{item.title}</strong>
                              <span>{item.sub} · {item.kind}</span>
                            </div>
                            <span
                              className={
                                'upcoming-deadlines-list__due tabular' +
                                (item.isOverdue
                                  ? ' is-overdue'
                                  : item.info.urgency === 'soon'
                                    ? ' is-soon'
                                    : '')
                              }
                            >
                              <b>{item.info.remaining || item.info.exact}</b>
                              <small>{item.info.exact}</small>
                            </span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="current-work-empty">No upcoming claim or project deadlines scheduled.</p>
                  )}
                </article>
              </section>
            ),
            'assigned-projects': (
              <section key="assigned-projects" className="overview-projects-section is-employee" aria-label="My Assigned Projects">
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

                  <div className="overview-projects-toolbar">
                    <label className="overview-proj-search">
                      <Search size={14} aria-hidden="true" />
                      <input
                        type="search"
                        placeholder="Search assigned…"
                        aria-label="Search assigned projects"
                        value={employeeProjectSearch}
                        onChange={e => setEmployeeProjectSearch(e.target.value)}
                      />
                    </label>
                    <select
                      aria-label="Sort assigned projects"
                      value={employeeProjectSort}
                      onChange={e => setEmployeeProjectSort(e.target.value as typeof employeeProjectSort)}
                    >
                      <option value="recent">Sort: Recently active</option>
                      <option value="deadline">Sort: Deadline</option>
                      <option value="name">Sort: Name</option>
                      <option value="pending">Sort: Pending &amp; returned</option>
                    </select>
                    <div className="z-views" role="group" aria-label="Assigned project layout">
                      <button
                        type="button"
                        aria-label="Grid view"
                        title="Grid view"
                        aria-pressed={projectViewMode === 'grid'}
                        onClick={() => {
                          setProjectViewModeState('grid');
                          setProjectViewMode('grid');
                        }}
                      >
                        <LayoutGrid size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label="List view"
                        title="List view"
                        aria-pressed={projectViewMode === 'list'}
                        onClick={() => {
                          setProjectViewModeState('list');
                          setProjectViewMode('list');
                        }}
                      >
                        <List size={15} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="overview-project-filters" role="tablist" aria-label="Filter assigned projects">
                  {([
                    ['all', 'All Assigned', allowedProjects.length],
                    ['favorites', 'Favorites', employeeFavoriteCount],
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
                      {key === 'favorites' && <Star size={12} fill={employeeProjectFilter === 'favorites' ? 'currentColor' : 'none'} aria-hidden="true" />}
                      {label}
                      <span className="tabular">{count}</span>
                    </button>
                  ))}
                </div>

                {employeeProjects.length > 0 ? (
                  <div className={'overview-projects-grid is-employee' + (projectViewMode === 'list' ? ' is-list' : '')}>
                    {employeeProjects.map(p => {
                      const stats = projectStatsMap.get(String(p.id)) ?? emptyProjectStats;
                      const detail = details.get(p.id);
                      const basis = (p.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES;
                      const isTaskBasis = basis === 'TASK';
                      const isTracking = active?.project_id === p.id;
                      const isScoped = filters.project === p.id;
                      const isFav = favoriteIds.includes(String(p.id));
                      const rateLabel = isTaskBasis
                        ? `${fmtMoney(p.rate_cents / 100)} / task`
                        : `${fmtMoney(p.rate_cents / 100)} / hr`;
                      const statusLabel = normalizeProjectStatus(p.status, detail?.phase ?? p.phase);
                      const statusTone = projectStatusTone(statusLabel);
                      const dueInfo = formatDeadlinePht(detail?.due ?? p.due, now);
                      const prog = computeProjectProgress({
                        pay_basis: basis,
                        hourly_target: p.hourly_target,
                        task_target: p.task_target ?? detail?.target,
                        approved: stats.approvedTasks,
                        pending: stats.pendingTasks,
                        returned: stats.returnedTasks,
                        hours: stats.loggedSeconds / 3600,
                        submitted_total: stats.totalTasks,
                      });

                      return (
                        <article
                          key={p.id}
                          className={'overview-project-card' + (isScoped ? ' is-scoped' : '') + (isTracking ? ' is-tracking' : '') + (projectViewMode === 'list' ? ' is-list' : '')}
                        >
                          <div className="overview-project-card__fav">
                            <button
                              type="button"
                              className={`z-card-fav-btn${isFav ? ' is-active' : ''}`}
                              aria-pressed={isFav}
                              aria-label={isFav ? `Remove ${p.name} from favorites` : `Add ${p.name} to favorites`}
                              onClick={() => setFavoriteIds(toggleFavoriteProject(String(p.id)))}
                            >
                              <Star size={14} fill={isFav ? 'currentColor' : 'none'} aria-hidden="true" />
                            </button>
                          </div>
                          <a
                            className="overview-project-card__select"
                            href={path(p.id)}
                            aria-label={`Open project ${p.name}`}
                          >
                            <div className="overview-project-card__top">
                              <span className="overview-project-card__icon" aria-hidden="true">
                                {renderProjectCategoryIcon(detail?.category ?? p.category, p.name)}
                              </span>
                              <div className="overview-project-card__heading">
                                <h3 className="overview-project-card__title">{p.name}</h3>
                                <span className="z-role-tag">{p.project_role || 'Contributor'}</span>
                              </div>
                              {isTracking && active ? (
                                <span className="tracking-pill tabular">
                                  <span className="tracking-pill__dot" />
                                  Tracking · {duration((now - active.start_ms) / 1000)}
                                </span>
                              ) : (
                                <span className={'badge ' + (statusTone === 'ok' ? 'active' : statusTone === 'warn' ? 'pending' : 'draft')}>
                                  <span />
                                  {statusLabel}
                                </span>
                              )}
                            </div>

                            <div className="overview-project-card__meta">
                              <span className="overview-project-card__rate tabular">{rateLabel}</span>
                              <span className="basis-chip">{PAY_BASES[basis]}</span>
                              {dueInfo.exact && (
                                <time
                                  className={'dashboard-deadline' + (dueInfo.urgency === 'overdue' ? ' is-overdue' : dueInfo.urgency === 'soon' ? ' is-soon' : '')}
                                  dateTime={String(detail?.due ?? p.due)}
                                >
                                  <CalendarDays size={13} aria-hidden="true" />
                                  {dueInfo.exact}{dueInfo.remaining ? ` · ${dueInfo.remaining}` : ''}
                                </time>
                              )}
                            </div>

                            <div className="project-progress-block">
                              <div className="project-progress-labels tabular">
                                <span>{prog.label}</span>
                                <b>{prog.shortPct}</b>
                              </div>
                              {prog.percent !== null && (
                                <div
                                  className="project-progress-track"
                                  role="progressbar"
                                  aria-label={prog.ariaLabel}
                                  aria-valuemin={0}
                                  aria-valuemax={prog.barMax}
                                  aria-valuenow={prog.barValue}
                                >
                                  <span
                                    className={'project-progress-fill' + (isTracking ? ' is-tracking' : '')}
                                    style={{ width: `${prog.percent}%` }}
                                  />
                                </div>
                              )}
                              <div className="project-progress-caption tabular">
                                <b>{stats.approvedTasks}</b> approved · <span>{stats.pendingTasks} pending</span>
                                {stats.returnedTasks > 0 && (
                                  <> · <strong className="z-error-text">{stats.returnedTasks} returned</strong></>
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
                        : 'Try clearing your search or switching back to All Assigned.'}
                    </p>
                    {(employeeProjectFilter !== 'all' || employeeProjectSearch) && (
                      <button
                        type="button"
                        className="button row-action"
                        onClick={() => {
                          setEmployeeProjectFilter('all');
                          setEmployeeProjectSearch('');
                        }}
                      >
                        Show all assigned
                      </button>
                    )}
                  </div>
                )}
              </section>
            ),
            'work-queue': (
              <div key="work-queue" className="employee-widget-full">
                {queueCard}
              </div>
            ),
            'weekly-summary': (
              <div key="weekly-summary" className="employee-widget-weekly">
                {summaryStrip}
                <section className="overview-metrics-row is-employee" aria-label="Weekly activity and earnings breakdown">
                  {hoursCard}
                  {earningsCard}
                </section>
              </div>
            ),
          };

          return widgetPrefs.order
            .filter(id => id !== 'recent-activity' && !widgetPrefs.hidden.includes(id))
            .map(id => widgetNodes[id]);
        })()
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
              <strong className="tabular">{fmtMoney(selectedPay.total_cents / 100)}</strong>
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

          {management ? (
            <SuperAdminConsole
              data={data}
              users={users}
              projects={projects}
              activeProjects={activeProjects}
              accounts={accounts}
              rawTasks={rawTasks}
              rawTimes={data.times ?? []}
              payRows={payRows}
              selectedPay={selectedPay}
              zoneProjects={zoneProjects}
              filters={filters}
              period={period}
              applyPeriod={applyPeriod}
              setFilters={setFilters}
              projectQuery={projectQuery}
              setProjectQuery={setProjectQuery}
              adminTotalPending={adminTotalPending}
              overdueCount={overdueCount}
              returnedCount={tasks.filter(t => t.status === 'RETURNED').length}
              completedTasksCount={tasks.filter(t => t.status === 'APPROVED').length}
              onJumpToQueueTab={setQueueTab}
              queueCard={queueCard}
              isLive={isLive}
              inPreview={inPreview}
              canPreviewEmployee={Boolean(data.capabilities?.employeePreview && !inPreview)}
              onOpen={open}
              onGo={go}
              onViewTasks={(uid) => {
                setFilters({ from: '', to: '', project: '', account: '', status: '', employee: uid });
                go('Task log');
              }}
              onOpenTimesheet={(uid) => {
                setTimeUser(uid);
                setWeek(currentWeek);
                go('Timesheets');
              }}
              onPreviewEmployee={onPreviewEmployee}
              onBulkAssign={onBulkAssign}
              onOpenAvailableAccounts={onOpenAvailableAccounts ?? (() => go('Project management'))}
              onOpenFullAudit={onOpenFullAudit ?? (() => go('Settings'))}
              onReload={reload}
              onNotice={setToast}
              inspectedMember={inspectedMember}
              onInspectMember={setInspectedMember}
            />
          ) : (
            <>
              {/* Admin Asymmetric Command Split: Active Projects (65%) + Pending Reviews (35%) */}
              <section className="admin-command-split" aria-label="Projects and pending reviews">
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
                          ? `${fmtMoney(p.rate_cents / 100)} / task`
                          : `${fmtMoney(p.rate_cents / 100)} / hr`;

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
        </>
      )}

      {/* Full-Width Task History, Weekly Timesheet & Announcements Card */}
      {(isAdmin || !widgetPrefs.hidden.includes('recent-activity')) && (
      <section className="overview-history-wrap" aria-label="Recent activity log">
        <article className="bento-card bento-history">
          <div className="bento-history__head">
            <div className="bento-history__title-group">
              <h2>
                {historyTab === 'tasks'
                  ? isAdmin
                    ? 'Recent team task log'
                    : 'Recent task history'
                  : historyTab === 'timesheet'
                    ? 'Weekly timesheet'
                    : 'Announcements'}
                {historyTab === 'tasks' && <span className="count-pill tabular">{tasks.length}</span>}
                {historyTab === 'announcements' && <span className="count-pill tabular">{zonePosts.length}</span>}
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
                <button
                  type="button"
                  role="tab"
                  aria-selected={historyTab === 'announcements'}
                  className={historyTab === 'announcements' ? 'selected' : ''}
                  onClick={() => setHistoryTab('announcements')}
                >
                  Announcements
                </button>
              </div>
            </div>

            <div className="bento-history__controls">
              {historyTab === 'tasks' && (
                <label className="search-box">
                  <Search size={14} />
                  <input
                    type="search"
                    aria-label="Search recent tasks"
                    placeholder="Search task ID, person…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
              )}
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  go(
                    historyTab === 'tasks'
                      ? 'Task log'
                      : historyTab === 'timesheet'
                        ? 'Timesheets'
                        : 'Home',
                  )
                }
              >
                {historyTab === 'tasks'
                  ? 'Full task log'
                  : historyTab === 'timesheet'
                    ? 'Open timesheets'
                    : 'All announcements'}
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
          ) : historyTab === 'timesheet' ? (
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
          ) : (
            <div className="overview-announcements">
              {zonePosts.length > 0 ? (
                <ul className="overview-announcements-list">
                  {zonePosts.slice(0, 8).map(post => {
                    const href = post.scope ? path(String(post.scope), post.kind === 'Announcement' ? 'announcements' : 'resources') : '/work/Home';
                    const dateText = post.event || post.publish
                      ? new Date(Number(post.event || post.publish)).toLocaleDateString('en-US', {
                          timeZone: 'Asia/Manila',
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })
                      : '';
                    return (
                      <li key={String(post.id)}>
                        <a href={href}>
                          <div className="overview-announcements-list__main">
                            <div className="overview-announcements-list__badges">
                              <span className="z-mini-tag">{post.kind || 'Update'}</span>
                              {!!post.pinned && <span className="z-mini-tag is-blue">Pinned</span>}
                              {!!post.required && !post.ack && <span className="z-mini-tag is-danger">Required</span>}
                              {Number(post.revision) > 1 && (
                                <span className="z-mini-tag is-blue">Updated · v{post.revision}</span>
                              )}
                            </div>
                            <strong>{post.title}</strong>
                            <span className="overview-announcements-list__meta">
                              {post.scope ? (project(String(post.scope))?.name || 'Project') : 'Company-wide'}
                              {dateText ? ` · ${dateText}` : ''}
                            </span>
                          </div>
                          <ArrowUpRight size={15} aria-hidden="true" />
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="queue-empty">
                  <Megaphone size={20} aria-hidden="true" />
                  <p>No announcements or updates posted yet.</p>
                </div>
              )}
            </div>
          )}
        </article>
      </section>
      )}
    </div>
  );
}
