'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Ban, RotateCcw, X } from 'lucide-react';

export type TaskBulkActionKind = 'fail' | 'return';

export default function TaskBulkActionDialog({
  kind,
  tasks,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  kind: TaskBulkActionKind;
  tasks: { id: string; video_id: string; annotator?: string }[];
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const isFail = kind === 'fail';
  const count = tasks.length;
  const plural = count === 1 ? '' : 's';

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || (!isFail && !reason.trim())) return;
    onConfirm(reason.trim());
  }

  function handleBackdropMouseDown(e: React.MouseEvent<HTMLDialogElement>) {
    if (busy) return;
    const el = dialog.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    if (!inside) onCancel();
  }

  return (
    <dialog
      ref={dialog}
      className="modal task-bulk-dialog"
      aria-labelledby="bulk-action-title"
      onMouseDown={handleBackdropMouseDown}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className="modal-heading">
        <div>
          <span className="eyebrow">
            {isFail ? 'TASK ARCHIVE ACTION' : 'RETURN WITH HOURS'}
          </span>
          <h2 id="bulk-action-title">
            {isFail
              ? `Fail ${count} task${plural}?`
              : `Return ${count} task${plural} & hours?`}
          </h2>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onCancel}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={handleSubmit}>
        <div className="modal-body">
          <p>
            {isFail
              ? 'Selected tasks will move to each employee’s Task archive, cancel any linked claim, and be excluded from active work and payroll.'
              : 'Selected tasks and their linked working hours will be marked as Returned, and any completed claims will reopen for revision.'}
          </p>
          <ul className="task-bulk-list" aria-label="Selected tasks">
            {tasks.map((t) => (
              <li key={t.id}>
                <b>{t.video_id}</b>
                {t.annotator && <span>{t.annotator}</span>}
              </li>
            ))}
          </ul>
          <label className="field">
            {isFail ? (
              <>
                Failure reason <span className="muted">(optional)</span>
              </>
            ) : (
              'Return reason'
            )}
            <textarea
              rows={3}
              maxLength={2000}
              required={!isFail}
              autoFocus
              disabled={busy}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                isFail
                  ? 'Add context for the employee’s Task archive (optional)…'
                  : 'Explain what needs to be revised (required)…'
              }
            />
          </label>
          <p className="field-hint">
            If any selected task is no longer eligible, none will be changed.
          </p>
          {error && (
            <div role="alert" className="error-inline">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            className={isFail ? 'button danger-button' : 'button primary'}
            disabled={busy || (!isFail && !reason.trim())}
          >
            {isFail ? (
              <Ban size={15} aria-hidden="true" />
            ) : (
              <RotateCcw size={15} aria-hidden="true" />
            )}
            {busy
              ? isFail
                ? 'Failing…'
                : 'Returning…'
              : isFail
                ? `Fail ${count} task${plural}`
                : `Return ${count} task${plural}`}
          </button>
        </div>
      </form>
    </dialog>
  );
}
