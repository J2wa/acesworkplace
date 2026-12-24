'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  LoaderCircle,
  Mail,
  Paperclip,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { PAY_BASES } from '@/lib/core.mjs';
import DownloadButton from './download-button';
import type { Row } from '@/lib/workspace-row';

const money = (cents: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(cents / 100);
const dateTime = (value: number) =>
  new Date(value).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

const shortMonthFmt = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'Asia/Manila',
});
const longMonthFmt = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Manila',
});
const shortDayFmt = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'Asia/Manila',
});

function formatPeriodLabel(periodType: string, from: string, to: string): string {
  if (!from || !to) return 'Covered period';
  const f = new Date(from + 'T00:00:00+08:00');
  const t = new Date(to + 'T00:00:00+08:00');
  const range =
    from === to
      ? shortMonthFmt.format(f)
      : from.slice(0, 4) === to.slice(0, 4)
        ? `${shortDayFmt.format(f)} – ${shortMonthFmt.format(t)}`
        : `${shortMonthFmt.format(f)} – ${shortMonthFmt.format(t)}`;
  if (periodType === 'weekly') return `Weekly · ${range}`;
  if (periodType === 'monthly') return `Monthly · ${longMonthFmt.format(f)} (${range})`;
  return range;
}

export type PayRowTarget = {
  user_id: string;
  employee_name: string;
  project_id: string;
  project_name: string;
  pay_basis: string;
  filters: Row;
  period_type: 'weekly' | 'monthly' | 'custom';
};

type PayoutInfo = {
  bank_name: string;
  account_name: string;
  account_number?: string;
  qr_image: string;
  completion?: {
    complete: boolean;
    missingLabels: string[];
  };
};

type EmailPreviewResponse = {
  invoice: {
    id: string;
    number: string;
    employee_name: string;
    employee_email: string;
    project_name: string;
    period_label: string;
    total_cents: number;
    paid_at: number;
  };
  preview: {
    from: string;
    replyTo: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  };
  attachments: Array<{ filename: string; content_type: string; size_bytes: number }>;
  has_proof: boolean;
  delivery_channel: string;
  email: Row | null;
};

const EMAIL_STATE_META: Record<string, { label: string; tone: string }> = {
  sent: { label: 'Sent', tone: 'active' },
  mock_sent: { label: 'Sent (Mock Outbox)', tone: 'active' },
  pending: { label: 'Pending', tone: 'pending' },
  failed: { label: 'Failed', tone: 'returned' },
};

export default function PayrollPayModal({
  mode,
  target,
  invoiceId,
  readOnly = false,
  onClose,
  onReload,
  onNotice,
}: {
  mode: 'pay-row' | 'send-email';
  target?: PayRowTarget;
  invoiceId?: string;
  readOnly?: boolean;
  onClose: () => void;
  onReload: () => Promise<void>;
  onNotice: (msg: string) => void;
}) {
  const [stage, setStage] = useState<'review' | 'confirmed' | 'email'>(
    mode === 'send-email' ? 'email' : 'review',
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [staleError, setStaleError] = useState(false);

  const [preview, setPreview] = useState<Row | null>(null);
  const [payout, setPayout] = useState<PayoutInfo | null>(null);
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [qrZoom, setQrZoom] = useState(false);

  const [adjustmentInput, setAdjustmentInput] = useState('');
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState('');
  const [proofError, setProofError] = useState('');

  const [confirmedInvoice, setConfirmedInvoice] = useState<Row | null>(null);
  const [activeInvoiceId, setActiveInvoiceId] = useState(invoiceId || '');

  const [emailPreview, setEmailPreview] = useState<EmailPreviewResponse | null>(null);
  const [emailView, setEmailView] = useState<'html' | 'text'>('html');
  const [emailStatus, setEmailStatus] = useState<Row | null>(null);
  const [copiedAcct, setCopiedAcct] = useState(false);

  const requestIdRef = useRef('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    };
  }, [proofPreviewUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        if (qrZoom) {
          setQrZoom(false);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, qrZoom, onClose]);

  const loadPayPreview = useCallback(async () => {
    if (!target) return;
    setLoading(true);
    setError('');
    setStaleError(false);
    try {
      const cleanFilters: Row = {
        ...target.filters,
        employee: target.user_id,
        project: target.project_id,
        pay_basis: target.pay_basis,
      };
      if (!cleanFilters.from) delete cleanFilters.from;
      if (!cleanFilters.to) delete cleanFilters.to;
      if (!cleanFilters.account) delete cleanFilters.account;
      if (!cleanFilters.status) delete cleanFilters.status;

      const res = await fetch('/api/payroll/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: cleanFilters }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not load payment preview.');
      requestIdRef.current = crypto.randomUUID();
      setPreview({ ...json, filters: cleanFilters });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare invoice preview.');
    } finally {
      setLoading(false);
    }

    setPayoutLoading(true);
    try {
      const pRes = await fetch('/api/profile/payout?user=' + encodeURIComponent(target.user_id), {
        cache: 'no-store',
      });
      if (pRes.ok) {
        setPayout((await pRes.json()) as PayoutInfo | null);
      }
    } catch {
      // Non-fatal; admin sees warning
    } finally {
      setPayoutLoading(false);
    }
  }, [target]);

  const loadEmailPreview = useCallback(async (idToLoad: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/invoices/${encodeURIComponent(idToLoad)}/email-preview`, {
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not load email preview.');
      const data = json as EmailPreviewResponse;
      setEmailPreview(data);
      setEmailStatus(data.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare email preview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (mode === 'pay-row' && target) {
        void loadPayPreview();
      } else if (mode === 'send-email' && invoiceId) {
        setActiveInvoiceId(invoiceId);
        void loadEmailPreview(invoiceId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, target, invoiceId, loadPayPreview, loadEmailPreview]);

  const adjustmentCents = useMemo(() => {
    const trimmed = adjustmentInput.trim();
    if (!trimmed || trimmed === '-' || trimmed === '+') return 0;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return NaN;
    return Math.round(parsed * 100);
  }, [adjustmentInput]);

  const subtotalCents = Number(preview?.total_cents ?? 0);
  const finalTotalCents = Number.isNaN(adjustmentCents) ? NaN : subtotalCents + adjustmentCents;

  const periodLabel = useMemo(() => {
    if (!target) return '';
    const from = String(preview?.filters?.from || preview?.date_min || '');
    const to = String(preview?.filters?.to || preview?.date_max || '');
    return formatPeriodLabel(target.period_type, from, to);
  }, [target, preview]);

  function handleProofSelect(file?: File) {
    setProofError('');
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setProofError('Choose a PNG or JPEG receipt image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setProofError('Choose an image of 2 MB or less.');
      return;
    }
    if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    setProofFile(file);
    setProofPreviewUrl(URL.createObjectURL(file));
  }

  function removeProof() {
    if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    setProofFile(null);
    setProofPreviewUrl('');
    setProofError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function confirmPayment() {
    if (!preview || !target || busy || readOnly) return;
    if (!preview.total_cents) {
      setError('No unpaid approved work remains in this row.');
      return;
    }
    if (Number.isNaN(adjustmentCents) || Math.abs(adjustmentCents) > 100_000_000) {
      setError('Enter a valid adjustment amount.');
      return;
    }
    if (adjustmentCents !== 0 && !adjustmentReason.trim()) {
      setError('Enter a reason for the payment adjustment.');
      return;
    }
    if (!Number.isSafeInteger(finalTotalCents) || finalTotalCents <= 0) {
      setError('Final payable amount must be greater than PHP 0.00.');
      return;
    }

    setBusy(true);
    setError('');
    setStaleError(false);
    try {
      const payload = {
        filters: preview.filters,
        signature: preview.signature,
        request_id: requestIdRef.current,
        reference: reference.trim(),
        notes: notes.trim(),
        adjustment_cents: adjustmentCents,
        adjustment_reason: adjustmentCents !== 0 ? adjustmentReason.trim() : '',
        expected_total_cents: finalTotalCents,
        period_type: target.period_type,
        period_label: periodLabel,
      };
      const form = new FormData();
      form.set('payload', JSON.stringify(payload));
      if (proofFile) form.set('proof', proofFile);

      const res = await fetch('/api/payroll/pay', {
        method: 'POST',
        body: form,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) setStaleError(true);
        setError(json.error || 'Could not record payment.');
        return;
      }
      const inv = json.invoices?.[0];
      setConfirmedInvoice(inv ?? null);
      if (inv?.id) setActiveInvoiceId(String(inv.id));
      setStage('confirmed');
      onNotice(`Payment recorded · Invoice ${inv?.number ?? ''}.`);
      await onReload();
    } catch {
      setError('Connection interrupted. Retry safely — duplicate payments are prevented.');
    } finally {
      setBusy(false);
    }
  }

  async function sendEmail() {
    if (!activeInvoiceId || busy || readOnly) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/invoices/${encodeURIComponent(activeInvoiceId)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not send paid invoice email.');
        return;
      }
      setEmailStatus(json.email ?? null);
      if (json.sent) {
        onNotice(
          json.email?.state === 'mock_sent'
            ? 'Paid invoice recorded in mock outbox (no external email sent).'
            : 'Paid invoice email sent successfully.',
        );
      } else {
        setError(json.email?.last_error || 'Email delivery failed. You can safely retry.');
      }
      await onReload();
    } catch {
      setError('Connection interrupted while sending email. Check status before retrying.');
    } finally {
      setBusy(false);
    }
  }

  async function copyAccountNumber() {
    if (!payout?.account_number) return;
    try {
      await navigator.clipboard.writeText(payout.account_number);
      setCopiedAcct(true);
      window.setTimeout(() => setCopiedAcct(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  const lines = useMemo(
    () =>
      ((preview?.items ?? []) as Row[]).flatMap((item) => (item.lines ?? []) as Row[]),
    [preview?.items],
  );
  const emailStateKey = String(emailStatus?.state ?? '');
  const emailSentAlready = emailStateKey === 'sent' || emailStateKey === 'mock_sent';
  const emailBadge = EMAIL_STATE_META[emailStateKey];

  const payoutComplete = Boolean(
    payout &&
      payout.bank_name &&
      payout.account_name &&
      payout.account_number &&
      payout.qr_image &&
      (payout.completion?.complete ?? true),
  );

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section
        className="modal wide pay-invoice-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pay-invoice-modal-title"
      >
        <div className="modal-heading">
          <div>
            <span className="eyebrow">
              {stage === 'review'
                ? 'MANUAL PAYOUT & INVOICE'
                : stage === 'confirmed'
                  ? 'PAYMENT RECORDED'
                  : 'PAID INVOICE EMAIL'}
            </span>
            <h2 id="pay-invoice-modal-title">
              {stage === 'review'
                ? `Pay ${target?.employee_name ?? 'Employee'}`
                : stage === 'confirmed'
                  ? `Invoice ${confirmedInvoice?.number ?? ''}`
                  : `Send Paid Invoice${emailPreview?.invoice.number ? ` · ${emailPreview.invoice.number}` : ''}`}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close payment modal"
            disabled={busy}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div className="modal-body pay-invoice-body">
          {error && (
            <div className="error-inline" role="alert">
              <AlertCircle size={16} />
              <span>{error}</span>
              {staleError && stage === 'review' && (
                <button
                  type="button"
                  className="button row-action"
                  disabled={busy}
                  onClick={() => void loadPayPreview()}
                >
                  <RefreshCw size={14} /> Refresh preview
                </button>
              )}
            </div>
          )}

          {loading ? (
            <div className="direct-assign-loading" role="status">
              <LoaderCircle size={18} className="loading-spinner" />
              <span>{stage === 'email' ? 'Preparing email preview…' : 'Calculating approved payable work…'}</span>
            </div>
          ) : stage === 'review' && preview && target ? (
            <>
              <div className="invoice-summary-card">
                <div className="invoice-meta-grid">
                  <div>
                    <small>Employee</small>
                    <b>{target.employee_name}</b>
                    <span className="cell-sub">{preview.people?.[0]?.email ?? ''}</span>
                  </div>
                  <div>
                    <small>Project</small>
                    <b>{target.project_name}</b>
                  </div>
                  <div>
                    <small>Pay basis</small>
                    <b>{PAY_BASES[target.pay_basis as keyof typeof PAY_BASES] ?? target.pay_basis}</b>
                  </div>
                  <div>
                    <small>Covered period</small>
                    <b>{periodLabel}</b>
                  </div>
                </div>

                <div className="invoice-tally-grid">
                  <div>
                    <span>Approved items</span>
                    <strong>
                      {preview.task_count} task{preview.task_count === 1 ? '' : 's'}
                      {preview.time_count > 0 ? ` · ${preview.time_count} time` : ''}
                    </strong>
                  </div>
                  <div>
                    <span>Units</span>
                    <strong className="tabular">
                      {Number(preview.units_total ?? 0).toFixed(target.pay_basis === 'TASK' ? 0 : 2)}
                    </strong>
                  </div>
                  <div>
                    <span>Rate</span>
                    <strong className="tabular">
                      {Array.isArray(preview.rates) && preview.rates.length === 1
                        ? money(Number(preview.rates[0]))
                        : Array.isArray(preview.rates) && preview.rates.length > 1
                          ? `${money(Number(preview.rates[0]))} – ${money(Number(preview.rates.at(-1)))}`
                          : '—'}
                    </strong>
                  </div>
                  <div>
                    <span>Subtotal</span>
                    <strong className="tabular">{money(subtotalCents)}</strong>
                  </div>
                </div>

                <div className="invoice-adjustments-grid">
                  <label className="field">
                    <span>Adjustment (PHP, optional)</span>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="0.00 (use negative for deduction)"
                      value={adjustmentInput}
                      disabled={busy || readOnly}
                      onChange={(e) => setAdjustmentInput(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>
                      Adjustment reason {adjustmentCents !== 0 && <em className="required-tag">Required</em>}
                    </span>
                    <input
                      type="text"
                      maxLength={250}
                      placeholder="Bonus, reimbursement, or deduction note"
                      value={adjustmentReason}
                      disabled={busy || readOnly}
                      onChange={(e) => setAdjustmentReason(e.target.value)}
                    />
                  </label>
                </div>

                <div className="invoice-final-total">
                  <div>
                    <span>Final amount payable</span>
                    <small>Manual payout only — opening this modal does not mark paid or transfer funds.</small>
                  </div>
                  <strong className="tabular">
                    {Number.isNaN(finalTotalCents) ? '—' : money(Math.max(0, finalTotalCents))}
                  </strong>
                </div>
                {(Number.isNaN(adjustmentCents) || (subtotalCents > 0 && finalTotalCents <= 0)) && (
                  <p className="error-inline" role="alert" style={{ marginTop: 10, marginBottom: 0 }}>
                    <AlertCircle size={15} />
                    <span>Enter a valid adjustment so the final payable amount is greater than PHP 0.00.</span>
                  </p>
                )}

                <details className="payment-included">
                  <summary>Review itemized approved work ({lines.length} line{lines.length === 1 ? '' : 's'})</summary>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Task / Entry</th>
                          <th>Account</th>
                          <th>Units</th>
                          <th>Rate</th>
                          <th>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((line: Row, idx: number) => (
                          <tr key={String(line.task_id ?? line.time_entry_id ?? idx) + '-' + line.date + '-' + idx}>
                            <td>{line.date}</td>
                            <td>{line.task_label}</td>
                            <td>{line.account_name || '—'}</td>
                            <td className="tabular">
                              {Number(line.units).toFixed(line.pay_basis === 'TASK' ? 0 : 4)}
                            </td>
                            <td className="tabular">{money(Number(line.rate_cents))}</td>
                            <td className="tabular">{money(Number(line.cents))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>

              <div className="invoice-two-col">
                <section className="invoice-payout-box">
                  <div className="invoice-box-head">
                    <h3>Employee payment details</h3>
                    {!payoutLoading && (
                      <span className={`badge ${payoutComplete ? 'active' : 'pending'}`}>
                        <span />
                        {payoutComplete ? 'Complete' : 'Incomplete'}
                      </span>
                    )}
                  </div>
                  {payoutLoading ? (
                    <p role="status">Loading payment details…</p>
                  ) : payout ? (
                    <>
                      {!payoutComplete && (
                        <p className="field-hint payout-warn-text">
                          Missing:{' '}
                          {(payout.completion?.missingLabels ?? ['Account Number']).join(', ')}. Confirm details with
                          the employee before transferring.
                        </p>
                      )}
                      <dl className="invoice-payout-dl">
                        <dt>Bank</dt>
                        <dd>{payout.bank_name || '—'}</dd>
                        <dt>Account name</dt>
                        <dd>{payout.account_name || '—'}</dd>
                        <dt>Account number</dt>
                        <dd className="acct-num-row">
                          <span>{payout.account_number || 'Not provided'}</span>
                          {payout.account_number && (
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => void copyAccountNumber()}
                            >
                              <Copy size={13} />
                              {copiedAcct ? 'Copied' : 'Copy'}
                            </button>
                          )}
                        </dd>
                      </dl>
                      {payout.qr_image && (
                        <div className="invoice-qr-wrap">
                          <button
                            type="button"
                            className="qr-preview-btn"
                            onClick={() => setQrZoom(true)}
                            title="Click to enlarge QR code"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              className="payment-qr"
                              src={payout.qr_image}
                              alt={`Payment QR code for ${payout.account_name}`}
                            />
                            <small>Click QR to enlarge</small>
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="notice">
                      <AlertCircle size={15} />
                      <span>No payment details or QR code on file for this employee yet.</span>
                    </div>
                  )}
                </section>

                <section className="invoice-proof-box">
                  <div className="invoice-box-head">
                    <h3>Upload proof of payment</h3>
                    <span className="cell-sub">PNG / JPEG · max 2 MB</span>
                  </div>
                  <p className="field-hint">
                    Transfer funds manually using the QR or bank details, then attach the receipt or screenshot.
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    className="sr-only-input"
                    aria-label="Upload proof of payment"
                    disabled={busy || readOnly}
                    onChange={(e) => handleProofSelect(e.target.files?.[0])}
                  />
                  {proofPreviewUrl ? (
                    <div className="proof-preview-card">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={proofPreviewUrl}
                        alt="Proof of payment preview"
                        className="payment-receipt"
                      />
                      <div className="proof-preview-meta">
                        <span>{proofFile?.name}</span>
                        <div className="heading-actions">
                          <button
                            type="button"
                            className="button row-action"
                            disabled={busy || readOnly}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Upload size={13} /> Replace
                          </button>
                          <button
                            type="button"
                            className="button row-action danger-button"
                            disabled={busy || readOnly}
                            onClick={removeProof}
                          >
                            <Trash2 size={13} /> Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="proof-dropzone"
                      disabled={busy || readOnly}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={22} />
                      <b>Upload receipt or screenshot</b>
                      <small>Click to browse PNG or JPEG (up to 2 MB)</small>
                    </button>
                  )}
                  {proofError && (
                    <p className="error-inline" role="alert">
                      {proofError}
                    </p>
                  )}

                  <label className="field" style={{ marginTop: 12 }}>
                    <span>Payment reference (optional)</span>
                    <input
                      maxLength={250}
                      placeholder="Bank transfer / InstaPay / GCash ref #"
                      value={reference}
                      disabled={busy || readOnly}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Payment notes (optional)</span>
                    <textarea
                      rows={2}
                      maxLength={2000}
                      value={notes}
                      disabled={busy || readOnly}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  </label>
                </section>
              </div>
            </>
          ) : stage === 'confirmed' && confirmedInvoice ? (
            <div className="pay-confirmed-card" role="status">
              <div className="pay-confirmed-icon">
                <CheckCircle2 size={32} />
              </div>
              <h3>Payment Recorded Successfully</h3>
              <p>
                Invoice <b>{confirmedInvoice.number}</b> for <b>{confirmedInvoice.employee_name}</b> has been locked.
                Only the paid work items in this invoice were removed from future unpaid totals.
              </p>
              <dl className="pay-confirmed-dl">
                <div>
                  <dt>Amount paid</dt>
                  <dd className="tabular">{money(Number(confirmedInvoice.total_cents))}</dd>
                </div>
                <div>
                  <dt>Payment date</dt>
                  <dd>{dateTime(Number(confirmedInvoice.paid_at))}</dd>
                </div>
                <div>
                  <dt>Covered period</dt>
                  <dd>{confirmedInvoice.period_label || periodLabel}</dd>
                </div>
                <div>
                  <dt>Proof of payment</dt>
                  <dd>{confirmedInvoice.has_proof ? 'Attached & archived' : 'Not uploaded yet'}</dd>
                </div>
              </dl>
              <div className="heading-actions" style={{ justifyContent: 'center', marginTop: 8 }}>
                <DownloadButton
                  className="button"
                  href={`/api/invoices/${encodeURIComponent(String(confirmedInvoice.id))}?format=pdf`}
                  filename={`${confirmedInvoice.number}.pdf`}
                  onError={setError}
                >
                  <Download size={15} /> Download Invoice PDF
                </DownloadButton>
                {Boolean(confirmedInvoice.has_proof) && (
                  <DownloadButton
                    className="button"
                    href={`/api/invoices/${encodeURIComponent(String(confirmedInvoice.id))}/proof?download=1`}
                    filename={`${confirmedInvoice.number}-proof.${proofFile?.type === 'image/jpeg' ? 'jpg' : 'png'}`}
                    onError={setError}
                  >
                    <Paperclip size={15} /> Download Proof
                  </DownloadButton>
                )}
              </div>
            </div>
          ) : stage === 'email' && emailPreview ? (
            <div className="invoice-email-stage">
              <div className="invoice-email-meta">
                <div>
                  <small>To</small>
                  <b>
                    {emailPreview.invoice.employee_name} ({emailPreview.preview.to})
                  </b>
                </div>
                <div>
                  <small>From</small>
                  <span>{emailPreview.preview.from}</span>
                </div>
                <div className="meta-span-2">
                  <small>Subject</small>
                  <b>{emailPreview.preview.subject}</b>
                </div>
                <div>
                  <small>Attachments</small>
                  <div className="invoice-attachment-chips">
                    {emailPreview.attachments.map((att) => (
                      <span key={att.filename} className="account-tag">
                        <Paperclip size={12} /> {att.filename} ({Math.max(1, Math.round(att.size_bytes / 1024))} KB)
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <small>Delivery status</small>
                  <div className="invoice-email-status-row">
                    {emailBadge ? (
                      <span className={`badge ${emailBadge.tone}`}>
                        <span />
                        {emailBadge.label}
                      </span>
                    ) : (
                      <span className="badge draft">
                        <span />
                        Not sent yet
                      </span>
                    )}
                    {emailStatus?.attempts ? (
                      <small className="cell-sub">
                        {String(emailStatus.attempts)} attempt{Number(emailStatus.attempts) === 1 ? '' : 's'}
                      </small>
                    ) : null}
                  </div>
                  {emailStatus?.last_error && (
                    <small className="error-text-sm">{String(emailStatus.last_error)}</small>
                  )}
                </div>
              </div>

              {emailPreview.delivery_channel === 'mock_outbox' && (
                <div className="notice quiet">
                  <Mail size={15} />
                  <span>
                    Safe staging mode: confirming records this email in the mock outbox and does not send external email.
                  </span>
                </div>
              )}

              {!emailPreview.has_proof && (
                <div className="notice">
                  <AlertCircle size={15} />
                  <span>No proof of payment image is attached to this invoice yet. You can still send the invoice PDF or close and upload proof first.</span>
                </div>
              )}

              <div className="invoice-email-toolbar">
                <div className="segmented">
                  <button
                    type="button"
                    className={emailView === 'html' ? 'selected' : ''}
                    onClick={() => setEmailView('html')}
                  >
                    Formatted preview
                  </button>
                  <button
                    type="button"
                    className={emailView === 'text' ? 'selected' : ''}
                    onClick={() => setEmailView('text')}
                  >
                    Plain text
                  </button>
                </div>
              </div>

              <div className="wz-preview-frame-wrap">
                {emailView === 'text' ? (
                  <pre className="wz-preview-text">{emailPreview.preview.text}</pre>
                ) : (
                  <iframe
                    title="Paid invoice email preview"
                    className="wz-preview-iframe"
                    sandbox=""
                    srcDoc={emailPreview.preview.html}
                  />
                )}
              </div>
            </div>
          ) : null}
        </div>

        <div className="modal-footer">
          {stage === 'review' && (
            <>
              <button type="button" className="button" disabled={busy} onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="button primary"
                disabled={
                  busy ||
                  loading ||
                  readOnly ||
                  !preview?.total_cents ||
                  Number.isNaN(finalTotalCents) ||
                  finalTotalCents <= 0
                }
                onClick={() => void confirmPayment()}
              >
                {busy ? (
                  <>
                    <LoaderCircle size={15} className="loading-spinner" /> Recording payment…
                  </>
                ) : (
                  <>
                    <Wallet size={15} /> Confirm Payment / Mark as Paid
                  </>
                )}
              </button>
            </>
          )}
          {stage === 'confirmed' && (
            <>
              <button type="button" className="button" onClick={onClose}>
                Done
              </button>
              <button
                type="button"
                className="button primary"
                onClick={() => {
                  setStage('email');
                  if (activeInvoiceId) void loadEmailPreview(activeInvoiceId);
                }}
              >
                <FileText size={15} /> Send Paid Invoice
              </button>
            </>
          )}
          {stage === 'email' && (
            <>
              <button type="button" className="button" disabled={busy} onClick={onClose}>
                Close
              </button>
              {!emailSentAlready && (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy || loading || readOnly || !emailPreview}
                  onClick={() => void sendEmail()}
                >
                  {busy ? (
                    <>
                      <LoaderCircle size={15} className="loading-spinner" /> Sending…
                    </>
                  ) : emailStateKey === 'failed' ? (
                    <>
                      <RefreshCw size={15} /> Retry Sending Paid Invoice
                    </>
                  ) : (
                    <>
                      <Send size={15} /> Confirm &amp; Send Paid Invoice
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {qrZoom && payout?.qr_image && (
        <div
          className="modal-backdrop qr-zoom-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged payment QR code"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setQrZoom(false);
          }}
        >
          <div className="qr-zoom-card">
            <button
              type="button"
              className="icon-button qr-zoom-close"
              aria-label="Close QR preview"
              onClick={() => setQrZoom(false)}
            >
              <X size={20} />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={payout.qr_image} alt={`Payment QR code for ${payout.account_name}`} />
            <p>
              <b>{payout.bank_name}</b> · {payout.account_name}
              {payout.account_number ? ` · ${payout.account_number}` : ''}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
