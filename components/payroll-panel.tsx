'use client';
import { InvoiceProof, PaymentFile, PayoutProfile, uploadProof } from './payment-details';
import PayrollPayModal, { type PayRowTarget } from './payroll-pay-modal';
import LoadingStatus from './loading-status';
import DownloadButton from './download-button';
import { useEffect, useMemo, useRef, useState } from 'react';
import RecordDeletion from './record-deletion';
import {
  AlertCircle,
  CalendarDays,
  CheckCheck,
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
import type { Row } from '@/lib/workspace-row';

const money = (cents: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(cents / 100);
const dateTime = (value: number) =>
  new Date(value).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

const EMAIL_BADGE: Record<string, { label: string; tone: string }> = {
  sent: { label: 'Sent', tone: 'active' },
  mock_sent: { label: 'Sent (Mock)', tone: 'active' },
  pending: { label: 'Pending', tone: 'pending' },
  failed: { label: 'Failed', tone: 'returned' },
};

export default function PayrollPanel({
  data,
  filters,
  period = 'custom',
  isAdmin,
  isLive,
  readOnly = false,
  onReload,
  onNotice,
}: {
  data: Row;
  filters: Row;
  period?: string;
  isAdmin: boolean;
  isLive: boolean;
  readOnly?: boolean;
  onReload: () => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const [showDeleted, setShowDeleted] = useState(false);
  const [month, setMonth] = useState(day().slice(0, 7));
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

  const earned = useMemo(() => earningsTotals(data, month, filters.employee), [data, month, filters.employee]);
  const selectedPay = useMemo(() => payableWork(data, filters), [data, filters]);
  const entries = useMemo(() => payrollRows(data, filters), [data, filters]);
  const invoices = (data.invoices ?? []).filter(
    (invoice: Row) =>
      (!invoice.deleted_at || (isAdmin && showDeleted)) &&
      (!filters.employee || invoice.user_id === filters.employee),
  );
  const payoutStatusByUser = (data.payout_status_by_user ?? {}) as Record<
    string,
    { complete: boolean; missingFields: string[]; missingLabels: string[] }
  >;

  const periodType: 'weekly' | 'monthly' | 'custom' =
    period === 'week' ? 'weekly' : period === 'month' ? 'monthly' : 'custom';

  const grouped = useMemo(() => {
    const groups = new Map<string, Row>();
    for (const entry of entries) {
      const key = [entry.user_id, entry.project_id, entry.pay_basis].join(':');
      if (!groups.has(key))
        groups.set(key, { ...entry, units: 0, estimated: 0, approved: 0, paid: 0 });
      const group = groups.get(key)!;
      group.units += entry.units;
      group.estimated += entry.cents;
      if (entry.paid_invoice_id) group.paid += entry.cents;
      else group.approved += entry.approved_cents;
    }
    return [...groups.values()].map((group): Row => {
      const rowFilters = {
        ...filters,
        employee: group.user_id,
        project: group.project_id,
        pay_basis: group.pay_basis,
      };
      const eligiblePay = payableWork(data, rowFilters);
      return { ...group, eligible_cents: eligiblePay.total_cents };
    });
  }, [entries, data, filters]);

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

  return (
    <div className="payroll-panel">
      <div id="payroll-earnings" className="section-heading">
        <div>
          <h2>{isAdmin && !filters.employee ? 'Team earnings' : 'Earnings'}</h2>
          <p>Paid amounts plus unpaid approved earnings. Monthly totals use the work date.</p>
        </div>
        <label className="earnings-month">
          <CalendarDays size={16} />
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
      <div className="stats-grid payroll-earnings">
        <article className="stat-card">
          <div className="stat-label">
            Lifetime earnings
            <Wallet size={18} />
          </div>
          <div className="stat-value money-value">{money(earned.lifetime_cents)}</div>
          <div className="stat-foot">All-time approved earnings</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">
            Monthly earnings
            <CalendarDays size={18} />
          </div>
          <div className="stat-value money-value">{money(earned.monthly_cents)}</div>
          <div className="stat-foot">{month} · Approved earnings by work date</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">
            Lifetime paid
            <CheckCheck size={18} />
          </div>
          <div className="stat-value money-value">{money(earned.paid_cents)}</div>
          <div className="stat-foot">Recorded in payment invoices</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">
            Unpaid approved earnings
            <ShieldCheck size={18} />
          </div>
          <div className="stat-value money-value">{money(earned.unpaid_cents)}</div>
          <div className="stat-foot">All-time balance awaiting payment</div>
        </article>
      </div>
      <p className="earnings-scope">
        Earnings cards cover all projects{isAdmin ? ' for the selected employee' : ''}. The month
        selector controls monthly earnings; the filters above choose work for the next payment.
      </p>
      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      <section className="card payment-action">
        <div>
          <h2>Approved pay in this selection</h2>
          <strong>{money(selectedPay.total_cents)}</strong>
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
            <Wallet size={17} />
            {busy ? <LoadingStatus>Preparing…</LoadingStatus> : 'Pay approved pay'}
          </button>
        ) : (
          <span className="account-tag">Payments are recorded by your coordinator</span>
        )}
      </section>

      <section className="card">
        <div className="card-title">
          <div>
            <h2>Payroll by employee, project &amp; pay basis</h2>
            <p>Amounts use each entry’s captured rate. Use Pay on any eligible unpaid row to review details, QR code, and proof.</p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Project</th>
                <th>Pay basis</th>
                <th>Units</th>
                <th>Estimated pay</th>
                <th>Unpaid approved</th>
                <th>Paid</th>
                {isAdmin && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {grouped.map((group) => {
                const key = [group.user_id, group.project_id, group.pay_basis].join(':');
                const pStatus = payoutStatusByUser[String(group.user_id)];
                const incompletePayout = isAdmin && pStatus && !pStatus.complete;
                const eligible = group.eligible_cents > 0;
                return (
                  <tr key={key}>
                    <td>
                      <div className="payroll-emp-cell">
                        <b>{employee(group.user_id)}</b>
                        {incompletePayout && (
                          <span
                            className="payout-incomplete-chip"
                            title={`Missing: ${pStatus.missingLabels.join(', ')}`}
                          >
                            <AlertCircle size={12} /> Payment details incomplete
                          </span>
                        )}
                      </div>
                    </td>
                    <td>{projectName(group.project_id)}</td>
                    <td>{PAY_BASES[group.pay_basis as keyof typeof PAY_BASES]}</td>
                    <td className="tabular">
                      {group.units.toFixed(group.pay_basis === 'TASK' ? 0 : 2)}
                    </td>
                    <td className="tabular">{money(group.estimated)}</td>
                    <td className="tabular">{money(group.approved)}</td>
                    <td className="tabular">{money(group.paid)}</td>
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
                            <Wallet size={14} /> Pay
                          </button>
                        ) : group.paid > 0 && group.approved === 0 ? (
                          <span className="badge paid">
                            <span />
                            Paid
                          </span>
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
          <p>Each invoice records the amount paid, proof of payment, and email delivery status.</p>
        </div>
        <Receipt size={22} />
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
      <section id="payroll-history" className="card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Employee</th>
                <th>Paid on · Manila</th>
                <th>Amount paid</th>
                <th>Reference</th>
                <th>Email status</th>
                <th className="invoice-actions-heading">Actions</th>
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
                    <td>{invoice.employee_name}</td>
                    <td>{dateTime(invoice.paid_at)}</td>
                    <td className="tabular">{money(invoice.total_cents)}</td>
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
                                <RefreshCw size={13} /> Retry Email
                              </>
                            ) : alreadySent ? (
                              <>
                                <Mail size={13} /> View Email
                              </>
                            ) : (
                              <>
                                <Mail size={13} /> Send Paid Invoice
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
            <Receipt size={24} />
            <p>Payment invoices will appear here.</p>
          </div>
        )}
      </section>

      {detail && (
        <section className="card invoice-detail">
          <div className="card-title">
            <div>
              <span className="eyebrow">ACES INTELLIGENCE · PAYMENT INVOICE</span>
              <h2>{detail.number}</h2>
              <p>
                {detail.employee_name} · {detail.employee_email}
                <br />
                Paid {dateTime(detail.paid_at)}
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
            <strong>{money(detail.total_cents)} paid</strong>
            <span>
              <LockKeyhole size={15} />
              Included work is read-only
            </span>
            {Number(detail.adjustment_cents ?? 0) !== 0 && (
              <p>
                Subtotal: {money(Number(detail.subtotal_cents ?? detail.total_cents))} · Adjustment:{' '}
                {Number(detail.adjustment_cents) > 0 ? '+' : ''}
                {money(Number(detail.adjustment_cents))}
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
                <Mail size={15} />{' '}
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
                    <td>{line.units.toFixed(line.pay_basis === 'TASK' ? 0 : 4)}</td>
                    <td>{money(line.rate_cents)}</td>
                    <td>{money(line.amount_cents)}</td>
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
              <div className="payment-review-total">{money(preview.total_cents)}</div>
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
                        <td>{person.task_count}</td>
                        <td>{person.time_count}</td>
                        <td>{money(person.total_cents)}</td>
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
                    {money(item.lines.reduce((sum: number, line: Row) => sum + line.cents, 0))}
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
                <CheckCheck size={16} />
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
