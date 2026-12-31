'use client';

import {useQA} from './zone/qa';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownUp,
  Ban,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  FileSpreadsheet,
  ListChecks,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { addDays, duration, midnight, STATUSES } from '@/lib/core.mjs';
import { datePreset } from '@/lib/date-presets.mjs';
import { taskMutationReason } from '@/lib/task-eligibility.mjs';
import {
  DEFAULT_TASK_TABLE_PREFS,
  NAV_PREFS_EVENT,
  deleteTaskFilter,
  getSavedTaskFilters,
  getTaskTablePrefs,
  saveTaskFilter,
  setTaskTablePrefs,
  type SavedTaskFilter,
  type TaskTablePrefs,
} from '@/lib/nav-preferences';
import { formatManilaDate, formatTaskPaymentStatus, formatTaskQaStatus } from '@/lib/status-labels';
import type { Row } from '@/lib/workspace-row';
import { ClaimBadge } from './task-claims';
import LoadingStatus from './loading-status';
import StatusBadge from './status-badge';
import TaskBulkActionDialog from './task-bulk-action-dialog';
import TaskDeleteDialog from './task-delete-dialog';
import TaskTableControls from './task-table-controls';

const shortDate = (d: string) => formatManilaDate(d, false);

const initials = (s: string) =>
  s
    .split(' ')
    .map((x) => x[0])
    .slice(0, 2)
    .join('');

function Avatar({ name }: { name: string }) {
  const hues = [217, 199, 162, 232, 32, 345];
  let hash = 0;
  for (const ch of name) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      className="avatar small"
      style={{ '--avatar-hue': hues[hash % hues.length] } as React.CSSProperties}
    >
      {initials(name)}
    </span>
  );
}

export default function ProjectTaskManager({
  projectId,
  data,
  isAdmin,
  now,
  onLogTask,
  onMassUpload,
  onExport,
  onEditTask,
  onChanged,
}: {
  projectId: string;
  data: Row;
  isAdmin: boolean;
  now: number;
  onLogTask: () => void;
  onMassUpload: () => void;
  onExport: () => void;
  onEditTask: (task: Row) => void;
  onChanged: () => Promise<void>;
}) {
  const user = data?.user ?? {};
  const users: Row[] = useMemo(() => data?.users ?? [], [data?.users]);
  const projects: Row[] = useMemo(() => data?.projects ?? [], [data?.projects]);
  const accounts: Row[] = useMemo(
    () => (data?.accounts ?? []).filter((a: Row) => a.project_id === projectId && !a.deleted_at),
    [data?.accounts, projectId],
  );
  const sheets: Row[] = useMemo(() => data?.sheets ?? [], [data?.sheets]);
  const assignments: Row[] = useMemo(() => data?.assignments ?? [], [data?.assignments]);
  const accountAssignments: Row[] = useMemo(
    () => data?.account_assignments ?? [],
    [data?.account_assignments],
  );

  const [period, setPeriod] = useState('month');
  const [from, setFrom] = useState(() => datePreset('month').from);
  const [to, setTo] = useState(() => datePreset('month').to);
  const [accountFilter, setAccountFilter] = useState('');
  const [employeeFilter, setEmployeeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('date');
  const [reverse, setReverse] = useState(true);
  const [tablePage, setTablePage] = useState(0);

  const [result, setResult] = useState<Row>({ tasks: [], times: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hoursProgress, setHoursProgress] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<{ kind: 'fail' | 'return'; tasks: Row[] } | null>(
    null,
  );
  const [bulkActionError, setBulkActionError] = useState('');
  const [deleteTargets, setDeleteTargets] = useState<Row[] | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [savedFilters, setSavedFilters] = useState<SavedTaskFilter[]>([]);
  const [tablePrefs, setTablePrefs] = useState<TaskTablePrefs>(DEFAULT_TASK_TABLE_PREFS);

  useEffect(() => {
    const syncPrefs = () => {
      setSavedFilters(getSavedTaskFilters());
      setTablePrefs(getTaskTablePrefs());
    };
    syncPrefs();
    window.addEventListener(NAV_PREFS_EVENT, syncPrefs);
    window.addEventListener('storage', syncPrefs);
    return () => {
      window.removeEventListener(NAV_PREFS_EVENT, syncPrefs);
      window.removeEventListener('storage', syncPrefs);
    };
  }, []);

  function handleSaveFilter(name: string) {
    setSavedFilters(
      saveTaskFilter({
        name,
        period,
        from,
        to,
        project: projectId,
        employee: employeeFilter,
        account: accountFilter,
        status: statusFilter,
        search,
        sort,
        reverse,
      }),
    );
  }

  function handleApplyFilter(preset: SavedTaskFilter) {
    if (preset.period) setPeriod(preset.period);
    if (preset.from !== undefined) setFrom(preset.from);
    if (preset.to !== undefined) setTo(preset.to);
    if (preset.employee !== undefined) setEmployeeFilter(preset.employee);
    if (preset.account !== undefined) setAccountFilter(preset.account);
    if (preset.status !== undefined) setStatusFilter(preset.status);
    if (preset.search !== undefined) setSearch(preset.search);
    if (preset.sort) setSort(preset.sort);
    if (typeof preset.reverse === 'boolean') setReverse(preset.reverse);
    setTablePage(0);
  }

  function handleDeleteFilter(id: string) {
    setSavedFilters(deleteTaskFilter(id));
  }

  function handleTablePrefsChange(next: TaskTablePrefs) {
    setTablePrefs(next);
    setTaskTablePrefs(next);
  }

  const prevSearchRef = useRef(search);
  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({
      project: projectId,
      from,
      to,
      account: accountFilter,
      employee: employeeFilter,
      status: statusFilter,
      search,
      sort,
      reverse: String(reverse),
      page: String(tablePage),
      limit: '25',
      background: '1',
    });
    return '/api/tasks?' + params.toString();
  }, [projectId, from, to, accountFilter, employeeFilter, statusFilter, search, sort, reverse, tablePage]);

  const hasLoadedRef = useRef(false);
  const lastQueryRef = useRef(queryUrl);
  const [refreshTick, setRefreshTick] = useState(0);
  const fetchTasks = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const searchChanged = prevSearchRef.current !== search;
    prevSearchRef.current = search;
    const queryChanged = lastQueryRef.current !== queryUrl;
    lastQueryRef.current = queryUrl;
    const showSpinner = !hasLoadedRef.current || queryChanged;
    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      if (showSpinner) setLoading(true);
      try {
        const res = await fetch(queryUrl, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (res.status === 401) {
          if (!cancelled) {
            setError('Your session has expired. Please refresh and sign in again.');
          }
          return;
        }
        const r = (await res.json()) as Row;
        if (!res.ok) throw new Error(r?.error ?? 'Unable to load project tasks.');
        if (cancelled) return;
        hasLoadedRef.current = true;
        if (Array.isArray(r?.tasks) && Number.isFinite(r?.total)) {
          if (r.page > 0 && r.page * r.limit >= r.total) {
            setTablePage(Math.max(0, Math.ceil(r.total / r.limit) - 1));
          } else {
            setResult(r);
            if (queryChanged) setSelectedIds([]);
          }
        }
      } catch (e) {
        if (!cancelled && (e as Error).name !== 'AbortError') {
          setError((e as Error).message);
        }
      } finally {
        if (!cancelled && showSpinner) setLoading(false);
      }
    };

    if (searchChanged) {
      const timer = setTimeout(() => void run(), 150);
      return () => {
        cancelled = true;
        clearTimeout(timer);
        controller.abort();
      };
    }
    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [queryUrl, search, refreshTick, data]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  function applyPeriod(value: string) {
    setPeriod(value);
    setTablePage(0);
    if (value !== 'custom') {
      const next = datePreset(value);
      setFrom(next.from);
      setTo(next.to);
    }
  }

  const qa = useQA();
  const project = useMemo(
    () => projects.find((p: Row) => p.id === projectId),
    [projects, projectId],
  );
  const person = useCallback(
    (id: string) => users.find((u: Row) => u.id === id)?.name ?? 'Unknown',
    [users],
  );
  const accountName = useCallback(
    (id: string) => (data?.accounts ?? []).find((a: Row) => a.id === id)?.name ?? '—',
    [data?.accounts],
  );

  const rawTimes: Row[] = useMemo(() => {
    const merged = new Map<string, Row>();
    for (const t of data?.times ?? []) merged.set(t.id, t);
    for (const t of result.times ?? []) merged.set(t.id, t);
    return [...merged.values()];
  }, [data?.times, result.times]);

  const visibleTasks: Row[] = useMemo(() => result.tasks ?? [], [result.tasks]);
  const taskTotal = Number(result.total ?? 0);

  const employeeCanApproveTask = (t: Row) =>
    t.user_id === user.id &&
    t.pay_basis === 'TASK' &&
    project?.pay_basis === 'TASK' &&
    project?.employee_approval_enabled === 1 &&
    project?.status === 'active' &&
    !project?.deleted_at &&
    assignments.some((a: Row) => a.project_id === t.project_id && a.user_id === user.id) &&
    accountAssignments.some((a: Row) => a.account_id === t.account_id && a.user_id === user.id);

  const canApproveTask = (t: Row) =>
    (isAdmin || employeeCanApproveTask(t)) &&
    !t.paid_invoice_id &&
    ['PENDING', 'RETURNED'].includes(t.status) &&
    !sheets.some(
      (s: Row) =>
        s.user_id === t.user_id &&
        ['SUBMITTED', 'APPROVED'].includes(s.status) &&
        t.date >= s.week_start &&
        t.date < addDays(s.week_start, 7),
    );

  const mutationReason = (t: Row, deleting = true) =>
    taskMutationReason(t, user, rawTimes, sheets, deleting, now);

  const canApproveHours = (t: Row) =>
    !t.paid_invoice_id &&
    t.spent_seconds > 0 &&
    ['PENDING', 'RETURNED'].includes(t.hours_status);

  const canFailTask = (t: Row) => isAdmin && !mutationReason(t, false);

  const canReturnTask = (t: Row) =>
    isAdmin &&
    t.status !== 'FAILED' &&
    !t.paid_invoice_id &&
    !t.invoice_locked &&
    !rawTimes.some((x: Row) => x.task_id === t.id && (x.paid_invoice_id || x.end_ms === null)) &&
    !sheets.some(
      (s: Row) =>
        s.user_id === t.user_id &&
        ['SUBMITTED', 'APPROVED'].includes(s.status) &&
        ((s.start_ms < midnight(t.date) + 1 && s.end_ms > midnight(t.date)) ||
          rawTimes.some(
            (x: Row) => x.task_id === t.id && x.end_ms && s.start_ms < x.end_ms && s.end_ms > x.start_ms,
          )),
    );

  const canSelectTask = (t: Row) =>
    !mutationReason(t) ||
    canApproveTask(t) ||
    (isAdmin && (canApproveHours(t) || canFailTask(t) || canReturnTask(t)));

  const selectableTasks = visibleTasks.filter(canSelectTask);
  const selectedTasks = visibleTasks.filter((t: Row) => selectedIds.includes(t.id));
  const selectedSelectableTasks = selectableTasks.filter((t: Row) => selectedIds.includes(t.id));
  const approvalSelected = selectedTasks.filter(canApproveTask);
  const hoursSelected = selectedTasks.filter(canApproveHours);
  const returnSelected = selectedTasks.filter(canReturnTask);
  const failSelected = selectedTasks.filter(canFailTask);
  const deleteSelected = selectedTasks.filter((t: Row) => !mutationReason(t));

  async function refreshAll() {
    fetchTasks();
    await onChanged();
  }

  async function postJson(endpoint: string, body: unknown) {
    const r = await fetch('/api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? 'Request failed.');
    return j;
  }

  async function approveTasks(rows: Row[]) {
    if (busy || !rows.length || !rows.every(canApproveTask)) return;
    setBusy(true);
    setError('');
    try {
      const res = await postJson('task-status', {
        tasks: rows.map((t) => ({ id: t.id, version: t.version })),
      });
      setNotice(res.message ?? 'Tasks approved.');
      setSelectedIds([]);
      await refreshAll();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function approveSelectedHours() {
    if (!isAdmin || busy || !hoursSelected.length) return;
    const targets = hoursSelected.map((task: Row) => ({
      task_id: task.id,
      signature: task.hours_signature,
    }));
    let confirmed = 0;
    setBusy(true);
    setError('');
    try {
      for (let offset = 0; offset < targets.length; offset += 100) {
        setHoursProgress(`Approving ${confirmed}/${targets.length}…`);
        const res = await postJson('task-hours/bulk', {
          tasks: targets.slice(offset, offset + 100),
        });
        confirmed += res.approved + res.already_approved;
      }
      setNotice(`Hours approved for ${confirmed} task${confirmed === 1 ? '' : 's'}.`);
      setSelectedIds([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setHoursProgress('');
      setBusy(false);
      await refreshAll().catch(() => {});
    }
  }

  async function toggleTaskHours(t: Row, action: 'approve' | 'return') {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await postJson('task-hours', {
        task_id: t.id,
        signature: t.hours_signature,
        action,
      });
      setNotice(res.message ?? (action === 'approve' ? 'Hours approved.' : 'Hours returned.'));
      await refreshAll();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function executeBulkAction(reason: string) {
    if (!bulkAction || busy) return;
    setBusy(true);
    setBulkActionError('');
    try {
      const endpoint = bulkAction.kind === 'fail' ? 'tasks/bulk-fail' : 'tasks/bulk-return';
      const res = await postJson(endpoint, {
        tasks: bulkAction.tasks.map((t) => ({ id: t.id, version: t.version })),
        reason,
      });
      setSelectedIds([]);
      setBulkAction(null);
      setNotice(
        res.message ??
          (bulkAction.kind === 'fail'
            ? `Failed ${bulkAction.tasks.length} tasks.`
            : `Returned ${bulkAction.tasks.length} tasks.`),
      );
      await refreshAll();
    } catch (e) {
      setBulkActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function executeDelete() {
    if (!deleteTargets || busy) return;
    setBusy(true);
    setDeleteError('');
    try {
      const res = await postJson('tasks/bulk-delete', {
        tasks: deleteTargets.map((t) => ({ id: t.id, version: t.version })),
      });
      setSelectedIds([]);
      setDeleteTargets(null);
      setNotice(res.message ?? `Deleted ${deleteTargets.length} tasks.`);
      await refreshAll();
    } catch (e) {
      setDeleteError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card task-card project-task-manager" aria-label="Project task management">
      <div className="card-title">
        <div>
          <h2>
            Project tasks <span className="count-pill">{taskTotal}</span>
          </h2>
          <p>Manage, approve, return, fail, or delete tasks directly in this project.</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="button" onClick={onExport}>
            <Download size={15} />
            Export
          </button>
          <button type="button" className="button" onClick={onMassUpload}>
            <FileSpreadsheet size={15} />
            Mass upload
          </button>
          <button type="button" className="button primary" onClick={onLogTask}>
            <Plus size={15} />
            Log task
          </button>
        </div>
      </div>

      <div className="filter-row" style={{ padding: '0 20px 12px', margin: 0 }}>
        <select
          aria-label="Project task date period"
          value={period}
          onChange={(e) => applyPeriod(e.target.value)}
        >
          <option value="today">Today</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
          <option value="lifetime">Lifetime</option>
          <option value="custom">Custom dates</option>
        </select>
        <div className="date-range">
          <CalendarDays size={15} />
          <input
            aria-label="From date"
            type="date"
            value={from}
            onChange={(e) => {
              setPeriod('custom');
              setTablePage(0);
              setFrom(e.target.value);
            }}
          />
          <span>—</span>
          <input
            aria-label="To date"
            type="date"
            value={to}
            onChange={(e) => {
              setPeriod('custom');
              setTablePage(0);
              setTo(e.target.value);
            }}
          />
        </div>
        <select
          aria-label="Filter by work account"
          value={accountFilter}
          onChange={(e) => {
            setTablePage(0);
            setAccountFilter(e.target.value);
          }}
        >
          <option value="">All accounts</option>
          {accounts.map((a: Row) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {isAdmin && (
          <select
            aria-label="Filter by employee"
            value={employeeFilter}
            onChange={(e) => {
              setTablePage(0);
              setEmployeeFilter(e.target.value);
            }}
          >
            <option value="">All employees</option>
            {users.map((u: Row) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        )}
        <label className="search-box" style={{ marginLeft: 'auto' }}>
          <Search size={15} />
          <input
            placeholder="Search task ID, employee…"
            value={search}
            onChange={(e) => {
              setTablePage(0);
              setSearch(e.target.value);
            }}
          />
        </label>
      </div>

      <div className="status-tabs">
        {['', ...STATUSES].map((s) => (
          <button
            key={s}
            type="button"
            className={statusFilter === s ? 'selected' : ''}
            onClick={() => {
              setTablePage(0);
              setStatusFilter(s);
            }}
          >
            {s === '' ? 'All tasks' : formatTaskQaStatus(s).label}
          </button>
        ))}
      </div>

      <TaskTableControls
        savedFilters={savedFilters}
        onSaveFilter={handleSaveFilter}
        onApplyFilter={handleApplyFilter}
        onDeleteFilter={handleDeleteFilter}
        tablePrefs={tablePrefs}
        onChangeTablePrefs={handleTablePrefsChange}
        fixedProjectId={projectId}
      />

      <div className="bulk-approval task-bulk-actions" role="group" aria-label="Bulk task actions">
        <span>{selectedTasks.length} selected · Current page</span>
        <div className="task-bulk-buttons">
          {isAdmin && (
            <button
              type="button"
              className="button primary"
              disabled={busy || !hoursSelected.length}
              title="Approve eligible working hours in the selection"
              onClick={() => void approveSelectedHours()}
            >
              <Clock3 size={15} />
              {hoursProgress || `Approve hours (${hoursSelected.length})`}
            </button>
          )}
          {(isAdmin ||
            (project?.pay_basis === 'TASK' && project?.employee_approval_enabled === 1)) && (
            <button
              type="button"
              className="button primary"
              disabled={busy || !approvalSelected.length}
              title="Approve eligible task statuses in the selection"
              onClick={() => void approveTasks(approvalSelected)}
            >
              <CheckCheck size={15} />
              Approve tasks ({approvalSelected.length})
            </button>
          )}
          {isAdmin && (
            <>
              <button
                type="button"
                className="button"
                disabled={busy || !returnSelected.length}
                title="Return eligible selected tasks and their linked hours"
                onClick={() => {
                  setBulkActionError('');
                  setBulkAction({ kind: 'return', tasks: returnSelected });
                }}
              >
                <RotateCcw size={15} />
                Return tasks ({returnSelected.length})
              </button>
              <button
                type="button"
                className="button danger-button"
                disabled={busy || !failSelected.length}
                title="Fail eligible selected tasks and move to Task archive"
                onClick={() => {
                  setBulkActionError('');
                  setBulkAction({ kind: 'fail', tasks: failSelected });
                }}
              >
                <Ban size={15} />
                Fail tasks ({failSelected.length})
              </button>
            </>
          )}
          <button
            type="button"
            className="button danger-button"
            disabled={busy || !deleteSelected.length}
            title="Delete eligible tasks in the selection"
            onClick={() => {
              setDeleteError('');
              setDeleteTargets(deleteSelected);
            }}
          >
            <Trash2 size={15} />
            Delete tasks ({deleteSelected.length})
          </button>
          {selectedIds.length > 0 && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setSelectedIds([])}
            >
              Clear selection
            </button>
          )}
        </div>
        <small>
          Select rows once, then choose an action. Counts show eligible selected tasks for each
          action.
        </small>
      </div>

      {notice && (
        <div className="notice quiet" role="status">
          <Check size={15} />
          {notice}
        </div>
      )}
      {error && (
        <div className="notice" role="alert">
          <AlertCircle size={16} />
          {error}
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              setError('');
              fetchTasks();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {loading && <LoadingStatus>Loading project tasks…</LoadingStatus>}

      <div className="task-list-toolbar">
        <label className="task-select-page">
          <input
            type="checkbox"
            aria-label="Select all eligible tasks on this page"
            disabled={busy || !selectableTasks.length}
            checked={
              selectableTasks.length > 0 &&
              selectedSelectableTasks.length === selectableTasks.length
            }
            ref={(el) => {
              if (el) {
                el.indeterminate =
                  selectedSelectableTasks.length > 0 &&
                  selectedSelectableTasks.length < selectableTasks.length;
              }
            }}
            onChange={(e) =>
              setSelectedIds(e.target.checked ? selectableTasks.map((t: Row) => t.id) : [])
            }
          />
          Select page
        </label>
        <label>
          Sort by
          <select
            aria-label="Sort project tasks"
            value={sort}
            onChange={(e) => {
              setTablePage(0);
              setSort(e.target.value);
            }}
          >
            {[
              ['date', 'Date'],
              ['video_id', 'Task ID'],
              ['annotator', 'Annotator'],
              ['account_id', 'Account'],
              ['duration_seconds', 'Video duration'],
              ['spent_seconds', 'Working time'],
              ['status', 'Status'],
            ].map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button"
          aria-label={reverse ? 'Sort ascending' : 'Sort descending'}
          onClick={() => setReverse(!reverse)}
        >
          <ArrowDownUp size={14} />
          {reverse ? 'Descending' : 'Ascending'}
        </button>
      </div>

      <div className="task-entry-list">
        <table
          className={`task-entry-table${tablePrefs.density === 'compact' ? ' is-compact' : ''}`}
          role="table"
          aria-label="Project task entries"
        >
          <thead role="rowgroup">
            <tr role="row">
              <th className="task-select" scope="col" aria-label="Selection" />
              <th scope="col">Task / date (PHT)</th>
              {tablePrefs.columns.assignee && <th scope="col">Annotator / account</th>}
              {tablePrefs.columns.time && <th scope="col">Time</th>}
              {tablePrefs.columns.qaStatus && <th scope="col">QA status</th>}
              {qa.enabled && <th scope="col">QA result</th>}
              {tablePrefs.columns.paymentStatus && <th scope="col">Payment status</th>}
              {tablePrefs.columns.hoursApproval && <th scope="col">Hours approval</th>}
              {tablePrefs.columns.actions && <th scope="col">Actions</th>}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {visibleTasks.map((t: Row) => {
              const payInfo = formatTaskPaymentStatus(t);
              return (
              <tr
                role="row"
                key={t.id}
                className={selectedIds.includes(t.id) ? 'is-selected' : undefined}
              >
                <td
                  role="cell"
                  className="task-select"
                  title={canSelectTask(t) ? 'Select task for bulk actions' : mutationReason(t)}
                >
                  <input
                    type="checkbox"
                    aria-label={'Select task ' + t.video_id}
                    disabled={busy || (!canSelectTask(t) && !selectedIds.includes(t.id))}
                    checked={selectedIds.includes(t.id)}
                    onChange={(e) =>
                      setSelectedIds((ids) =>
                        e.target.checked
                          ? [...new Set([...ids, t.id])]
                          : ids.filter((id) => id !== t.id),
                      )
                    }
                  />
                </td>
                <td role="cell" className="task-identity">
                  <div className="task-entry-date">
                    <CalendarDays size={12} />
                    <time dateTime={t.date}>
                      {shortDate(t.date)}, {t.date.slice(0, 4)} PHT
                    </time>
                  </div>
                  {t.paid_invoice_id ? (
                    <span className="id-link">{t.video_id}</span>
                  ) : (
                    <button
                      type="button"
                      className="id-link"
                      title={mutationReason(t, false)}
                      disabled={busy || !!mutationReason(t, false)}
                      onClick={() => onEditTask(t)}
                    >
                      {t.video_id}
                    </button>
                  )}
                  {t.claim_id && (
                    <ClaimBadge
                      deadline={t.claim_deadline_at}
                      status={t.claim_status}
                      overdue={t.claim_overdue}
                      now={now}
                    />
                  )}
                </td>
                {tablePrefs.columns.assignee && (
                  <td role="cell" className="task-assignee" data-label="Annotator / account">
                    <div className="person-cell">
                      <Avatar name={person(t.user_id)} />
                      <span>{person(t.user_id)}</span>
                    </div>
                    <span className="account-tag">{accountName(t.account_id)}</span>
                  </td>
                )}
                {tablePrefs.columns.time && (
                  <td role="cell" className="task-time" data-label="Time">
                    {t.pay_basis === 'TASK' ? (
                      <span>Per task</span>
                    ) : (
                      <>
                        <div>
                          <span>Video</span>
                          <strong className="tabular">
                            {t.pay_basis === 'VIDEO_HOUR' ? duration(t.duration_seconds) : '—'}
                          </strong>
                        </div>
                        <div>
                          <span>Working</span>
                          <strong className="tabular">{duration(t.spent_seconds)}</strong>
                        </div>
                      </>
                    )}
                  </td>
                )}
                {tablePrefs.columns.qaStatus && (
                  <td role="cell" className="task-review" data-label="QA status">
                    <StatusBadge status={t.status} />
                    {canApproveTask(t) && (
                      <div className="task-status-action">
                        <button
                          type="button"
                          className="button"
                          disabled={busy}
                          aria-label={'Approve task ' + t.video_id}
                          onClick={() => void approveTasks([t])}
                        >
                          <Check size={14} />
                          Approve task
                        </button>
                      </div>
                    )}
                  </td>
                )}
                {qa.enabled && <td role="cell" data-label="QA result">{qa.button(t.id)}</td>}
                {tablePrefs.columns.paymentStatus && (
                  <td role="cell" className="task-payment" data-label="Payment status">
                    <StatusBadge label={payInfo.label} tone={payInfo.tone} title={payInfo.detail} />
                  </td>
                )}
                {tablePrefs.columns.hoursApproval && (
                  <td role="cell" className="task-hours" data-label="Hours approval">
                    {t.paid_invoice_id ? (
                      <span className="paid-lock">Locked</span>
                    ) : (
                      <StatusBadge status={t.hours_status ?? 'PENDING'} />
                    )}
                    {isAdmin &&
                      !t.paid_invoice_id &&
                      t.spent_seconds > 0 &&
                      t.hours_status !== 'RUNNING' && (
                        <div className="task-review-actions">
                          {t.hours_status !== 'APPROVED' && (
                            <button
                              type="button"
                              className="button"
                              disabled={busy}
                              onClick={() => void toggleTaskHours(t, 'approve')}
                            >
                              <Check size={14} />
                              Approve hours
                            </button>
                          )}
                          {t.hours_status !== 'RETURNED' && (
                            <button
                              type="button"
                              className="text-button"
                              disabled={busy}
                              onClick={() => void toggleTaskHours(t, 'return')}
                            >
                              Return hours
                            </button>
                          )}
                        </div>
                      )}
                  </td>
                )}
                {tablePrefs.columns.actions && (
                  <td role="cell" className="task-row-actions" data-label="Actions">
                    {t.paid_invoice_id ? (
                      <span className="paid-lock">
                        <ShieldCheck size={14} />
                        Paid entry · Locked
                      </span>
                    ) : (
                      <div className="task-entry-actions">
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              className="button task-delete-action"
                              title={mutationReason(t, false)}
                              disabled={busy || !canFailTask(t)}
                              onClick={() => {
                                setBulkActionError('');
                                setBulkAction({ kind: 'fail', tasks: [t] });
                              }}
                            >
                              Fail
                            </button>
                            <button
                              type="button"
                              className="button"
                              disabled={busy || !canReturnTask(t)}
                              onClick={() => {
                                setBulkActionError('');
                                setBulkAction({ kind: 'return', tasks: [t] });
                              }}
                            >
                              Return task &amp; hours
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="button"
                          title={mutationReason(t, false)}
                          disabled={busy || !!mutationReason(t, false)}
                          onClick={() => onEditTask(t)}
                        >
                          Edit task
                        </button>
                        <button
                          type="button"
                          className="button task-delete-action"
                          title={mutationReason(t)}
                          disabled={busy || !!mutationReason(t)}
                          aria-label={'Delete task ' + t.video_id}
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTargets([t]);
                          }}
                        >
                          <Trash2 size={14} />
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                )}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!loading && !taskTotal && (
        <div className="empty">
          <ListChecks size={26} />
          <h3>No tasks match these filters.</h3>
          <p>Log a task in this project or adjust the date range and filters.</p>
          <button type="button" className="button" onClick={onLogTask}>
            Log task
          </button>
        </div>
      )}

      <div className="table-footer">
        <span>
          Showing {taskTotal ? tablePage * 25 + 1 : 0}–{Math.min(taskTotal, (tablePage + 1) * 25)}{' '}
          of {taskTotal} entries
        </span>
        <div className="pagination">
          <button
            type="button"
            className="icon-button"
            aria-label="Previous task page"
            disabled={!tablePage}
            onClick={() => setTablePage(tablePage - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span>
            Page {tablePage + 1} of {Math.max(1, Math.ceil(taskTotal / 25))}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="Next task page"
            disabled={(tablePage + 1) * 25 >= taskTotal}
            onClick={() => setTablePage(tablePage + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <span>
          <ShieldCheck size={13} />
          Every change is recorded
        </span>
      </div>

      {bulkAction && (
        <TaskBulkActionDialog
          kind={bulkAction.kind}
          tasks={bulkAction.tasks.map((t) => ({
            id: t.id,
            video_id: t.video_id,
            annotator: person(t.user_id),
          }))}
          busy={busy}
          error={bulkActionError}
          onCancel={() => {
            if (!busy) {
              setBulkAction(null);
              setBulkActionError('');
            }
          }}
          onConfirm={(reason) => void executeBulkAction(reason)}
        />
      )}
      {deleteTargets && (
        <TaskDeleteDialog
          tasks={deleteTargets.map((t) => ({ id: t.id, video_id: t.video_id }))}
          busy={busy}
          error={deleteError}
          onCancel={() => {
            if (!busy) {
              setDeleteTargets(null);
              setDeleteError('');
            }
          }}
          onConfirm={() => void executeDelete()}
        />
      )}
    </section>
  );
}
