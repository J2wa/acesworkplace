'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Copy, Download, Trash2, Upload } from 'lucide-react';
import DownloadButton from './download-button';
import type { ProfileCompletion } from '@/lib/profile';

export type Payout = {
  bank_name: string;
  account_name: string;
  account_number?: string;
  qr_image: string;
  completion?: ProfileCompletion;
};
type Proof = { image: string; uploaded_at: number };

async function request<T>(path: string, body?: FormData, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    body,
    signal,
    cache: 'no-store',
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || 'Unable to access payment details. Please try again.');
  }
  return response.json();
}

function useDetails<T>(path: string) {
  const [detail, setDetail] = useState<{ path: string; value: T | null }>();
  const value = detail?.path === path ? detail.value : undefined;
  const setValue = (next: T | null) => setDetail({ path, value: next });
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<T | null>(path, undefined, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) {
          setDetail({ path, value: next });
          setError('');
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [path, version]);
  const status = error ? (
    <p role="alert">
      {error}{' '}
      <button type="button" className="text-button" onClick={() => setVersion((v) => v + 1)}>
        Retry
      </button>
    </p>
  ) : value === undefined ? (
    <p role="status">Loading…</p>
  ) : null;
  return {
    value,
    setValue,
    refresh: () => {
      setDetail(undefined);
      setError('');
      setVersion((v) => v + 1);
    },
    status,
  };
}

export function PaymentFile({
  label,
  required,
  disabled,
  onChange,
}: {
  label: string;
  required?: boolean;
  disabled?: boolean;
  onChange?: (file?: File) => void;
}) {
  return (
    <label className="field">
      {label}
      <input
        type="file"
        name="image"
        accept="image/png,image/jpeg"
        required={required}
        disabled={disabled}
        onChange={(event) => {
          const input = event.currentTarget,
            file = input.files?.[0];
          const invalid =
            !!file &&
            (file.size > 2 * 1024 * 1024 || !['image/png', 'image/jpeg'].includes(file.type));
          input.setCustomValidity(
            invalid ? 'Choose a PNG or JPEG image of 2 MB or less.' : '',
          );
          input.reportValidity();
          onChange?.(invalid ? undefined : file);
        }}
      />
      <small>PNG or JPEG, up to 2 MB</small>
    </label>
  );
}

export function PayoutProfile({
  userId,
  readOnly = false,
  completion,
  focusTrigger,
  focusFieldKey,
  onSaved,
}: {
  userId?: string;
  readOnly?: boolean;
  completion?: ProfileCompletion | null;
  focusTrigger?: number;
  focusFieldKey?: string;
  onSaved?: (payout: Payout) => void;
}) {
  const path = '/api/profile/payout' + (userId ? '?user=' + encodeURIComponent(userId) : '');
  const { value, setValue, status } = useDetails<Payout>(path);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [copied, setCopied] = useState(false);
  const [selectedQr, setSelectedQr] = useState<File | null>(null);
  const [qrPreviewUrl, setQrPreviewUrl] = useState('');
  const qrInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    return () => {
      if (qrPreviewUrl) URL.revokeObjectURL(qrPreviewUrl);
    };
  }, [qrPreviewUrl]);

  useEffect(() => {
    if (!focusTrigger || userId || value === undefined) return;
    let target: HTMLElement | null = null;
    if (focusFieldKey === 'qr_image') {
      target = document.getElementById('payout-qr-upload-btn');
    } else if (focusFieldKey) {
      target = formRef.current?.querySelector<HTMLElement>(`[name="${focusFieldKey}"]`) ?? null;
    }
    if (!target) {
      target = formRef.current?.querySelector<HTMLElement>('[data-missing="true"]') ?? null;
    }
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target?.focus();
  }, [focusTrigger, focusFieldKey, userId, value]);

  function selectQr(file?: File) {
    setError('');
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setError('Choose a PNG or JPEG image of 2 MB or less.');
      return;
    }
    if (qrPreviewUrl) URL.revokeObjectURL(qrPreviewUrl);
    setSelectedQr(file);
    setQrPreviewUrl(URL.createObjectURL(file));
  }

  function clearSelectedQr() {
    if (qrPreviewUrl) URL.revokeObjectURL(qrPreviewUrl);
    setSelectedQr(null);
    setQrPreviewUrl('');
    if (qrInputRef.current) qrInputRef.current.value = '';
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly) return;
    const form = event.currentTarget,
      body = new FormData(form);
    body.delete('image');
    body.set('require_account_number', '1');
    if (selectedQr) body.set('qr', selectedQr);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await request<Payout>(path, body);
      setValue(saved);
      clearSelectedQr();
      setNotice('Payment details saved. Your payout profile is up to date.');
      onSaved?.(saved);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copyNumber(acct: string) {
    try {
      await navigator.clipboard.writeText(acct);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  if (userId) {
    return (
      status ??
      (value ? (
        <div className="payout-details">
          {value.completion && !value.completion.complete && (
            <div className="notice" role="status">
              <AlertCircle size={15} />
              <span>Incomplete payment details — missing: {value.completion.missingLabels.join(', ')}.</span>
            </div>
          )}
          <dl>
            <dt>Bank</dt>
            <dd>{value.bank_name || '—'}</dd>
            <dt>Account name</dt>
            <dd>{value.account_name || '—'}</dd>
            <dt>Account number</dt>
            <dd className="acct-num-row">
              <span>{value.account_number || 'Not provided'}</span>
              {value.account_number && (
                <button type="button" className="text-button" onClick={() => void copyNumber(value.account_number!)}>
                  <Copy size={13} />
                  {copied ? 'Copied' : 'Copy'}
                </button>
              )}
            </dd>
          </dl>
          {value.qr_image && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              className="payment-qr"
              src={value.qr_image}
              alt={'Payment QR code for ' + value.account_name}
            />
          )}
        </div>
      ) : (
        <p>No payment details on file.</p>
      ))
    );
  }

  const effectiveCompletion = value?.completion ?? completion;
  const missingBank = !value?.bank_name?.trim();
  const missingAcctName = !value?.account_name?.trim();
  const missingAcctNum = !value?.account_number || value.account_number.trim().length < 4;
  const missingQr = !value?.qr_image?.startsWith('data:image/');

  return (
    <section id="payment-details-section" className="card contract-card">
      <div className="profile-section-head">
        <div>
          <h2>Payment details</h2>
          <p>Only you and authorized payment administrators can view these payout details.</p>
        </div>
        {effectiveCompletion && (
          <span className={`badge ${effectiveCompletion.complete ? 'active' : 'pending'}`}>
            <span />
            {effectiveCompletion.complete ? 'Profile Complete' : 'Profile Incomplete'}
          </span>
        )}
      </div>

      {status ?? (
        <form
          ref={formRef}
          key={JSON.stringify([value?.bank_name, value?.account_name, value?.account_number])}
          onSubmit={save}
        >
          <div className="form-grid">
            <label className="field">
              <span className="field-label-row">
                Bank name
                {missingBank && <em className="required-tag">Required</em>}
              </span>
              <input
                name="bank_name"
                required
                maxLength={150}
                defaultValue={value?.bank_name ?? ''}
                placeholder="e.g. GCash, BDO, BPI, UnionBank"
                disabled={busy || readOnly}
                data-missing={missingBank ? 'true' : undefined}
              />
            </label>
            <label className="field">
              <span className="field-label-row">
                Account name
                {missingAcctName && <em className="required-tag">Required</em>}
              </span>
              <input
                name="account_name"
                required
                maxLength={150}
                defaultValue={value?.account_name ?? ''}
                placeholder="Full account holder name"
                disabled={busy || readOnly}
                data-missing={missingAcctName ? 'true' : undefined}
              />
            </label>
            <label className="field">
              <span className="field-label-row">
                Account number
                {missingAcctNum && <em className="required-tag">Required</em>}
              </span>
              <input
                name="account_number"
                required
                minLength={4}
                maxLength={64}
                defaultValue={value?.account_number ?? ''}
                placeholder="Bank or e-wallet account number"
                disabled={busy || readOnly}
                data-missing={missingAcctNum ? 'true' : undefined}
              />
            </label>
          </div>

          <div className="field">
            <span className="field-label-row">
              Payment QR code
              {missingQr && <em className="required-tag">Required</em>}
            </span>
            <div className="qr-upload-box">
              {qrPreviewUrl || value?.qr_image ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  className="payment-qr"
                  src={qrPreviewUrl || value?.qr_image}
                  alt={qrPreviewUrl ? 'New payment QR code preview' : 'Saved payment QR code'}
                />
              ) : (
                <div className="qr-empty-placeholder">No QR code uploaded yet</div>
              )}
              <div className="qr-upload-controls">
                <input
                  ref={qrInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only-input"
                  aria-label="Upload payment QR code"
                  disabled={busy || readOnly}
                  data-missing={missingQr ? 'true' : undefined}
                  onChange={(e) => selectQr(e.target.files?.[0])}
                />
                {!readOnly && (
                  <div className="heading-actions">
                    <button
                      id="payout-qr-upload-btn"
                      type="button"
                      className="button row-action"
                      disabled={busy}
                      onClick={() => qrInputRef.current?.click()}
                    >
                      <Upload size={14} />
                      {value?.qr_image || qrPreviewUrl ? 'Replace QR code' : 'Upload QR code'}
                    </button>
                    {selectedQr && (
                      <button
                        type="button"
                        className="button row-action"
                        disabled={busy}
                        onClick={clearSelectedQr}
                      >
                        <Trash2 size={14} /> Cancel selection
                      </button>
                    )}
                  </div>
                )}
                <small>PNG or JPEG, up to 2 MB. Used by administrators for manual payout verification.</small>
              </div>
            </div>
          </div>

          {error && (
            <p className="error-inline" role="alert">
              <AlertCircle size={15} /> {error}
            </p>
          )}
          {notice && (
            <p className="notice success" role="status">
              <CheckCircle2 size={15} /> {notice}
            </p>
          )}
          {!readOnly && (
            <button className="button primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save payment details'}
            </button>
          )}
        </form>
      )}
    </section>
  );
}

export async function uploadProof(invoiceId: string, file: File) {
  const form = new FormData();
  form.set('proof', file);
  await request('/api/invoices/' + encodeURIComponent(invoiceId) + '/proof', form);
}

export function InvoiceProof({
  invoiceId,
  invoiceNumber,
  isAdmin,
  readOnly = false,
}: {
  invoiceId: string;
  invoiceNumber?: string;
  isAdmin: boolean;
  readOnly?: boolean;
}) {
  const { value, status, refresh } = useDetails<Proof>(
    '/api/invoices/' + encodeURIComponent(invoiceId) + '/proof',
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly) return;
    const file = new FormData(event.currentTarget).get('image');
    if (!(file instanceof File)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await uploadProof(invoiceId, file);
      refresh();
      setNotice('Proof of payment saved.');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const proofExt = value?.image?.startsWith('data:image/jpeg') ? 'jpg' : 'png';
  return (
    <section className="invoice-proof">
      <div className="profile-section-head">
        <h3>Proof of payment</h3>
        {value && (
          <DownloadButton
            className="button row-action"
            href={'/api/invoices/' + encodeURIComponent(invoiceId) + '/proof?download=1'}
            filename={`${invoiceNumber || invoiceId}-proof.${proofExt}`}
            onError={setError}
          >
            <Download size={14} /> Download proof
          </DownloadButton>
        )}
      </div>
      {status ?? (
        <>
          {value ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              className="payment-receipt"
              src={value.image}
              alt="Transfer receipt for this invoice"
            />
          ) : (
            <p>No receipt attached.</p>
          )}
          {isAdmin && !readOnly && (
            <form onSubmit={save}>
              <PaymentFile
                label={value ? 'Replace receipt' : 'Upload transfer receipt'}
                required
                disabled={busy}
              />
              <button className="button" disabled={busy}>
                {busy ? 'Uploading…' : 'Save receipt'}
              </button>
            </form>
          )}
        </>
      )}
      {error && (
        <p className="error-inline" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
