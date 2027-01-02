'use client';

import { duration } from '@/lib/core.mjs';

export const claimDate = (ms: number | null) =>
  ms === null
    ? '—'
    : new Date(ms).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila',
        dateStyle: 'medium',
        timeStyle: 'short',
      });

export function ClaimBadge({
  deadline,
  status,
  overdue,
  now,
}: {
  deadline: number;
  status: string;
  overdue: number;
  now: number;
}) {
  const left = deadline - now;
  const completed = status === 'COMPLETED';
  return (
    <span className={'claim-badge ' + (!completed && (overdue || left < 7200000) ? 'claim-urgent' : '')}>
      <b>{completed ? 'Claim submitted' : overdue || left <= 0 ? 'Claim overdue' : 'Claimed'}</b>
      <small>
        {completed
          ? 'Countdown stopped'
          : left > 0
            ? duration(Math.ceil(left / 1000)) + ' remaining'
            : 'Awaiting server expiry review'}{' '}
        · {claimDate(deadline)} PHT (UTC+8)
      </small>
    </span>
  );
}
