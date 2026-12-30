'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clock3,
  ExternalLink,
  Play,
  Plus,
  Square,
  Timer,
} from 'lucide-react';
import { duration } from '@/lib/core.mjs';
import { NAV_PREFS_EVENT, getTimerExpanded, setTimerExpanded } from '@/lib/nav-preferences';
import { formatManilaTime } from '@/lib/status-labels';
import type { Row } from '@/lib/workspace-row';

export default function FloatingTimer({
  active,
  activeProjectName,
  activeTaskLabel,
  now,
  timerProjects,
  rawTasks,
  userId,
  busy,
  inPreview,
  hideTimer,
  weekLocked,
  weekStatusLabel,
  onStartTimer,
  onStopTimer,
  onOpenProject,
  onLogTask,
  onOpenTimesheets,
}: {
  active?: Row | null;
  activeProjectName?: string;
  activeTaskLabel?: string;
  now: number;
  timerProjects: Row[];
  rawTasks: Row[];
  userId: string;
  busy: boolean;
  inPreview: boolean;
  hideTimer: boolean;
  weekLocked: boolean;
  weekStatusLabel?: string;
  onStartTimer: (projectId: string, taskId: string) => void;
  onStopTimer: () => void;
  onOpenProject: (projectId: string) => void;
  onLogTask: (projectId: string) => void;
  onOpenTimesheets: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState('');

  useEffect(() => {
    const sync = () => setExpanded(getTimerExpanded());
    const id = requestAnimationFrame(sync);
    window.addEventListener(NAV_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener(NAV_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const fallbackProjectId =
    selectedProjectId && timerProjects.some((p) => p.id === selectedProjectId)
      ? selectedProjectId
      : String(timerProjects[0]?.id ?? '');

  const eligibleTasks = rawTasks.filter(
    (t) => !t.paid_invoice_id && t.user_id === userId && t.project_id === fallbackProjectId,
  );

  // Always keep a running timer reachable outside More (even if user hid the idle timer).
  if (inPreview) return null;
  if (!active && (hideTimer || timerProjects.length === 0)) return null;

  function toggleExpand() {
    const next = !expanded;
    setExpanded(next);
    setTimerExpanded(next);
  }

  const elapsed = active ? duration((now - Number(active.start_ms)) / 1000) : '';
  const startedLabel = active ? formatManilaTime(Number(active.start_ms)) : '';
  const shortProject = (activeProjectName || 'Active project').split(' – ')[0];

  return (
    <aside
      className={`floating-timer${active ? ' is-running' : ' is-idle'}${expanded ? ' is-expanded' : ' is-compact'}`}
      aria-label={active ? 'Running timer' : 'Timer controls'}
    >
      <div className="floating-timer__bar">
        <span className="floating-timer__symbol" aria-hidden="true">
          <Timer size={17} />
        </span>

        {active ? (
          <div className="floating-timer__info">
            <button
              type="button"
              className="floating-timer__project"
              onClick={() => onOpenProject(String(active.project_id))}
              title={`Open ${activeProjectName || 'project'}`}
            >
              {shortProject}
            </button>
            <strong className="floating-timer__elapsed tabular">{elapsed}</strong>
          </div>
        ) : (
          <div className="floating-timer__info">
            <span className="floating-timer__label">Timer</span>
            <small className="floating-timer__sub">
              {timerProjects.length} eligible {timerProjects.length === 1 ? 'project' : 'projects'}
            </small>
          </div>
        )}

        <div className="floating-timer__actions">
          {active ? (
            <button
              type="button"
              className="button floating-timer__stop"
              disabled={busy}
              onClick={onStopTimer}
              aria-label="Stop timer"
            >
              <Square size={12} aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="button primary floating-timer__start"
              disabled={busy || weekLocked || !fallbackProjectId}
              onClick={() => onStartTimer(fallbackProjectId, selectedTaskId)}
              aria-label="Start timer"
            >
              <Play size={12} aria-hidden="true" />
              <span>Start</span>
            </button>
          )}
          <button
            type="button"
            className="icon-button floating-timer__toggle"
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse timer details' : 'Expand timer details'}
            onClick={toggleExpand}
          >
            {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="floating-timer__details">
          {active ? (
            <>
              <div className="floating-timer__meta">
                <div>
                  <span>Started</span>
                  <strong className="tabular">{startedLabel} (UTC+8)</strong>
                </div>
                {activeTaskLabel && (
                  <div>
                    <span>Linked task</span>
                    <strong>{activeTaskLabel}</strong>
                  </div>
                )}
              </div>
              <div className="floating-timer__quick-links">
                <button
                  type="button"
                  className="button"
                  onClick={() => onLogTask(String(active.project_id))}
                >
                  <Plus size={14} aria-hidden="true" />
                  Log a task
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={() => onOpenProject(String(active.project_id))}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  Project
                </button>
                <button type="button" className="button" onClick={onOpenTimesheets}>
                  <Clock3 size={14} aria-hidden="true" />
                  Timesheets
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="field floating-timer__field">
                Project
                <select
                  value={fallbackProjectId}
                  onChange={(e) => {
                    setSelectedProjectId(e.target.value);
                    setSelectedTaskId('');
                  }}
                >
                  {timerProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {String(p.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field floating-timer__field">
                Link to task (optional)
                <select
                  value={selectedTaskId}
                  onChange={(e) => setSelectedTaskId(e.target.value)}
                >
                  <option value="">Project time · no specific task</option>
                  {eligibleTasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {String(t.video_id)}
                    </option>
                  ))}
                </select>
              </label>
              {weekLocked && (
                <div className="floating-timer__warning" role="alert">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>
                    Current week is {weekStatusLabel || 'locked'}.{' '}
                    <button type="button" className="text-button" onClick={onOpenTimesheets}>
                      Open Timesheets
                    </button>
                  </span>
                </div>
              )}
              <div className="floating-timer__quick-links">
                <button type="button" className="button" onClick={onOpenTimesheets}>
                  <Clock3 size={14} aria-hidden="true" />
                  Timesheets
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={busy || weekLocked || !fallbackProjectId}
                  onClick={() => onStartTimer(fallbackProjectId, selectedTaskId)}
                >
                  <Play size={13} aria-hidden="true" />
                  Start timer
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
