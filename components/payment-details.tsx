'use client';

import { useEffect, useState, type FormEvent } from 'react';

type Payout = {bank_name: string; account_name: string; qr_image: string};
type Proof = {image: string; uploaded_at: number};

async function request<T>(path: string, body?: FormData, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {method: body ? 'POST' : 'GET', body, signal, cache: 'no-store'});
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || 'Unable to access payment details. Please try again.');
  }
  return response.json();
}

function useDetails<T>(path: string) {
  const [detail, setDetail] = useState<{path:string;value:T|null}>();
  const value=detail?.path===path?detail.value:undefined;
  const setValue=(next:T|null)=>setDetail({path,value:next});
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<T | null>(path, undefined, controller.signal).then(next=>{if(!controller.signal.aborted){setDetail({path,value:next});setError('')}}).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [path, version]);
  const status = error ? <p role="alert">{error} <button className="text-button" onClick={() => setVersion(v => v + 1)}>Retry</button></p>
    : value === undefined ? <p role="status">Loading…</p> : null;
  return {value, setValue, refresh: () => {setDetail(undefined);setError('');setVersion(v => v + 1)}, status};
}

export function PaymentFile({label, required, disabled, onChange}: {
  label: string; required?: boolean; disabled?: boolean; onChange?: (file?: File) => void;
}) {
  return <label className="field">{label}<input type="file" name="image" accept="image/png,image/jpeg"
    required={required} disabled={disabled} onChange={event => {
      const input = event.currentTarget, file = input.files?.[0];
      const invalid = !!file && (file.size > 2 * 1024 * 1024 || !['image/png','image/jpeg'].includes(file.type));
      input.setCustomValidity(invalid ? 'Choose a PNG or JPEG image of 2 MB or less.' : '');
      input.reportValidity();
      onChange?.(invalid ? undefined : file);
    }}/><small>PNG or JPEG, up to 2 MB</small></label>;
}

export function PayoutProfile({userId}: {userId?: string}) {
  const path = '/api/profile/payout' + (userId ? '?user=' + encodeURIComponent(userId) : '');
  const {value, setValue, status} = useDetails<Payout>(path);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, body = new FormData(form), image = body.get('image');
    body.delete('image');
    if (image instanceof File && image.size) body.set('qr', image);
    setBusy(true); setError(''); setNotice('');
    try {
      setValue(await request<Payout>(path, body));
      form.reset();
      setNotice('Payment details saved.');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  if (userId) return status ?? (value ? <div className="payout-details">
    <dl><dt>Bank</dt><dd>{value.bank_name}</dd><dt>Account name</dt><dd>{value.account_name}</dd></dl>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="payment-qr" src={value.qr_image} alt={'Payment QR code for ' + value.account_name}/>
  </div> : <p>No payment details on file.</p>);
  return <section className="card contract-card"><h2>Payment details</h2>
    <p>Your coordinator can use these details to send your pay.</p>
    {status ?? <form key={JSON.stringify([value?.bank_name, value?.account_name])} onSubmit={save}>
      <div className="form-grid">
        <label className="field">Bank name<input name="bank_name" required maxLength={150} defaultValue={value?.bank_name} disabled={busy}/></label>
        <label className="field">Account name<input name="account_name" required maxLength={150} defaultValue={value?.account_name} disabled={busy}/></label>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {value && <img className="payment-qr" src={value.qr_image} alt="Saved payment QR code"/>}
      <PaymentFile label={value ? 'Replace QR code' : 'Upload payment QR code'} required={!value} disabled={busy}/>
      {error && <p className="error-inline" role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save payment details'}</button>
    </form>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

export async function uploadProof(invoiceId: string, file: File) {
  const form = new FormData();
  form.set('proof', file);
  await request('/api/invoices/' + encodeURIComponent(invoiceId) + '/proof', form);
}

export function InvoiceProof({invoiceId, isAdmin}: {invoiceId: string; isAdmin: boolean}) {
  const {value, status, refresh} = useDetails<Proof>('/api/invoices/' + encodeURIComponent(invoiceId) + '/proof');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('image');
    if (!(file instanceof File)) return;
    setBusy(true); setError(''); setNotice('');
    try { await uploadProof(invoiceId, file); refresh(); setNotice('Proof of payment saved.'); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="invoice-proof"><h3>Proof of payment</h3>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {status ?? <>{value ? <img className="payment-receipt" src={value.image} alt="Transfer receipt for this invoice"/> : <p>No receipt attached.</p>}
      {isAdmin && <form onSubmit={save}><PaymentFile label={value ? 'Replace receipt' : 'Upload transfer receipt'} required disabled={busy}/>
        <button className="button" disabled={busy}>{busy ? 'Uploading…' : 'Save receipt'}</button></form>}</>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
