'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Lock,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { addDays, day, duration, hours, midnight, overlaps, weekStart } from '@/lib/core.mjs';
import {
  formatManilaDate,
  formatManilaTime,
  formatManilaWeekRange,
  formatTimesheetStatus,
} from '@/lib/status-labels';
import type { Row } from '@/lib/workspace-row';
import StatusBadge from './status-badge';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const toManilaInput = (ms: number) => new Date(ms + 28800000).toISOString().slice(0, 16);
const fromManilaInput = (val: string) => Date.parse(`${val}:00+08:00`);

type CorrectionDraft = {
  id?: string;
  project_id: string;
  task_id: string;
  start: string;
  end: string;
  notes: string;
  source?: string;
};

export default function TimesheetsPanel({
  week,
  setWeek,
  timeUser,
  setTimeUser,
  daily,
  setDaily,
  selectedDay,
  setSelectedDay,
  users,
  projects,
  allowedProjects,
  rawTasks,
  rawTimes,
  weekTimes,
  weekSheet,
  sheets,
  user,
  isAdmin,
  busy,
  inPreview,
  active,
  now,
  error,
  externalAddTrigger,
  onClearExternalAddTrigger,
  onSaveTime,
  onDeleteTime,
  onTimesheetAction,
  onOpenReview,
  onExport,
  person,
  personPhoto,
  renderAvatar,
}: {
  week: string;
  setWeek: (w: string) => void;
  timeUser: string;
  setTimeUser: (uid: string) => void;
  daily: boolean;
  setDaily: (d: boolean) => void;
  selectedDay: string;
  setSelectedDay: (d: string) => void;
  users: Row[];
  projects: Row[];
  allowedProjects: Row[];
  rawTasks: Row[];
  rawTimes: Row[];
  weekTimes: Row[];
  weekSheet?: Row;
  sheets: Row[];
  user: Row;
  isAdmin: boolean;
  busy: boolean;
  inPreview: boolean;
  active?: Row | null;
  now: number;
  error: string;
  externalAddTrigger?: number;
  onClearExternalAddTrigger?: () => void;
  onSaveTime: (payload: Row) => Promise<Row | null>;
  onDeleteTime: (row: Row) => void;
  onTimesheetAction: (body: Row) => Promise<Row | null>;
  onOpenReview: (row: { user_id: string; week_start: string }) => void;
  onExport: (weekStartDate: string, weekEndDate: string, selectedUserId: string) => void;
  person: (id: string) => string;
  personPhoto: (id: string) => string | null;
  renderAvatar: (name: string, photo?: string | null, small?: boolean) => React.ReactNode;
}) {
  const weekEnd = addDays(week, 6);
  const selectedUser = timeUser || String(user.id ?? '');
  const statusInfo = formatTimesheetStatus(weekSheet?.status ?? 'DRAFT');
  const locked = statusInfo.locked;
  const todayStr = day();
  const isOwnSheet = selectedUser === user.id;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draft, setDraft] = useState<CorrectionDraft | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [drawerError, setDrawerError] = useState('');
  const [durationMinutesInput, setDurationMinutesInput] = useState('');
  const drawerRef = useRef<HTMLElement>(null);

  const projectById = useMemo(() => {
    const map = new Map<string, Row>();
    for (const p of projects) map.set(String(p.id), p);
    return map;
  }, [projects]);

  const taskById = useMemo(() => {
    const map = new Map<string, Row>();
    for (const t of rawTasks) map.set(String(t.id), t);
    return map;
  }, [rawTasks]);

  const userTimesRaw = useMemo(
    () => rawTimes.filter((t) => String(t.user_id) === selectedUser),
    [rawTimes, selectedUser],
  );

  // Detect any overlapping entries for the selected employee within the displayed week.
  const overlapIds = useMemo(() => {
    const weekStartMs = midnight(week);
    const weekEndMs = midnight(addDays(week, 7));
    const entries = userTimesRaw.filter(
      (t) => Number(t.start_ms) < weekEndMs && Number(t.end_ms ?? now) > weekStartMs,
    );
    const flagged = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        if (overlaps(entries[i], entries[j])) {
          flagged.add(String(entries[i].id));
          flagged.add(String(entries[j].id));
        }
      }
    }
    return flagged;
  }, [userTimesRaw, week, now]);

  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const dateStr = addDays(week, i);
        const totalSeconds = weekTimes
          .filter((t) => t.date === dateStr)
          .reduce((sum, t) => sum + Number(t.seconds ?? 0), 0);
        const hasTasksWithoutHours = rawTasks.some(
          (t) =>
            String(t.user_id) === selectedUser &&
            t.date === dateStr &&
            t.status !== 'FAILED' &&
            t.status !== 'SKIPPED (NO CHANGES)' &&
            Number(t.spent_seconds ?? 0) === 0,
        );
        const isWeekday = i < 5;
        const isPastOrToday = dateStr <= todayStr;
        const isMissing = isWeekday && isPastOrToday && totalSeconds === 0;
        return {
          idx: i,
          label: WEEKDAYS[i],
          date: dateStr,
          totalSeconds,
          isToday: dateStr === todayStr,
          isMissing,
          hasTasksWithoutHours,
        };
      }),
    [week, weekTimes, rawTasks, selectedUser, todayStr],
  );

  const weeklyTotalSeconds = useMemo(
    () => weekTimes.reduce((sum, t) => sum + Number(t.seconds ?? 0), 0),
    [weekTimes],
  );
  const missingWeekdayCount = weekDays.filter((d) => d.isMissing).length;
  const activeDaysCount = weekDays.filter((d) => d.totalSeconds > 0).length;

  // Live overlap preview inside correction drawer.
  const draftOverlap = useMemo(() => {
    if (!draft || !draft.start || !draft.end) return null;
    const s = fromManilaInput(draft.start);
    const e = fromManilaInput(draft.end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
    return (
      userTimesRaw.find(
        (t) => String(t.id) !== draft.id && overlaps({ start_ms: s, end_ms: e }, t),
      ) ?? null
    );
  }, [draft, userTimesRaw]);

  function openNewEntry(forDate?: string) {
    if (inPreview || !isOwnSheet || locked) return;
    const defaultProj = String(allowedProjects[0]?.id ?? '');
    const targetDate = forDate && forDate <= todayStr ? forDate : todayStr;
    const defaultEnd =
      targetDate === todayStr
        ? Math.min(now, midnight(targetDate) + 18 * 3600000)
        : midnight(targetDate) + 10 * 3600000;
    const defaultStart = Math.max(midnight(targetDate), defaultEnd - 3600000);
    setDraft({
      project_id: defaultProj,
      task_id: '',
      start: toManilaInput(defaultStart),
      end: toManilaInput(defaultEnd),
      notes: '',
    });
    setDurationMinutesInput('60');
    setFieldErrors({});
    setDrawerError('');
    setDrawerOpen(true);
  }

  function openEditEntry(entry: Row) {
    if (inPreview || !isOwnSheet || locked || !entry.end_ms) return;
    const linkedTask = entry.task_id ? taskById.get(String(entry.task_id)) : undefined;
    if (entry.paid_invoice_id || linkedTask?.paid_invoice_id) return;
    setDraft({
      id: String(entry.id),
      project_id: String(entry.project_id),
      task_id: String(entry.task_id ?? ''),
      start: toManilaInput(Number(entry.start_ms)),
      end: toManilaInput(Number(entry.end_ms)),
      notes: String(entry.notes ?? ''),
      source: String(entry.source ?? 'manual'),
    });
    const mins = Math.round((Number(entry.end_ms) - Number(entry.start_ms)) / 60000);
    setDurationMinutesInput(mins > 0 ? String(mins) : '');
    setFieldErrors({});
    setDrawerError('');
    setDrawerOpen(true);
  }

  // Open correction drawer when parent page heading "Add time" button is clicked.
  const lastExternalTriggerRef = useRef(externalAddTrigger ?? 0);
  useEffect(() => {
    const nextTrigger = externalAddTrigger ?? 0;
    if (nextTrigger > 0 && nextTrigger !== lastExternalTriggerRef.current) {
      lastExternalTriggerRef.current = nextTrigger;
      const defaultProj = String(allowedProjects[0]?.id ?? '');
      const nowMs = Date.now();
      setDraft({
        project_id: defaultProj,
        task_id: '',
        start: toManilaInput(nowMs - 3600000),
        end: toManilaInput(nowMs),
        notes: '',
      });
      setDurationMinutesInput('60');
      setFieldErrors({});
      setDrawerError('');
      setDrawerOpen(true);
      onClearExternalAddTrigger?.();
    }
  }, [externalAddTrigger, allowedProjects, onClearExternalAddTrigger]);

  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      drawerRef.current?.querySelector<HTMLElement>('select, input, textarea, button')?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        setDrawerOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      if (prev?.isConnected) prev.focus();
    };
  }, [drawerOpen, busy]);

  function openFirstOverlap() {
    const target = weekTimes.find(
      (t) => overlapIds.has(String(t.id)) && t.end_ms && !t.paid_invoice_id,
    );
    if (target) openEditEntry(target);
  }

  async function submitDrawer(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const errs: Record<string, string> = {};
    if (!draft.project_id) errs.project_id = 'Select a project.';
    const startMs = fromManilaInput(draft.start);
    const endMs = fromManilaInput(draft.end);
    if (!Number.isFinite(startMs)) errs.start = 'Enter a valid start date and time (PHT).';
    if (!Number.isFinite(endMs)) errs.end = 'Enter a valid end date and time (PHT).';
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      if (endMs <= startMs) errs.end = 'End time must be after start time.';
      else if (endMs - startMs > 86400000) errs.end = 'Single entry cannot exceed 24 hours.';
      else if (endMs > Date.now() + 60000) errs.end = 'End time cannot be in the future.';
    }
    if (draftOverlap) {
      errs.end = `Overlaps another entry (${formatManilaTime(Number(draftOverlap.start_ms))}–${draftOverlap.end_ms ? formatManilaTime(Number(draftOverlap.end_ms)) : 'running'}).`;
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setDrawerError('Fix the highlighted fields before saving.');
      return;
    }
    setFieldErrors({});
    setDrawerError('');
    const result = await onSaveTime({
      ...(draft.id ? { id: draft.id } : {}),
      project_id: draft.project_id,
      task_id: draft.task_id || null,
      start_ms: startMs,
      end_ms: endMs,
      notes: draft.notes,
    });
    if (result) {
      setDrawerOpen(false);
      setDraft(null);
    } else {
      setDrawerError('Unable to save this time entry. Check the period lock or entry details.');
    }
  }

  const submitBlockedReason = active
    ? `Stop the running timer on ${projectById.get(String(active.project_id))?.name ?? 'your active project'} before submitting.`
    : !weekTimes.length
      ? 'Log at least one working-time entry before submitting.'
      : '';

  const visibleEntries = weekTimes.filter(
    (t) => !daily || t.date === (selectedDay >= week && selectedDay <= weekEnd ? selectedDay : week),
  );

  const submittedSheets = sheets.filter((s) => s.status === 'SUBMITTED');

  const drawerDurationSeconds =
    draft && draft.start && draft.end
      ? Math.max(0, (fromManilaInput(draft.end) - fromManilaInput(draft.start)) / 1000)
      : 0;

  return (
    <div className="timesheets-panel">
      {error && !drawerOpen && (
        <div className="notice error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="timesheet-controls">
        <div className="week-picker">
          <button
            type="button"
            className="icon-button"
            aria-label="Previous week"
            onClick={() => setWeek(addDays(week, -7))}
          >
            <ChevronLeft size={18} />
          </button>
          <b>{formatManilaWeekRange(week, weekEnd)}</b>
          <button
            type="button"
            className="icon-button"
            aria-label="Next week"
            onClick={() => setWeek(addDays(week, 7))}
          >
            <ChevronRight size={18} />
          </button>
          <button type="button" className="text-button" onClick={() => setWeek(weekStart())}>
            This week
          </button>
        </div>

        <div className="heading-actions">
          {isAdmin && (
            <select
              aria-label="Timesheet employee"
              value={selectedUser}
              onChange={(e) => setTimeUser(e.target.value)}
            >
              {users.map((u) => (
                <option value={u.id} key={u.id}>
                  {String(u.name)}
                </option>
              ))}
            </select>
          )}
          {daily && (
            <input
              aria-label="Daily timesheet date"
              type="date"
              min={week}
              max={weekEnd}
              value={selectedDay >= week && selectedDay <= weekEnd ? selectedDay : week}
              onChange={(e) => setSelectedDay(e.target.value)}
            />
          )}
          <div className="segmented" role="group" aria-label="Timesheet view">
            <button
              type="button"
              className={!daily ? 'selected' : ''}
              aria-pressed={!daily}
              onClick={() => setDaily(false)}
            >
              Week
            </button>
            <button
              type="button"
              className={daily ? 'selected' : ''}
              aria-pressed={daily}
              onClick={() => setDaily(true)}
            >
              Day
            </button>
          </div>
        </div>
      </div>

      <section
        className={`ts-status-banner ts-status-banner--${statusInfo.tone}`}
        aria-label="Timesheet period status"
      >
        <div className="ts-status-banner__head">
          <div>
            <h2>{person(selectedUser)}’s timesheet</h2>
            <p>
              Monday–Sunday · Manila time (PHT, UTC+8) — {statusInfo.description}
            </p>
          </div>
          <div className="ts-status-banner__metrics">
            <div className="ts-metric">
              <span>Weekly total</span>
              <strong className="tabular">
                {hours(weeklyTotalSeconds)}
                <small> hrs</small>
              </strong>
            </div>
            <div className="ts-metric">
              <span>Days logged</span>
              <strong className="tabular">{activeDaysCount}/7</strong>
            </div>
            <StatusBadge
              label={statusInfo.label}
              tone={statusInfo.tone}
              className="ts-period-badge"
            />
          </div>
        </div>

        {locked && (
          <p className="ts-lock-note">
            <Lock size={14} aria-hidden="true" />
            <span>
              This period is locked ({statusInfo.label}). Contact an administrator if an entry needs
              correction.
            </span>
          </p>
        )}

        {weekSheet?.comment && (
          <div className="ts-comment-callout" role="note">
            <AlertCircle size={15} aria-hidden="true" />
            <div>
              <strong>Coordinator note</strong>
              <p>{String(weekSheet.comment)}</p>
            </div>
          </div>
        )}
      </section>

      {overlapIds.size > 0 && (
        <div className="ts-alert-banner ts-alert-banner--overlap" role="alert">
          <AlertTriangle size={17} aria-hidden="true" />
          <div>
            <strong>
              {overlapIds.size} overlapping time {overlapIds.size === 1 ? 'entry' : 'entries'}{' '}
              detected
            </strong>
            <p>Two or more entries cover the same Manila time window. Review and adjust them.</p>
          </div>
          {isOwnSheet && !locked && !inPreview && (
            <button type="button" className="button" onClick={openFirstOverlap}>
              Fix overlap
            </button>
          )}
        </div>
      )}

      {missingWeekdayCount > 0 && !locked && (
        <div className="ts-alert-banner ts-alert-banner--missing" role="status">
          <CalendarPlus size={16} aria-hidden="true" />
          <div>
            <strong>
              {missingWeekdayCount} {missingWeekdayCount === 1 ? 'weekday has' : 'weekdays have'} no
              time logged
            </strong>
            <p>
              {isOwnSheet && !inPreview
                ? 'Select a flagged day below to add a missing entry.'
                : 'Days marked Missing have 0 hours recorded so far this week.'}
            </p>
          </div>
        </div>
      )}

      <section className="card ts-calendar-card" aria-label="Weekly timesheet calendar">
        {/* Compact mobile daily summary strip */}
        <div className="ts-mobile-days" aria-label="Daily totals (PHT)">
          {weekDays.map((d) => {
            const canAdd = isOwnSheet && !locked && !inPreview && d.date <= todayStr;
            return (
              <div
                key={d.date}
                className={`ts-mobile-day${d.isToday ? ' is-today' : ''}${d.isMissing ? ' is-missing' : ''}`}
              >
                <span className="ts-mobile-day__name">
                  {d.label} {d.date.slice(8)}
                </span>
                <strong className="tabular">{d.totalSeconds ? `${hours(d.totalSeconds)}h` : '0h'}</strong>
                {d.isMissing &&
                  (canAdd ? (
                    <button
                      type="button"
                      className="ts-missing-flag"
                      aria-label={`Add missing time for ${d.label} ${formatManilaDate(d.date, false)}`}
                      onClick={() => openNewEntry(d.date)}
                    >
                      + Missing
                    </button>
                  ) : (
                    <span className="ts-missing-flag">Missing</span>
                  ))}
              </div>
            );
          })}
        </div>

        <div className="table-scroll">
          <table className="ts-calendar-table">
            <thead>
              <tr>
                <th>Project</th>
                {weekDays.map((d) => (
                  <th
                    key={d.date}
                    className={`${d.isToday ? 'is-today' : ''}${d.isMissing ? ' is-missing' : ''}`}
                  >
                    <span>{d.label}</span>
                    <small className="cell-sub">{formatManilaDate(d.date, false)}</small>
                    {d.isToday && <span className="ts-today-tag">Today</span>}
                  </th>
                ))}
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => {
                const projTotal = weekTimes
                  .filter((t) => t.project_id === p.id)
                  .reduce((sum, t) => sum + Number(t.seconds ?? 0), 0);
                return (
                  <tr key={p.id}>
                    <td>
                      <b>{String(p.name).split(' – ')[0]}</b>
                      {String(p.name).includes(' – ') && (
                        <small className="cell-sub">{String(p.name).split(' – ')[1]}</small>
                      )}
                    </td>
                    {weekDays.map((d) => {
                      const total = weekTimes
                        .filter((t) => t.project_id === p.id && t.date === d.date)
                        .reduce((sum, t) => sum + Number(t.seconds ?? 0), 0);
                      return (
                        <td key={d.date} className="tabular">
                          {total ? `${hours(total)}h` : '—'}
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
            <tfoot>
              <tr className="ts-daily-totals-row">
                <th scope="row">Daily totals (PHT)</th>
                {weekDays.map((d) => {
                  const canAdd = isOwnSheet && !locked && !inPreview && d.date <= todayStr;
                  return (
                    <td
                      key={d.date}
                      className={`tabular${d.isMissing ? ' is-missing' : ''}${d.isToday ? ' is-today' : ''}`}
                    >
                      <strong>{d.totalSeconds ? `${hours(d.totalSeconds)}h` : '0h'}</strong>
                      {d.isMissing && (
                        <div>
                          {canAdd ? (
                            <button
                              type="button"
                              className="ts-missing-flag"
                              onClick={() => openNewEntry(d.date)}
                              aria-label={`Add missing time for ${d.label} ${formatManilaDate(d.date, false)}`}
                            >
                              Missing · Add
                            </button>
                          ) : (
                            <span className="ts-missing-flag">
                              {d.hasTasksWithoutHours ? 'Missing (tasks logged)' : 'Missing'}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                  );
                })}
                <td className="tabular">
                  <strong>{hours(weeklyTotalSeconds)}h</strong>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="table-footer ts-period-footer">
          <span>
            {locked
              ? `Locked (${statusInfo.label}).`
              : submitBlockedReason || 'Review your daily totals, then submit your week for approval.'}
          </span>
          <div className="heading-actions">
            {isOwnSheet && !locked && (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={inPreview || busy}
                  onClick={() => openNewEntry()}
                >
                  <Plus size={14} aria-hidden="true" />
                  Add entry
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={inPreview || busy || Boolean(submitBlockedReason)}
                  title={
                    inPreview
                      ? 'Employee Preview is read-only. Click Return to Admin to make changes.'
                      : submitBlockedReason || undefined
                  }
                  onClick={() => void onTimesheetAction({ week_start: week, action: 'submit' })}
                >
                  Submit week
                  <ArrowRight size={15} />
                </button>
              </>
            )}
            {isAdmin && weekSheet && weekSheet.status === 'SUBMITTED' && (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => onOpenReview({ user_id: selectedUser, week_start: week })}
                >
                  Send back
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void onTimesheetAction({
                      user_id: selectedUser,
                      week_start: week,
                      action: 'approve',
                    })
                  }
                >
                  <Check size={15} />
                  Approve
                </button>
              </>
            )}
            {isAdmin && weekSheet?.status === 'APPROVED' && (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => onOpenReview({ user_id: selectedUser, week_start: week })}
              >
                Return for correction
              </button>
            )}
          </div>
        </div>
      </section>

      <div className="section-heading">
        <h2>{daily ? 'Daily time entries (PHT, UTC+8)' : 'Time entries this week (PHT, UTC+8)'}</h2>
        <button
          type="button"
          className="text-button"
          onClick={() => onExport(week, weekEnd, selectedUser)}
        >
          Export timesheet
          <Download size={15} />
        </button>
      </div>

      <section className="card ts-entries-card">
        <div className="table-scroll">
          <table className="ts-entries-table" aria-label="Time entries">
            <thead>
              <tr>
                <th>Date (PHT)</th>
                <th>Project / task</th>
                <th>Start (PHT)</th>
                <th>End (PHT)</th>
                <th>Working time</th>
                <th>Source</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map((t, i) => {
                const entryId = String(t.id);
                const linkedTask = t.task_id ? taskById.get(String(t.task_id)) : undefined;
                const isPaidLocked = Boolean(t.paid_invoice_id || linkedTask?.paid_invoice_id);
                const isOverlap = overlapIds.has(entryId);
                const isRunning = !t.end_ms;
                const canEdit = isOwnSheet && !isRunning && !locked && !isPaidLocked && !inPreview;
                const canDelete = (isAdmin || t.user_id === user.id) && !isRunning && !locked && !isPaidLocked && !inPreview;
                const dayStartMs = Math.max(Number(t.start_ms), midnight(String(t.date)));
                const dayEndMs = t.end_ms
                  ? Math.min(Number(t.end_ms), midnight(addDays(String(t.date), 1)))
                  : null;
                return (
                  <tr
                    key={`${entryId}-${i}`}
                    className={isOverlap ? 'is-overlap' : undefined}
                  >
                    <td data-label="Date (PHT)">{formatManilaDate(String(t.date), false)}</td>
                    <td data-label="Project / task">
                      <b>{String(projectById.get(String(t.project_id))?.name ?? 'Project').split(' – ')[0]}</b>
                      <small className="cell-sub">
                        {linkedTask?.video_id ?? 'Project time'}
                      </small>
                    </td>
                    <td data-label="Start (PHT)" className="tabular">
                      {formatManilaTime(dayStartMs)}
                    </td>
                    <td data-label="End (PHT)" className="tabular">
                      {dayEndMs ? formatManilaTime(dayEndMs) : 'Running'}
                    </td>
                    <td data-label="Working time" className="tabular">
                      {duration(Number(t.seconds ?? 0))}
                    </td>
                    <td data-label="Source">
                      <span className="account-tag">{String(t.source ?? 'manual')}</span>
                    </td>
                    <td data-label="Status">
                      {isOverlap ? (
                        <StatusBadge label="Overlap" tone="returned" title="Overlaps another entry" />
                      ) : isPaidLocked ? (
                        <StatusBadge label="Paid · Locked" tone="paid" />
                      ) : isRunning ? (
                        <StatusBadge label="In progress" tone="in-progress" />
                      ) : locked ? (
                        <StatusBadge label="Period locked" tone="archived" />
                      ) : (
                        <StatusBadge label="Editable" tone="available" />
                      )}
                    </td>
                    <td data-label="Actions" className="ts-row-actions">
                      {canEdit && (
                        <button
                          type="button"
                          className="button"
                          disabled={busy}
                          onClick={() => openEditEntry(t)}
                        >
                          <Pencil size={13} aria-hidden="true" />
                          Edit
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          className="icon-button"
                          disabled={busy}
                          aria-label={`Delete time entry ${formatManilaDate(String(t.date), false)}`}
                          onClick={() => onDeleteTime(t)}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                      {!canEdit && !canDelete && (
                        <span className="muted" style={{ fontSize: 12 }}>
                          {isRunning ? 'Stop timer first' : isPaidLocked || locked ? 'Locked' : 'Read-only'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!visibleEntries.length && (
          <div className="empty">
            <Clock3 size={24} />
            <h3>{daily ? 'No hours logged on this day.' : 'No hours logged this week.'}</h3>
            <p>Start a timer or add a manual entry using Manila time (PHT, UTC+8).</p>
            {isOwnSheet && !locked && !inPreview && (
              <button type="button" className="button" onClick={() => openNewEntry(daily ? selectedDay : undefined)}>
                <Plus size={14} aria-hidden="true" />
                Add time entry
              </button>
            )}
          </div>
        )}
      </section>

      {isAdmin && (
        <>
          <div className="section-heading">
            <h2>Timesheet review queue</h2>
          </div>
          <section className="card review-list">
            {submittedSheets.map((s) => (
              <div key={s.id}>
                <div className="person-cell">
                  {renderAvatar(person(String(s.user_id)), personPhoto(String(s.user_id)), false)}
                  <span>
                    <b>{person(String(s.user_id))}</b>
                    <small className="cell-sub">
                      Week of {formatManilaDate(String(s.week_start))} (PHT)
                    </small>
                  </span>
                </div>
                <StatusBadge label="Submitted · Locked" tone="pending-review" />
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    setTimeUser(String(s.user_id));
                    setWeek(String(s.week_start));
                  }}
                >
                  Review
                  <ArrowRight size={15} />
                </button>
              </div>
            ))}
            {!submittedSheets.length && (
              <div className="empty compact">
                <CheckCheck />
                <p>You’re all caught up. Submitted timesheets will appear here.</p>
              </div>
            )}
          </section>
        </>
      )}

      {drawerOpen && draft && (
        <div
          className="ts-drawer-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setDrawerOpen(false);
          }}
        >
          <aside
            ref={drawerRef}
            className="ts-correction-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ts-correction-title"
          >
            <div className="ts-drawer-head">
              <div>
                <span className="eyebrow">TIMESHEET CORRECTION · PHT (UTC+8)</span>
                <h2 id="ts-correction-title">
                  {draft.id ? 'Edit time entry' : 'Add working time'}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close correction panel"
                disabled={busy}
                onClick={() => setDrawerOpen(false)}
              >
                <X size={20} />
              </button>
            </div>

            <form className="ts-drawer-form" onSubmit={submitDrawer}>
              <div className="ts-drawer-body">
                {draft.source === 'task' && (
                  <div className="notice quiet" role="note">
                    <Clock3 size={15} aria-hidden="true" />
                    <span>
                      Auto-allocated from task minutes — adjust start/end times below if needed.
                    </span>
                  </div>
                )}

                <label className={`field${fieldErrors.project_id ? ' has-error' : ''}`}>
                  Project
                  <select
                    value={draft.project_id}
                    aria-invalid={Boolean(fieldErrors.project_id)}
                    onChange={(e) => {
                      setDraft({ ...draft, project_id: e.target.value, task_id: '' });
                      setFieldErrors((prev) => ({ ...prev, project_id: '' }));
                    }}
                    required
                  >
                    <option value="">Select project</option>
                    {allowedProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {String(p.name)}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.project_id && (
                    <span className="field-error" role="alert">
                      {fieldErrors.project_id}
                    </span>
                  )}
                </label>

                <label className="field">
                  Link to task (optional)
                  <select
                    value={draft.task_id}
                    onChange={(e) => setDraft({ ...draft, task_id: e.target.value })}
                  >
                    <option value="">Project time · no specific task</option>
                    {rawTasks
                      .filter(
                        (t) =>
                          !t.paid_invoice_id &&
                          String(t.user_id) === selectedUser &&
                          String(t.project_id) === draft.project_id,
                      )
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {String(t.video_id)}
                        </option>
                      ))}
                  </select>
                </label>

                <div className="form-grid">
                  <label className={`field${fieldErrors.start ? ' has-error' : ''}`}>
                    Start · PHT (UTC+8)
                    <input
                      type="datetime-local"
                      value={draft.start}
                      aria-invalid={Boolean(fieldErrors.start)}
                      required
                      onChange={(e) => {
                        setDraft({ ...draft, start: e.target.value });
                        setFieldErrors((prev) => ({ ...prev, start: '' }));
                      }}
                    />
                    {fieldErrors.start && (
                      <span className="field-error" role="alert">
                        {fieldErrors.start}
                      </span>
                    )}
                  </label>
                  <label className={`field${fieldErrors.end ? ' has-error' : ''}`}>
                    End · PHT (UTC+8)
                    <input
                      type="datetime-local"
                      value={draft.end}
                      aria-invalid={Boolean(fieldErrors.end)}
                      required
                      onChange={(e) => {
                        setDraft({ ...draft, end: e.target.value });
                        setFieldErrors((prev) => ({ ...prev, end: '' }));
                      }}
                    />
                    {fieldErrors.end && (
                      <span className="field-error" role="alert">
                        {fieldErrors.end}
                      </span>
                    )}
                  </label>
                </div>

                <label className="field">
                  Set duration from start (minutes)
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    placeholder="e.g. 60"
                    value={durationMinutesInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDurationMinutesInput(val);
                      const mins = Number(val);
                      if (mins > 0 && mins <= 1440 && draft.start) {
                        const s = fromManilaInput(draft.start);
                        if (Number.isFinite(s)) {
                          setDraft({ ...draft, end: toManilaInput(s + mins * 60000) });
                          setFieldErrors((prev) => ({ ...prev, end: '' }));
                        }
                      }
                    }}
                  />
                  {drawerDurationSeconds > 0 && (
                    <small className="field-hint tabular">
                      Calculated duration: {duration(drawerDurationSeconds)}
                    </small>
                  )}
                </label>

                {draftOverlap && (
                  <div className="ts-alert-banner ts-alert-banner--overlap" role="alert">
                    <AlertTriangle size={15} aria-hidden="true" />
                    <span>
                      Overlaps existing entry (
                      {formatManilaTime(Number(draftOverlap.start_ms))}–
                      {draftOverlap.end_ms ? formatManilaTime(Number(draftOverlap.end_ms)) : 'running'}
                      ). Adjust the start or end time to resolve it.
                    </span>
                  </div>
                )}

                <label className="field">
                  Notes <span className="muted">(optional)</span>
                  <textarea
                    rows={3}
                    value={draft.notes}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                    placeholder="Explain the correction or context…"
                  />
                </label>

                {drawerError && (
                  <div className="error-inline" role="alert">
                    <AlertCircle size={15} aria-hidden="true" />
                    {drawerError}
                  </div>
                )}
              </div>

              <div className="ts-drawer-footer">
                {draft.id && (
                  <button
                    type="button"
                    className="button danger-button"
                    disabled={busy}
                    onClick={() => {
                      const existing = userTimesRaw.find((t) => String(t.id) === draft.id);
                      if (existing) {
                        setDrawerOpen(false);
                        onDeleteTime(existing);
                      }
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Delete
                  </button>
                )}
                <div className="ts-drawer-footer__right">
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => setDrawerOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="button primary"
                    disabled={busy || Boolean(draftOverlap)}
                  >
                    {busy ? 'Saving…' : draft.id ? 'Save changes' : 'Add time entry'}
                  </button>
                </div>
              </div>
            </form>
          </aside>
        </div>
      )}
    </div>
  );
}
