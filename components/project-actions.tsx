'use client';
import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  FolderKanban,
  KeyRound,
  MoreHorizontal,
  Play,
  Plus,
  Square,
  Star,
} from 'lucide-react';
import { platformUrl } from '@/lib/platform-url';
import type { Row } from '@/lib/workspace-row';
import { ProjectWorkAction } from './project-accounts';
import { path } from './zone/shared';

type Props = {
  project: Row;
  reload: () => Promise<void>;
  preview: boolean;
  onLogTask: () => void;
  canTimer?: boolean;
  isTracking?: boolean;
  otherTimerRunning?: boolean;
  activeTimerProjectName?: string;
  activeTimerProjectId?: string;
  activeTimerElapsed?: string;
  busy?: boolean;
  onStartTimer?: () => void;
  onStopTimer?: () => void;
  onOpenActiveTimerProject?: (projectId: string) => void;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  onOpenAccounts?: () => void;
  onOpenGuidelines?: () => void;
  blockedHint?: string;
};

export default function ProjectActions({
  project,
  reload,
  preview,
  onLogTask,
  canTimer = false,
  isTracking = false,
  otherTimerRunning = false,
  activeTimerProjectName,
  activeTimerProjectId,
  activeTimerElapsed,
  busy = false,
  onStartTimer,
  onStopTimer,
  onOpenActiveTimerProject,
  isFavorite = false,
  onToggleFavorite,
  onOpenAccounts,
  onOpenGuidelines,
  blockedHint,
}: Props) {
  const { id, name, work_action: action } = project;
  const url = project.work_enabled === 1 && platformUrl(project.work_url);
  const assistantUrl = project.assistant_enabled === 1 ? platformUrl(project.assistant_url) : '';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const showTimer = canTimer && (onStartTimer || onStopTimer);
  const hasSecondaryItems = true;

  return (
    <div className="project-actions-wrap">
      <div className="project-shortcuts" role="group" aria-label={`Actions for ${name}`}>
        {action ? (
          <ProjectWorkAction
            projectId={id}
            name={name}
            action={action}
            reload={reload}
            preview={preview}
          />
        ) : (
          url && (
            <a
              className="button primary"
              href={preview ? undefined : url}
              aria-disabled={preview || undefined}
              target="_blank"
              rel="noopener noreferrer"
              title="Open the work site in a new tab"
            >
              <ExternalLink size={16} aria-hidden="true" />
              Start Working
            </a>
          )
        )}
        <a className="button" href={path(id)}>
          <FolderKanban size={16} aria-hidden="true" />
          Project Page
        </a>
        <button
          type="button"
          className="button"
          aria-haspopup="dialog"
          disabled={preview}
          onClick={onLogTask}
        >
          <Plus size={16} aria-hidden="true" />
          Log a Task
        </button>
        {showTimer &&
          (isTracking ? (
            <button
              type="button"
              className="button timer-stop-chip project-timer-btn"
              disabled={preview || busy}
              onClick={onStopTimer}
            >
              <Square size={13} aria-hidden="true" />
              Stop Timer
            </button>
          ) : (
            <button
              type="button"
              className="button project-timer-btn"
              disabled={preview || busy || otherTimerRunning}
              onClick={onStartTimer}
            >
              <Play size={13} aria-hidden="true" />
              Start Timer
            </button>
          ))}
        {hasSecondaryItems && (
          <div className="project-more-wrap" ref={menuRef}>
            <button
              type="button"
              className="button project-more-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`More actions for ${name}`}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <MoreHorizontal size={16} aria-hidden="true" />
            </button>
            {menuOpen && (
              <div className="project-actions-menu" role="menu" aria-label={`More options for ${name}`}>
                {onToggleFavorite && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleFavorite();
                      setMenuOpen(false);
                    }}
                  >
                    <Star size={14} fill={isFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
                    <span>{isFavorite ? 'Remove from favorites' : 'Add to favorites'}</span>
                  </button>
                )}
                {assistantUrl && (
                  <a
                    role="menuitem"
                    href={assistantUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                  >
                    <ExternalLink size={14} aria-hidden="true" />
                    <span>AI Assistant</span>
                  </a>
                )}
                {onOpenGuidelines ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenGuidelines();
                      setMenuOpen(false);
                    }}
                  >
                    <BookOpen size={14} aria-hidden="true" />
                    <span>View Guidelines</span>
                  </button>
                ) : (
                  <a role="menuitem" href={path(id, 'guidelines')} onClick={() => setMenuOpen(false)}>
                    <BookOpen size={14} aria-hidden="true" />
                    <span>View Guidelines</span>
                  </a>
                )}
                {onOpenAccounts ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenAccounts();
                      setMenuOpen(false);
                    }}
                  >
                    <KeyRound size={14} aria-hidden="true" />
                    <span>Work Accounts</span>
                  </button>
                ) : (
                  <a role="menuitem" href={path(id, 'accounts')} onClick={() => setMenuOpen(false)}>
                    <KeyRound size={14} aria-hidden="true" />
                    <span>Work Accounts</span>
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {blockedHint && (
        <p className="project-action-hint" role="note">
          {blockedHint}
        </p>
      )}
      {showTimer && otherTimerRunning && !isTracking && (
        <p className="project-action-hint" role="note">
          Timer running on{' '}
          {activeTimerProjectId && onOpenActiveTimerProject ? (
            <button
              type="button"
              className="text-button inline-link-btn"
              onClick={() => onOpenActiveTimerProject(activeTimerProjectId)}
            >
              {activeTimerProjectName || 'another project'}
            </button>
          ) : (
            activeTimerProjectName || 'another project'
          )}
          {activeTimerElapsed ? ` (${activeTimerElapsed})` : ''} — stop it to switch.
          {!preview && !busy && onStopTimer && (
            <>
              {' '}
              <button type="button" className="text-button inline-link-btn" onClick={onStopTimer}>
                Stop timer
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}
