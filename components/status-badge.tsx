'use client';

import { formatTaskQaStatus, type StatusTone } from '@/lib/status-labels';

export default function StatusBadge({
  status,
  label,
  tone,
  title,
  className = '',
}: {
  status?: string | null;
  label?: string;
  tone?: StatusTone;
  title?: string;
  className?: string;
}) {
  const resolved = label && tone ? { label, tone } : formatTaskQaStatus(status);
  const finalLabel = label ?? resolved.label;
  const finalTone = tone ?? resolved.tone;
  return (
    <span
      className={`status-badge status-tone-${finalTone}${className ? ` ${className}` : ''}`}
      title={title}
    >
      <span className="status-badge__dot" aria-hidden="true" />
      {finalLabel}
    </span>
  );
}
