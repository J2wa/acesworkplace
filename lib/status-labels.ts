export type StatusTone =
  | 'available'
  | 'claimed'
  | 'in-progress'
  | 'pending-review'
  | 'approved'
  | 'returned'
  | 'failed'
  | 'paid'
  | 'archived'
  | 'unpaid';

export type StatusDisplay = {
  label: string;
  tone: StatusTone;
  detail?: string;
};

export function formatTaskQaStatus(raw?: string | null): StatusDisplay {
  const upper = String(raw ?? '').trim().toUpperCase();
  switch (upper) {
    case 'AVAILABLE':
      return { label: 'Available', tone: 'available' };
    case 'CLAIMED':
      return { label: 'Claimed', tone: 'claimed' };
    case 'IN_PROGRESS':
    case 'IN PROGRESS':
    case 'RUNNING':
      return { label: 'In progress', tone: 'in-progress' };
    case 'PENDING':
    case 'PENDING_REVIEW':
    case 'PENDING REVIEW':
      return { label: 'Pending review', tone: 'pending-review' };
    case 'APPROVED':
      return { label: 'Approved', tone: 'approved' };
    case 'RETURNED':
      return { label: 'Returned', tone: 'returned' };
    case 'FAILED':
    case 'REJECTED':
      return { label: 'Failed', tone: 'failed' };
    case 'PAID':
      return { label: 'Paid', tone: 'paid' };
    case 'SKIPPED (NO CHANGES)':
    case 'SKIPPED':
      return { label: 'Skipped (no changes)', tone: 'archived' };
    case 'NO HOURS':
      return { label: 'No hours', tone: 'archived' };
    case 'ARCHIVED':
      return { label: 'Archived', tone: 'archived' };
    case 'CANCELLED':
    case 'CANCELED':
      return { label: 'Cancelled', tone: 'archived' };
    case 'DELETED':
      return { label: 'Deleted', tone: 'archived' };
    case 'INACTIVE':
      return { label: 'Inactive', tone: 'archived' };
    case 'ACTIVE':
      return { label: 'Active', tone: 'approved' };
    case 'DRAFT':
      return { label: 'Draft', tone: 'available' };
    case 'SUBMITTED':
      return { label: 'Submitted', tone: 'claimed' };
    case 'OVERDUE':
      return { label: 'Overdue', tone: 'failed' };
    default: {
      const cleaned = String(raw ?? '').trim();
      if (!cleaned) return { label: 'Draft', tone: 'available' };
      return {
        label: cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase(),
        tone: 'available',
      };
    }
  }
}

export function formatTaskPaymentStatus(task: {
  paid_invoice_id?: unknown;
  status?: string | null;
  pay_basis?: string | null;
  hours_status?: string | null;
}): StatusDisplay {
  const status = String(task.status ?? '').trim().toUpperCase();
  const basis = String(task.pay_basis ?? 'WORKING_HOUR').trim().toUpperCase();
  const hoursStatus = String(task.hours_status ?? '').trim().toUpperCase();

  if (task.paid_invoice_id) {
    return { label: 'Paid', tone: 'paid', detail: 'Included in paid invoice' };
  }
  if (status === 'FAILED' || status === 'SKIPPED (NO CHANGES)') {
    return { label: 'Not billable', tone: 'archived', detail: 'Excluded from payroll' };
  }
  if (status === 'RETURNED') {
    return { label: 'On hold', tone: 'returned', detail: 'Returned for rework' };
  }
  const approvedForPay = basis === 'WORKING_HOUR' ? hoursStatus === 'APPROVED' : status === 'APPROVED';
  if (approvedForPay) {
    return {
      label: 'Approved · Unpaid',
      tone: 'claimed',
      detail: 'Approved and awaiting payment',
    };
  }
  return {
    label: 'Unpaid',
    tone: 'unpaid',
    detail: 'Awaiting approval before payment',
  };
}

export type TimesheetStatusDisplay = StatusDisplay & {
  locked: boolean;
  description: string;
};

export function formatTimesheetStatus(raw?: string | null): TimesheetStatusDisplay {
  const upper = String(raw ?? 'DRAFT').trim().toUpperCase();
  switch (upper) {
    case 'SUBMITTED':
      return {
        label: 'Submitted · Locked',
        tone: 'pending-review',
        locked: true,
        description: 'Submitted for coordinator review. Editing is locked until returned.',
      };
    case 'APPROVED':
      return {
        label: 'Approved · Locked',
        tone: 'approved',
        locked: true,
        description: 'Approved by a coordinator. Entries are locked for payroll.',
      };
    case 'RETURNED':
      return {
        label: 'Returned for edits',
        tone: 'returned',
        locked: false,
        description: 'Returned for corrections. Update entries below and resubmit when ready.',
      };
    default:
      return {
        label: 'Draft (Editable)',
        tone: 'available',
        locked: false,
        description: 'Editable period. Review your entries and submit when your week is complete.',
      };
  }
}

const MANILA_DATE = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const MANILA_SHORT_DATE = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  month: 'short',
  day: 'numeric',
});

const MANILA_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  hour: '2-digit',
  minute: '2-digit',
});

const MANILA_DATE_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatManilaDate(input: string | number, includeYear = true): string {
  const ms = typeof input === 'number' ? input : Date.parse(`${input}T00:00:00+08:00`);
  if (!Number.isFinite(ms)) return String(input);
  return (includeYear ? MANILA_DATE : MANILA_SHORT_DATE).format(new Date(ms));
}

export function formatManilaTime(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  return `${MANILA_TIME.format(new Date(ms))} PHT`;
}

export function formatManilaDateTime(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  return `${MANILA_DATE_TIME.format(new Date(ms))} PHT`;
}

export function formatManilaWeekRange(weekStartDate: string, weekEndDate: string): string {
  const startLabel = formatManilaDate(weekStartDate, weekStartDate.slice(0, 4) !== weekEndDate.slice(0, 4));
  const endLabel = formatManilaDate(weekEndDate, true);
  return `${startLabel} – ${endLabel} (PHT, UTC+8)`;
}

export const MASKED_CURRENCY = '₱••••••';

const PHP_CURRENCY = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
});

export function formatCurrencyMasked(cents: number, hidden: boolean): string {
  if (hidden) return MASKED_CURRENCY;
  return PHP_CURRENCY.format((Number.isFinite(cents) ? cents : 0) / 100);
}

