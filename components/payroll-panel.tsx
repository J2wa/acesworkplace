'use client';
import { InvoiceProof, PaymentFile, PayoutProfile, uploadProof } from './payment-details';
import PayrollPayModal, { type PayRowTarget } from './payroll-pay-modal';
import LoadingStatus from './loading-status';
import DownloadButton from './download-button';
import StatusBadge from './status-badge';
import HelpTip from './help-tip';
import { useEffect, useMemo, useRef, useState } from 'react';
import RecordDeletion from './record-deletion';
import {
  AlertCircle,
  CalendarDays,
  CheckCheck,
  Clock3,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { day, payrollRows, PAY_BASES } from '@/lib/core.mjs';
import { payableWork, earningsTotals } from '@/lib/payroll-core.mjs';
import {
  NAV_PREFS_EVENT,
  getHideFinancialAmounts,
  toggleHideFinancialAmounts,
} from '@/lib/nav-preferences';
import { formatCurrencyMasked, formatManilaDateTime } from '@/lib/status-labels';
import type { Row } from '@/lib/workspace-row';

const UNIT_SHORT: Record<string, string> = {
  TASK: 'task',
  VIDEO_HOUR: 'video hr',
  WORKING_HOUR: 'working hr',
};

const EMAIL_BADGE: Record<string, { label: string; tone: string }> = {
  sent: { label: 'Sent', tone: 'active' },
  mock_sent: { label: 'Sent (Mock)', tone: 'active' },
  pending: { label: 'Pending', tone: 'pending' },
  failed: { label: 'Failed', tone: 'returned' },
};

function buildRecentMonths(endMonth: string, count = 6): string[] {
  const match = /^(\d{4})-(\d{2})$/.exec(endMonth);
  const year = match ? Number(match[1]) : Number(day().slice(0, 4));
  const mon = match ? Number(match[2]) : Number(day().slice(5, 7));
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(year, mon - 1 - i, 1));
    result.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

function monthShortLabel(ym: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15));
  return d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
}

function formatRateRange(rates: number[], basis: string, fmt: (cents: number) => string): string {
  const unit = UNIT_SHORT[basis] ?? 'unit';
  if (!rates.length) return '—';
  const sorted = [...rates].sort((a, b) => a - b);
  if (sorted.length === 1) return `${fmt(sorted[0])} / ${unit}`;
  return `${fmt(sorted[0])}–${fmt(sorted[sorted.length - 1])} / ${unit}`;
}

export default function PayrollPanel({
  data,
  filters,
  period = 'custom',
  isAdmin,
  isLive,
  readOnly = false,
  onReload,
  onNotice,
  onGoProfilePayment,
}: {
  data: Row;
  filters: Row;
  period?: string;
  isAdmin: boolean;
  isLive: boolean;
  readOnly?: boolean;
  onReload: () => Promise<void>;
  onNotice: (message: string) => void;
  onGoProfilePayment?: () => void;
}) {
  const [showDeleted, setShowDeleted] = useState(false);
  const [month, setMonth] = useState(day().slice(0, 7));
  const [hideAmounts, setHideAmounts] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null),
    [detail, setDetail] = useState<Row | null>(null);
  const [reference, setReference] = useState(''),
    [notes, setNotes] = useState(''),
    [error, setError] = useState(''),
    [payError, setPayError] = useState(''),
    [busy, setBusy] = useState(false),
    [invoiceBusy, setInvoiceBusy] = useState<string | null>(null);
  const [proofs, setProofs] = useState<Record<string, File | undefined>>({});
  const [payoutUser, setPayoutUser] = useState('');
  const [rowPayTarget, setRowPayTarget] = useState<PayRowTarget | null>(null);
  const [emailInvoiceId, setEmailInvoiceId] = useState<string | null>(null);

  const dialog = useRef<HTMLDialogElement>(null),
    inFlight = useRef(false),
    requestId = useRef('');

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

  const fmt = (cents: number) => formatCurrencyMasked(cents, hideAmounts);

  const earned = useMemo(() => earningsTotals(data, month, filters.employee), [data, month, filters.employee]);
  const selectedPay = useMemo(() => payableWork(data, filters), [data, filters]);
  const entries = useMemo(() => payrollRows(data, filters), [data, filters]);

  const periodBreakdown = useMemo(() => {
    let paidCents = 0;
    let approvedUnpaidCents = 0;
    let pendingCents = 0;
    let paidCount = 0;
    let approvedUnpaidCount = 0;
    let pendingCount = 0;
    for (const entry of entries) {
      if (entry.paid_invoice_id) {
        paidCents += entry.cents;
        paidCount += 1;
      } else if (entry.approved_cents > 0) {
        approvedUnpaidCents += entry.approved_cents;
        approvedUnpaidCount += 1;
      } else {
        pendingCents += entry.cents;
        pendingCount += 1;
      }
    }
    const estimatedCents = pendingCents + approvedUnpaidCents + paidCents;
    return {
      estimatedCents,
      pendingCents,
      approvedUnpaidCents,
      paidCents,
      totalCount: entries.length,
      pendingCount,
      approvedUnpaidCount,
      paidCount,
    };
  }, [entries]);

  const invoices = useMemo(
    () =>
      (data.invoices ?? []).filter(
        (invoice: Row) =>
          (!invoice.deleted_at || (isAdmin && showDeleted)) &&
          (!filters.employee || invoice.user_id === filters.employee),
      ),
    [data.invoices, isAdmin, showDeleted, filters.employee],
  );

  const activeInvoices = useMemo(
    () =>
      (data.invoices ?? [])
        .filter((inv: Row) => !inv.deleted_at && (!filters.employee || inv.user_id === filters.employee))
        .sort((a: Row, b: Row) => Number(b.paid_at ?? 0) - Number(a.paid_at ?? 0)),
    [data.invoices, filters.employee],
  );

  const payoutStatusByUser = useMemo(
    () =>
      (data.payout_status_by_user ?? {}) as Record<
        string,
        { complete: boolean; missingFields: string[]; missingLabels: string[] }
      >,
    [data.payout_status_by_user],
  );
  const contributorProfileCompletion = data.profile_completion as
    | { complete: boolean; missingFields: string[]; missingLabels: string[] }
    | undefined;

  const periodType: 'weekly' | 'monthly' | 'custom' =
    period === 'week' ? 'weekly' : period === 'month' ? 'monthly' : 'custom';

  const grouped = useMemo(() => {
    const groups = new Map<string, Row>();
    for (const entry of entries) {
      const key = [entry.user_id, entry.project_id, entry.pay_basis].join(':');
      if (!groups.has(key)) {
        groups.set(key, {
          ...entry,
          units: 0,
          estimated: 0,
          pending: 0,
          approved: 0,
          paid: 0,
          ratesSet: new Set<number>(),
        });
      }
      const group = groups.get(key)!;
      group.units += entry.units;
      group.estimated += entry.cents;
      group.ratesSet.add(Number(entry.rate_cents ?? 0));
      if (entry.paid_invoice_id) group.paid += entry.cents;
      else if (entry.approved_cents > 0) group.approved += entry.approved_cents;
      else group.pending += entry.cents;
    }
    return [...groups.values()].map((group): Row => {
      const rowFilters = {
        ...filters,
        employee: group.user_id,
        project: group.project_id,
        pay_basis: group.pay_basis,
      };
      const eligiblePay = payableWork(data, rowFilters);
      const rates = [...(group.ratesSet as Set<number>)].sort((a, b) => a - b);
      return { ...group, rates, eligible_cents: eligiblePay.total_cents };
    });
  }, [entries, data, filters]);

  const missingPayoutUsersCount = useMemo(() => {
    if (!isAdmin) return 0;
    const seen = new Set<string>();
    for (const group of grouped) {
      if (group.approved > 0) {
        const uid = String(group.user_id);
        const status = payoutStatusByUser[uid];
        if (status && !status.complete) seen.add(uid);
      }
    }
    return seen.size;
  }, [isAdmin, grouped, payoutStatusByUser]);

  const monthlySeries = useMemo(() => {
    const months = buildRecentMonths(month, 6);
    const deletedInvoices = new Set((data.invoices ?? []).filter((i: Row) => i.deleted_at).map((i: Row) => i.id));
    const scopedRows = payrollRows(data, {
      ...(filters.employee ? { employee: filters.employee } : {}),
      ...(filters.project ? { project: filters.project } : {}),
    });
    const invoiceItems = (data.invoice_items ?? []).filter(
      (line: Row) =>
        !deletedInvoices.has(line.invoice_id) &&
        (!filters.employee || line.user_id === filters.employee) &&
        (!filters.project || line.project_id === filters.project),
    );
    const buckets = months.map((m) => {
      let paid = 0;
      let approvedUnpaid = 0;
      let pending = 0;
      for (const item of invoiceItems) {
        if (String(item.work_date ?? '').startsWith(m)) paid += Number(item.amount_cents ?? 0);
      }
      for (const row of scopedRows) {
        if (row.paid_invoice_id || !String(row.date ?? '').startsWith(m)) continue;
        if (row.approved_cents > 0) approvedUnpaid += Number(row.approved_cents ?? 0);
        else pending += Number(row.cents ?? 0);
      }
      return { month: m, label: monthShortLabel(m), paid, approvedUnpaid, pending, total: paid + approvedUnpaid + pending };
    });
    const maxTotal = Math.max(1, ...buckets.map((b) => b.total));
    return { buckets, maxTotal };
  }, [month, data, filters.employee, filters.project]);

  useEffect(() => {
    if (preview && !dialog.current?.open) dialog.current?.showModal();
    if (!preview && dialog.current?.open) dialog.current?.close();
  }, [preview]);

  async function openPreview() {
    if (inFlight.current || readOnly) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setPayError('');
    try {
      const selection = { ...filters };
      if (!selection.from) delete selection.from;
      if (!selection.to) delete selection.to;
      if (!selection.account) delete selection.account;
      if (!selection.status) delete selection.status;
      if (!selection.employee) delete selection.employee;
      if (!selection.project) delete selection.project;
      const response = await fetch('/api/payroll/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: selection }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!result.total_cents) throw new Error('No unpaid approved work is available in this selection.');
      requestId.current = crypto.randomUUID();
      setPayoutUser('');
      setProofs({});
      setPreview({ ...result, filters: selection });
    } catch (failure) {
      setError((failure as Error).message ?? 'Unable to prepare payment.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function pay() {
    if (inFlight.current || !preview || readOnly) return;
    const invalidFile = dialog.current?.querySelector<HTMLInputElement>('input[type=file]:invalid');
    if (invalidFile) {
      invalidFile.closest('details')?.setAttribute('open', '');
      invalidFile.reportValidity();
      setPayError('Replace or clear the invalid receipt before confirming payment.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setPayError('');
    try {
      const response = await fetch('/api/payroll/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filters: preview.filters,
          signature: preview.signature,
          request_id: requestId.current,
          reference,
          notes,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setPayError(result.error ?? 'Unable to record payment.');
        return;
      }
      const missing: string[] = [];
      for (const invoice of result.invoices) {
        const file = proofs[invoice.user_id];
        if (file) {
          try {
            await uploadProof(invoice.id, file);
          } catch {
            missing.push(invoice.number);
          }
        }
      }
      setPreview(null);
      setProofs({});
      setReference('');
      setNotes('');
      onNotice(
        `Payment recorded. ${result.invoices.length} invoice${result.invoices.length === 1 ? '' : 's'} created.`,
      );
      const warnings = missing.length
        ? ['Payment recorded. Upload the missing receipt from the invoice: ' + missing.join(', ')]
        : [];
      try {
        await onReload();
      } catch {
        warnings.push('Reload Workzone to see the recorded payment.');
      }
      setError(warnings.join(' '));
    } catch {
      setPayError('The connection was interrupted. You can retry this payment safely.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function viewInvoice(invoiceId: string) {
    setInvoiceBusy(invoiceId);
    setError('');
    try {
      const response = await fetch('/api/invoices/' + invoiceId, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setDetail(result);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setInvoiceBusy(null);
    }
  }

  const employee = (userId: string) =>
    data.users.find((user: Row) => user.id === userId)?.name ?? 'Employee';
  const projectName = (projectId: string) =>
    data.projects.find((project: Row) => project.id === projectId)?.name ?? 'Project';

  const estDenom = Math.max(1, periodBreakdown.estimatedCents);
  const pendPct = (periodBreakdown.pendingCents / estDenom) * 100;
  const apprPct = (periodBreakdown.approvedUnpaidCents / estDenom) * 100;
  const paidPct = (periodBreakdown.paidCents / estDenom) * 100;
  const latestPaidAt = activeInvoices[0]?.paid_at ? Number(activeInvoices[0].paid_at) : null;

  return (
    <div className="payroll-panel">
      <div id="payroll-earnings" className="section-heading payroll-header">
        <div>
          <h2>{isAdmin && !filters.employee ? 'Team earnings' : 'Earnings'}</h2>
          <p>Estimated, pending, approved unpaid, and paid figures are separated so totals never overlap.</p>
        </div>
        <div className="payroll-header-controls">
          <button
            type="button"
            className="button privacy-toggle-btn"
            aria-pressed={hideAmounts}
            onClick={() => setHideAmounts(toggleHideFinancialAmounts())}
          >
            {hideAmounts ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
            {hideAmounts ? 'Show amounts' : 'Hide amounts'}
          </button>
          <label className="earnings-month">
            <CalendarDays size={16} aria-hidden="true" />
            <span>Earnings month</span>
            <input
              aria-label="Earnings month"
              type="month"
              value={month}
              onChange={(event) => {
                if (event.target.value) setMonth(event.target.value);
              }}
            />
          </label>
        </div>
      </div>

      {!isAdmin && contributorProfileCompletion && !contributorProfileCompletion.complete && (
        <div className="payroll-payout-banner" role="status">
          <AlertCircle size={18} aria-hidden="true" />
          <div className="payroll-payout-banner__copy">
            <strong>Missing payment details</strong>
            <p>
              Incomplete payout info does not block logging work, but is required before payout. Missing:{' '}
              {contributorProfileCompletion.missingLabels.join(', ')}.
            </p>
          </div>
          {onGoProfilePayment && (
            <button type="button" className="button primary" onClick={onGoProfilePayment}>
              Complete payment details
            </button>
          )}
        </div>
      )}

      {isAdmin && missingPayoutUsersCount > 0 && (
        <div className="payroll-payout-banner is-admin" role="status">
          <AlertCircle size={18} aria-hidden="true" />
          <div className="payroll-payout-banner__copy">
            <strong>
              {missingPayoutUsersCount} contributor{missingPayoutUsersCount === 1 ? '' : 's'} with unpaid approved work missing payment details
            </strong>
            <p>Review flagged rows below before confirming bank or wallet transfers.</p>
          </div>
        </div>
      )}

      <div className="stats-grid payroll-earnings">
        <article className="stat-card">
          <div className="stat-label">
            <span className="label-with-tip">
              Estimated earnings
              <HelpTip
                label="Estimated earnings"
                text="Sum of Pending approval + Approved unpaid + Paid in the selected period. Mutually exclusive breakdown—do not add the cards together."
              />
            </span>
            <Wallet size={18} aria-hidden="true" />
          </div>
          <div className="stat-value money-value tabular">{fmt(periodBreakdown.estimatedCents)}</div>
          <div className="stat-foot">
            Estimated total for recorded work in the selected period ({periodBreakdown.totalCount} {periodBreakdown.totalCount === 1 ? 'line' : 'lines'})
          </div>
        </article>
        <article className="stat-card">
          <div className="stat-label">
            <span className="label-with-tip">
              Pending approval
              <HelpTip
                label="Pending approval"
                text="Estimated pay for submitted work still awaiting QA or working-hours approval."
              />
            </span>
            <Clock3 size={18} aria-hidden="true" />
          </div>
          <div className="stat-value money-value tabular">{fmt(periodBreakdown.pendingCents)}</div>
          <div className="stat-foot">
            Portion still awaiting QA or hours approval ({periodBreakdown.pendingCount} {periodBreakdown.pendingCount === 1 ? 'line' : 'lines'})
          </div>
        </article>
        <article className="stat-card">
          <div className="stat-label">
            <span className="label-with-tip">
              Approved unpaid
              <HelpTip
                label="Approved unpaid"
                text="Work approved for payment that has not yet been included in a paid invoice."
              />
            </span>
            <ShieldCheck size={18} aria-hidden="true" />
          </div>
          <div className="stat-value money-value tabular">{fmt(periodBreakdown.approvedUnpaidCents)}</div>
          <div className="stat-foot">
            Approved amount awaiting payment · All-time unpaid: {fmt(earned.unpaid_cents)}
          </div>
        </article>
        <article className="stat-card">
          <div className="stat-label">
            <span className="label-with-tip">
              Total paid
              <HelpTip
                label="Total paid"
                text="Completed payouts across recorded invoices. Pay bases: Per task (count × rate), Per video hour (duration × rate), Per working hour (logged hours × rate)."
              />
            </span>
            <CheckCheck size={18} aria-hidden="true" />
          </div>
          <div className="stat-value money-value tabular">{fmt(earned.paid_cents)}</div>
          <div className="stat-foot">
            Completed payments · Paid in selected period: {fmt(periodBreakdown.paidCents)}
          </div>
        </article>
      </div>

      <section className="card payroll-reconcile-card" aria-label="How earnings totals relate">
        <div className="payroll-reconcile-head">
          <strong>How these totals relate</strong>
          <span className="payroll-legend">
            <span><i className="dot-amber" aria-hidden="true" />Pending approval</span>
            <span><i className="dot-blue" aria-hidden="true" />Approved unpaid</span>
            <span><i className="dot-emerald" aria-hidden="true" />Paid in period</span>
          </span>
        </div>
        <div
          className="payroll-stacked-bar"
          role="img"
          aria-label={`Selected period split: Pending ${pendPct.toFixed(0)}%, Approved unpaid ${apprPct.toFixed(0)}%, Paid ${paidPct.toFixed(0)}%`}
        >
          {periodBreakdown.estimatedCents > 0 ? (
            <>
              <span className="seg-pending" style={{ width: `${pendPct}%` }} />
              <span className="seg-approved" style={{ width: `${apprPct}%` }} />
              <span className="seg-paid" style={{ width: `${paidPct}%` }} />
            </>
          ) : (
            <span className="seg-empty" style={{ width: '100%' }} />
          )}
        </div>
        <p className="payroll-reconcile-copy">
          Estimated earnings (<strong className="tabular">{fmt(periodBreakdown.estimatedCents)}</strong>) = Pending approval (<strong className="tabular">{fmt(periodBreakdown.pendingCents)}</strong>) + Approved unpaid (<strong className="tabular">{fmt(periodBreakdown.approvedUnpaidCents)}</strong>) + Paid in period (<strong className="tabular">{fmt(periodBreakdown.paidCents)}</strong>). Do not add these figures together — they are mutually exclusive portions of your selected period. All-time approved earnings: <strong className="tabular">{fmt(earned.lifetime_cents)}</strong> · {month} approved: <strong className="tabular">{fmt(earned.monthly_cents)}</strong>.
        </p>
      </section>

      <section className="card payroll-tracker" aria-label="Payment status tracker">
        <div className="card-title">
          <div>
            <h2>Payment status tracker</h2>
            <p>
              Expected payment date: Not yet confirmed — dates are shown only once a payout is scheduled or confirmed.
              {latestPaidAt ? ` Latest confirmed payout: ${formatManilaDateTime(latestPaidAt)}.` : ''}
            </p>
          </div>
        </div>
        <ol className="payroll-tracker-steps">
          <li className={periodBreakdown.totalCount > 0 ? 'is-active' : ''}>
            <span className="tracker-num">1</span>
            <div>
              <strong>Recorded</strong>
              <small className="tabular">{periodBreakdown.totalCount} entries · {fmt(periodBreakdown.estimatedCents)}</small>
            </div>
          </li>
          <li className={periodBreakdown.pendingCount > 0 ? 'is-pending' : ''}>
            <span className="tracker-num">2</span>
            <div>
              <strong>Pending approval</strong>
              <small className="tabular">{periodBreakdown.pendingCount} entries · {fmt(periodBreakdown.pendingCents)}</small>
            </div>
          </li>
          <li className={periodBreakdown.approvedUnpaidCount > 0 ? 'is-approved' : ''}>
            <span className="tracker-num">3</span>
            <div>
              <strong>Approved unpaid</strong>
              <small className="tabular">{periodBreakdown.approvedUnpaidCount} entries · {fmt(periodBreakdown.approvedUnpaidCents)}</small>
            </div>
          </li>
          <li className={activeInvoices.length > 0 || periodBreakdown.paidCount > 0 ? 'is-paid' : ''}>
            <span className="tracker-num">4</span>
            <div>
              <strong>Paid &amp; locked</strong>
              <small className="tabular">{periodBreakdown.paidCount} entries in period · {fmt(earned.paid_cents)} all-time</small>
            </div>
          </li>
        </ol>
      </section>

      <section className="card payroll-monthly-chart" role="region" aria-label="Monthly earnings chart">
        <div className="card-title">
          <div>
            <h2>Monthly earnings trend</h2>
            <p>Six-month view ending {month} by work date (PHT). Click a month to update the monthly approved summary.</p>
          </div>
          <div className="payroll-legend">
            <span><i className="dot-emerald" aria-hidden="true" />Paid</span>
            <span><i className="dot-blue" aria-hidden="true" />Approved unpaid</span>
            <span><i className="dot-amber" aria-hidden="true" />Pending approval</span>
          </div>
        </div>
        <div className="payroll-chart-grid">
          {monthlySeries.buckets.map((bucket) => {
            const paidH = (bucket.paid / monthlySeries.maxTotal) * 100;
            const apprH = (bucket.approvedUnpaid / monthlySeries.maxTotal) * 100;
            const pendH = (bucket.pending / monthlySeries.maxTotal) * 100;
            const isSelected = bucket.month === month;
            return (
              <button
                key={bucket.month}
                type="button"
                className={`payroll-chart-col${isSelected ? ' is-selected' : ''}`}
                aria-pressed={isSelected}
                aria-label={`${bucket.month}: ${fmt(bucket.total)} total (${fmt(bucket.paid)} paid, ${fmt(bucket.approvedUnpaid)} approved unpaid, ${fmt(bucket.pending)} pending)`}
                onClick={() => setMonth(bucket.month)}
              >
                <span className="payroll-chart-val tabular">{fmt(bucket.total)}</span>
                <span className="payroll-chart-track">
                  {bucket.pending > 0 && <span className="bar-pending" style={{ height: `${Math.max(4, pendH)}%` }} />}
                  {bucket.approvedUnpaid > 0 && <span className="bar-approved" style={{ height: `${Math.max(4, apprH)}%` }} />}
                  {bucket.paid > 0 && <span className="bar-paid" style={{ height: `${Math.max(4, paidH)}%` }} />}
                </span>
                <span className="payroll-chart-label">{bucket.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}

      <section className="card payment-action">
        <div>
          <h2>Approved pay in this selection</h2>
          <strong className="tabular">{fmt(selectedPay.total_cents)}</strong>
          <p>
            {selectedPay.task_count} tasks · {selectedPay.time_count} project-time entries ·{' '}
            {selectedPay.people.length} employees
          </p>
          <small>
            Each included task is paid in full with its linked hours. Running timers and paid work
            are excluded. Project-time entries must fit entirely within the date range.
          </small>
        </div>
        {isAdmin ? (
          <button
            className="button primary"
            disabled={busy || readOnly || !selectedPay.total_cents}
            onClick={openPreview}
          >
            <Wallet size={17} aria-hidden="true" />
            {busy ? <LoadingStatus>Preparing…</LoadingStatus> : 'Pay approved pay'}
          </button>
        ) : (
          <span className="account-tag">Payments are recorded by your coordinator</span>
        )}
      </section>

      <section className="card">
        <div className="card-title">
          <div>
            <h2>Earnings by project, rate &amp; calculation basis</h2>
            <p>
              Amounts use each entry’s captured rate (including any rate corrections). Pending, approved unpaid, and paid columns sum to Estimated.
            </p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="payroll-breakdown-table" aria-label="Earnings by project, rate, and calculation basis">
            <thead>
              <tr>
                {isAdmin && <th scope="col">Employee</th>}
                <th scope="col">Project</th>
                <th scope="col">Rate &amp; basis</th>
                <th scope="col">Units</th>
                <th scope="col">Pending approval</th>
                <th scope="col">Approved unpaid</th>
                <th scope="col">Paid</th>
                <th scope="col">Estimated</th>
                {isAdmin && <th scope="col">Action</th>}
              </tr>
            </thead>
            <tbody>
              {grouped.map((group) => {
                const key = [group.user_id, group.project_id, group.pay_basis].join(':');
                const pStatus = payoutStatusByUser[String(group.user_id)];
                const incompletePayout = isAdmin && pStatus && !pStatus.complete;
                const eligible = group.eligible_cents > 0;
                const unitLabel = group.units.toFixed(group.pay_basis === 'TASK' ? 0 : 2);
                const basisLabel = PAY_BASES[group.pay_basis as keyof typeof PAY_BASES];
                const ratesList = group.rates as number[];
                const singleRate = ratesList.length === 1;
                const unitWord = UNIT_SHORT[group.pay_basis] ?? 'unit';
                return (
                  <tr key={key}>
                    {isAdmin && (
                      <td>
                        <div className="payroll-emp-cell">
                          <b>{employee(group.user_id)}</b>
                          {incompletePayout && (
                            <span
                              className="payout-incomplete-chip"
                              title={`Missing: ${pStatus.missingLabels.join(', ')}`}
                            >
                              <AlertCircle size={12} aria-hidden="true" /> Payment details incomplete
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                    <td>
                      <b>{projectName(group.project_id)}</b>
                    </td>
                    <td>
                      <div className="payroll-rate-cell">
                        <span className="tabular">{formatRateRange(ratesList, group.pay_basis, fmt)}</span>
                        <small className="cell-sub">
                          {basisLabel}
                          {!singleRate ? ' · Multiple captured rates' : ''}
                        </small>
                      </div>
                    </td>
                    <td className="tabular">
                      {unitLabel} {group.pay_basis === 'TASK' ? (group.units === 1 ? 'task' : 'tasks') : 'hrs'}
                    </td>
                    <td className="tabular">{fmt(group.pending)}</td>
                    <td className="tabular">{fmt(group.approved)}</td>
                    <td className="tabular">{fmt(group.paid)}</td>
                    <td className="tabular">
                      <strong>{fmt(group.estimated)}</strong>
                      <small className="cell-sub">
                        {singleRate
                          ? `${unitLabel} ${unitWord}${group.units === 1 ? '' : 's'} × ${fmt(ratesList[0])}`
                          : 'Sum of captured rates'}
                      </small>
                    </td>
                    {isAdmin && (
                      <td>
                        {eligible && !readOnly ? (
                          <button
                            type="button"
                            className="button primary row-action"
                            onClick={() =>
                              setRowPayTarget({
                                user_id: String(group.user_id),
                                employee_name: employee(group.user_id),
                                project_id: String(group.project_id),
                                project_name: projectName(group.project_id),
                                pay_basis: String(group.pay_basis),
                                filters: { ...filters },
                                period_type: periodType,
                              })
                            }
                          >
                            <Wallet size={14} aria-hidden="true" /> Pay
                          </button>
                        ) : group.paid > 0 && group.approved === 0 ? (
                          <StatusBadge label="Paid" tone="paid" />
                        ) : (
                          <span className="cell-sub">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!grouped.length && (
          <div className="empty">
            <p>No work in this selection.</p>
          </div>
        )}
      </section>

      <div id="payroll-invoices" className="section-heading">
        <div>
          <h2>Invoices &amp; payment history</h2>
          <p>Each invoice records the confirmed payout date (PHT, UTC+8), proof of payment, and email delivery status.</p>
        </div>
        <Receipt size={22} aria-hidden="true" />
      </div>
      {isAdmin && (
        <label className="deleted-toggle">
          <span>
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(e) => setShowDeleted(e.target.checked)}
            />{' '}
            Show deleted invoices
          </span>
        </label>
      )}
      <section className="card">
        <div className="table-scroll">
          <table className="invoices-table" aria-label="Invoices and payment history">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Employee</th>
                <th scope="col">Paid on · PHT (UTC+8)</th>
                <th scope="col">Amount paid</th>
                <th scope="col">Reference</th>
                <th scope="col">Email status</th>
                <th scope="col" className="invoice-actions-heading">Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice: Row) => {
                const emailState = String(invoice.email_state ?? '');
                const emailBadge = EMAIL_BADGE[emailState];
                const alreadySent = emailState === 'sent' || emailState === 'mock_sent';
                return (
                  <tr key={invoice.id}>
                    <td>
                      <b>{invoice.number}</b>
                      <small className="cell-sub">
                        {invoice.deleted_at ? 'Deleted · Excluded from totals' : 'Paid · Locked'}
                        {invoice.meta_project_name ? ` · ${invoice.meta_project_name}` : ''}
                      </small>
                    </td>
                    <td className="invoice-emp-cell">{invoice.employee_name}</td>
                    <td className="tabular invoice-date-cell">{formatManilaDateTime(Number(invoice.paid_at))}</td>
                    <td className="tabular">{fmt(invoice.total_cents)}</td>
                    <td>{invoice.reference || '—'}</td>
                    <td>
                      {emailBadge ? (
                        <span className={`badge ${emailBadge.tone}`}>
                          <span />
                          {emailBadge.label}
                        </span>
                      ) : (
                        <span className="badge draft">
                          <span />
                          Not sent
                        </span>
                      )}
                    </td>
                    <td className="invoice-actions-cell">
                      <div className="invoice-actions">
                        <button
                          className="button row-action"
                          disabled={!!invoiceBusy}
                          onClick={() => viewInvoice(invoice.id)}
                        >
                          {invoiceBusy === invoice.id ? (
                            <LoadingStatus>Loading…</LoadingStatus>
                          ) : (
                            'View invoice'
                          )}
                        </button>
                        {isAdmin && isLive && !invoice.deleted_at && !readOnly && (
                          <button
                            type="button"
                            className={`button row-action ${alreadySent ? '' : 'primary'}`}
                            onClick={() => setEmailInvoiceId(String(invoice.id))}
                          >
                            {emailState === 'failed' ? (
                              <>
                                <RefreshCw size={13} aria-hidden="true" /> Retry Email
                              </>
                            ) : alreadySent ? (
                              <>
                                <Mail size={13} aria-hidden="true" /> View Email
                              </>
                            ) : (
                              <>
                                <Mail size={13} aria-hidden="true" /> Send Paid Invoice
                              </>
                            )}
                          </button>
                        )}
                        <DownloadButton
                          className="button row-action invoice-pdf-link"
                          href={'/api/invoices/' + invoice.id + '?format=pdf'}
                          filename={invoice.number + '.pdf'}
                          onError={setError}
                        >
                          PDF
                        </DownloadButton>
                        {isAdmin && isLive && !readOnly && (
                          <RecordDeletion
                            entity="invoices"
                            id={invoice.id}
                            label={invoice.number}
                            deleted={!!invoice.deleted_at}
                            onReload={async () => {
                              setDetail(null);
                              await onReload();
                            }}
                            onNotice={onNotice}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!invoices.length && (
          <div className="empty">
            <Receipt size={24} aria-hidden="true" />
            <p>Payment invoices will appear here.</p>
          </div>
        )}
      </section>

      <section id="payroll-history" className="card payroll-timeline-card" aria-label="Payment history timeline">
        <div className="card-title">
          <div>
            <h2>Payment history timeline</h2>
            <p>Chronological record of confirmed payouts in Manila time (PHT, UTC+8).</p>
          </div>
        </div>
        {activeInvoices.length > 0 ? (
          <ol className="payroll-timeline">
            {activeInvoices.map((inv: Row) => {
              const emailState = String(inv.email_state ?? '');
              const emailBadge = EMAIL_BADGE[emailState];
              return (
                <li key={inv.id} className="payroll-timeline__item">
                  <span className="payroll-timeline__dot" aria-hidden="true" />
                  <div className="payroll-timeline__body">
                    <div className="payroll-timeline__top">
                      <div>
                        <strong>{inv.number}</strong>
                        <span className="payroll-timeline__meta">
                          {' '}
                          · {formatManilaDateTime(Number(inv.paid_at))}
                        </span>
                      </div>
                      <strong className="tabular payroll-timeline__amount">{fmt(inv.total_cents)}</strong>
                    </div>
                    <p className="payroll-timeline__sub">
                      {inv.employee_name}
                      {inv.meta_project_name ? ` · ${inv.meta_project_name}` : ''}
                      {inv.period_label ? ` · ${inv.period_label}` : ''}
                      {inv.reference ? ` · Ref: ${inv.reference}` : ''}
                    </p>
                    <div className="payroll-timeline__actions">
                      <StatusBadge label="Paid · Locked" tone="paid" />
                      {emailBadge && (
                        <span className={`badge ${emailBadge.tone}`}>
                          <span />
                          {emailBadge.label}
                        </span>
                      )}
                      <button
                        type="button"
                        className="button row-action"
                        disabled={!!invoiceBusy}
                        onClick={() => viewInvoice(inv.id)}
                      >
                        Preview invoice
                      </button>
                      <DownloadButton
                        className="button row-action"
                        href={'/api/invoices/' + inv.id + '?format=pdf'}
                        filename={inv.number + '.pdf'}
                        onError={setError}
                      >
                        Download PDF
                      </DownloadButton>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="empty">
            <p>Confirmed payouts will appear on this timeline once invoices are recorded.</p>
          </div>
        )}
      </section>

      {detail && (
        <section className="card invoice-detail" role="region" aria-label="Invoice preview">
          <div className="card-title">
            <div>
              <span className="eyebrow">ACES INTELLIGENCE · INVOICE PREVIEW</span>
              <h2>{detail.number}</h2>
              <p>
                {detail.employee_name} · {detail.employee_email}
                <br />
                Paid {formatManilaDateTime(Number(detail.paid_at))}
                {detail.project_name ? ` · ${detail.project_name}` : ''}
                {detail.period_label ? ` · ${detail.period_label}` : ''}
              </p>
            </div>
            <button
              className="icon-button"
              aria-label="Close invoice"
              onClick={() => setDetail(null)}
            >
              <X size={20} />
            </button>
          </div>
          <InvoiceProof
            key={detail.id}
            invoiceId={detail.id}
            invoiceNumber={detail.number}
            isAdmin={isAdmin}
            readOnly={readOnly}
          />
          <div className="invoice-summary">
            <strong className="tabular">{fmt(detail.total_cents)} paid</strong>
            <span>
              <LockKeyhole size={15} aria-hidden="true" />
              Included work is read-only
            </span>
            {Number(detail.adjustment_cents ?? 0) !== 0 && (
              <p className="tabular">
                Subtotal: {fmt(Number(detail.subtotal_cents ?? detail.total_cents))} · Adjustment:{' '}
                {Number(detail.adjustment_cents) > 0 && !hideAmounts ? '+' : ''}
                {fmt(Number(detail.adjustment_cents))}
                {detail.adjustment_reason ? ` (${detail.adjustment_reason})` : ''}
              </p>
            )}
            {detail.reference && <p>Reference: {detail.reference}</p>}
            {detail.notes && <p>Notes: {detail.notes}</p>}
            {detail.email_delivery?.state && (
              <p>
                Email status:{' '}
                <b>{EMAIL_BADGE[String(detail.email_delivery.state)]?.label ?? detail.email_delivery.state}</b>
              </p>
            )}
            <DownloadButton
              className="button primary"
              href={'/api/invoices/' + detail.id + '?format=pdf'}
              filename={detail.number + '.pdf'}
              onError={setError}
            >
              Export invoice PDF
            </DownloadButton>
            <DownloadButton
              className="button"
              href={'/api/invoices/' + detail.id + '?format=csv'}
              filename={detail.number + '.csv'}
              onError={setError}
            >
              Download invoice CSV
            </DownloadButton>
            {isAdmin && isLive && !detail.deleted_at && !readOnly && (
              <button
                type="button"
                className="button"
                onClick={() => setEmailInvoiceId(String(detail.id))}
              >
                <Mail size={15} aria-hidden="true" />{' '}
                {detail.email_delivery?.state === 'failed'
                  ? 'Retry Email'
                  : detail.email_delivery?.state === 'sent' || detail.email_delivery?.state === 'mock_sent'
                    ? 'View Sent Email'
                    : 'Send Paid Invoice'}
              </button>
            )}
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Work date</th>
                  <th>Task ID</th>
                  <th>Project / account</th>
                  <th>Pay basis</th>
                  <th>Units</th>
                  <th>Rate</th>
                  <th>Paid</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((line: Row) => (
                  <tr key={line.id}>
                    <td>{line.work_date}</td>
                    <td>{line.task_label}</td>
                    <td>
                      {line.project_name}
                      <small className="cell-sub">{line.account_name}</small>
                    </td>
                    <td>{PAY_BASES[line.pay_basis as keyof typeof PAY_BASES]}</td>
                    <td className="tabular">{line.units.toFixed(line.pay_basis === 'TASK' ? 0 : 4)}</td>
                    <td className="tabular">{fmt(line.rate_cents)}</td>
                    <td className="tabular">{fmt(line.amount_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <dialog
        ref={dialog}
        className="pay-dialog"
        aria-labelledby="pay-review-title"
        onMouseDown={(e) => {
          if (busy) return;
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
            setPreview(null);
        }}
        onCancel={(event) => {
          if (busy) event.preventDefault();
          else setPreview(null);
        }}
      >
        <div className="modal-heading">
          <div>
            <span className="eyebrow">REVIEW PAYMENT</span>
            <h2 id="pay-review-title">Pay approved pay</h2>
          </div>
          <button
            className="icon-button"
            disabled={busy}
            aria-label="Close payment review"
            onClick={() => setPreview(null)}
          >
            <X size={20} />
          </button>
        </div>
        {preview && (
          <>
            <div className="modal-body">
              {preview.filters.account && (
                <p>
                  <b>Work account</b> ·{' '}
                  {data.accounts.find((a: Row) => a.id === preview.filters.account)?.name}
                </p>
              )}
              <div className="payment-review-total tabular">{fmt(preview.total_cents)}</div>
              <p>
                Record this amount as paid. Included tasks and hours become read-only, and one invoice
                is created per employee.
              </p>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Tasks</th>
                      <th>Project-time entries</th>
                      <th>Amount paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.people.map((person: Row) => (
                      <tr key={person.user_id}>
                        <td>
                          <b>{person.name}</b>
                          <div>
                            <button
                              className="text-button"
                              disabled={busy}
                              aria-expanded={payoutUser === person.user_id}
                              onClick={() =>
                                setPayoutUser(payoutUser === person.user_id ? '' : person.user_id)
                              }
                            >
                              Payment details
                            </button>
                          </div>
                          {payoutUser === person.user_id && (
                            <PayoutProfile key={person.user_id} userId={person.user_id} />
                          )}
                          <details className="payout-review">
                            <summary>
                              {proofs[person.user_id] ? 'Receipt selected' : 'Attach receipt'}
                            </summary>
                            <PaymentFile
                              label={'Transfer receipt for ' + person.name}
                              disabled={busy}
                              onChange={(file) =>
                                setProofs((previous) => ({ ...previous, [person.user_id]: file }))
                              }
                            />
                          </details>
                        </td>
                        <td className="tabular">{person.task_count}</td>
                        <td className="tabular">{person.time_count}</td>
                        <td className="tabular">{fmt(person.total_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <details className="payment-included">
                <summary>Review included work ({preview.items.length} entries)</summary>
                {preview.items.map((item: Row) => (
                  <p key={item.key}>
                    {item.employee_name} · {item.lines[0]?.task_label} ·{' '}
                    <span className="tabular">{fmt(item.lines.reduce((sum: number, line: Row) => sum + line.cents, 0))}</span>
                  </p>
                ))}
              </details>
              <label className="field">
                Payment reference (optional)
                <input
                  maxLength={250}
                  value={reference}
                  disabled={busy}
                  onChange={(event) => setReference(event.target.value)}
                />
              </label>
              <label className="field">
                Payment notes (optional)
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={notes}
                  disabled={busy}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </label>
              {payError && (
                <div className="error-inline" role="alert">
                  {payError}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="button" disabled={busy} onClick={() => setPreview(null)}>
                Cancel
              </button>
              <button className="button primary" disabled={busy || readOnly} onClick={pay}>
                <CheckCheck size={16} aria-hidden="true" />
                {busy ? <LoadingStatus>Recording…</LoadingStatus> : 'Confirm paid'}
              </button>
            </div>
          </>
        )}
      </dialog>

      {rowPayTarget && (
        <PayrollPayModal
          mode="pay-row"
          target={rowPayTarget}
          readOnly={readOnly}
          onClose={() => setRowPayTarget(null)}
          onReload={onReload}
          onNotice={onNotice}
        />
      )}

      {emailInvoiceId && (
        <PayrollPayModal
          mode="send-email"
          invoiceId={emailInvoiceId}
          readOnly={readOnly}
          onClose={() => setEmailInvoiceId(null)}
          onReload={onReload}
          onNotice={onNotice}
        />
      )}
    </div>
  );
}
