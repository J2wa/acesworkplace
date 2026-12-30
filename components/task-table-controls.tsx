'use client';

import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkPlus, Columns3, RotateCcw, Rows3, X } from 'lucide-react';
import {
  DEFAULT_TASK_TABLE_PREFS,
  type SavedTaskFilter,
  type TaskTableColumnKey,
  type TaskTablePrefs,
} from '@/lib/nav-preferences';

const COLUMN_OPTIONS: Array<{ key: TaskTableColumnKey; label: string }> = [
  { key: 'assignee', label: 'Annotator / Account' },
  { key: 'time', label: 'Time' },
  { key: 'qaStatus', label: 'QA Status' },
  { key: 'paymentStatus', label: 'Payment Status' },
  { key: 'hoursApproval', label: 'Hours Approval' },
  { key: 'actions', label: 'Actions' },
];

export default function TaskTableControls({
  savedFilters,
  onSaveFilter,
  onApplyFilter,
  onDeleteFilter,
  tablePrefs,
  onChangeTablePrefs,
  fixedProjectId,
}: {
  savedFilters: SavedTaskFilter[];
  onSaveFilter: (name: string) => void;
  onApplyFilter: (preset: SavedTaskFilter) => void;
  onDeleteFilter: (id: string) => void;
  tablePrefs: TaskTablePrefs;
  onChangeTablePrefs: (next: TaskTablePrefs) => void;
  fixedProjectId?: string;
}) {
  const [savingOpen, setSavingOpen] = useState(false);
  const [filterName, setFilterName] = useState('');
  const [colsOpen, setColsOpen] = useState(false);
  const colsWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!colsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setColsOpen(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (colsWrapRef.current && !colsWrapRef.current.contains(e.target as Node)) {
        setColsOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [colsOpen]);

  const visiblePresets = fixedProjectId
    ? savedFilters.filter((p) => !p.project || p.project === fixedProjectId)
    : savedFilters;

  const hiddenColCount = COLUMN_OPTIONS.filter((c) => !tablePrefs.columns[c.key]).length;

  function submitSave(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = filterName.trim();
    if (!trimmed) return;
    onSaveFilter(trimmed);
    setFilterName('');
    setSavingOpen(false);
  }

  function toggleColumn(key: TaskTableColumnKey) {
    onChangeTablePrefs({
      ...tablePrefs,
      columns: {
        ...tablePrefs.columns,
        [key]: !tablePrefs.columns[key],
      },
    });
  }

  function resetColumns() {
    onChangeTablePrefs({
      ...tablePrefs,
      columns: { ...DEFAULT_TASK_TABLE_PREFS.columns },
    });
  }

  return (
    <div className="task-controls-bar" role="region" aria-label="Task view controls">
      <div className="saved-filters-strip">
        <span className="saved-filters-label">
          <Bookmark size={14} aria-hidden="true" />
          Saved filters
        </span>
        {visiblePresets.length > 0 ? (
          <div className="saved-filters-pills">
            {visiblePresets.map((preset) => (
              <span key={preset.id} className="saved-filter-chip">
                <button
                  type="button"
                  className="saved-filter-chip__apply"
                  onClick={() => onApplyFilter(preset)}
                  title={`Apply filter "${preset.name}"`}
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  className="saved-filter-chip__remove"
                  aria-label={`Delete saved filter ${preset.name}`}
                  onClick={() => onDeleteFilter(preset.id)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <span className="saved-filters-empty">None saved yet</span>
        )}
        {savingOpen ? (
          <form className="saved-filter-form" onSubmit={submitSave}>
            <input
              type="text"
              aria-label="Filter preset name"
              placeholder="Preset name…"
              maxLength={60}
              value={filterName}
              onChange={(e) => setFilterName(e.target.value)}
              autoFocus
            />
            <button type="submit" className="button primary" disabled={!filterName.trim()}>
              Save
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                setSavingOpen(false);
                setFilterName('');
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="button saved-filter-trigger"
            onClick={() => setSavingOpen(true)}
          >
            <BookmarkPlus size={14} aria-hidden="true" />
            Save filter
          </button>
        )}
      </div>

      <div className="task-view-toggles">
        <div className="columns-popover-wrap" ref={colsWrapRef}>
          <button
            type="button"
            className="button"
            aria-expanded={colsOpen}
            aria-haspopup="dialog"
            onClick={() => setColsOpen((open) => !open)}
          >
            <Columns3 size={14} aria-hidden="true" />
            Columns{hiddenColCount > 0 ? ` (${COLUMN_OPTIONS.length - hiddenColCount}/${COLUMN_OPTIONS.length})` : ''}
          </button>
          {colsOpen && (
            <div
              className="columns-popover"
              role="region"
              aria-label="Customize task columns"
            >
              <div className="columns-popover__head">
                <strong>Visible columns</strong>
                <button type="button" className="text-button" onClick={resetColumns}>
                  <RotateCcw size={12} aria-hidden="true" />
                  Reset defaults
                </button>
              </div>
              <div className="columns-popover__list">
                {COLUMN_OPTIONS.map((col) => (
                  <label key={col.key} className="columns-popover__item">
                    <input
                      type="checkbox"
                      checked={tablePrefs.columns[col.key]}
                      onChange={() => toggleColumn(col.key)}
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="density-toggle" role="group" aria-label="Row spacing">
          <Rows3 size={13} aria-hidden="true" className="density-toggle__icon" />
          <button
            type="button"
            aria-pressed={tablePrefs.density === 'comfortable'}
            className={tablePrefs.density === 'comfortable' ? 'is-active' : undefined}
            onClick={() => onChangeTablePrefs({ ...tablePrefs, density: 'comfortable' })}
          >
            Comfortable
          </button>
          <button
            type="button"
            aria-pressed={tablePrefs.density === 'compact'}
            className={tablePrefs.density === 'compact' ? 'is-active' : undefined}
            onClick={() => onChangeTablePrefs({ ...tablePrefs, density: 'compact' })}
          >
            Compact
          </button>
        </div>
      </div>
    </div>
  );
}
