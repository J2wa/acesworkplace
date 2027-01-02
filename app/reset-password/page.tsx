'use client';

import '@/app/auth.css';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AuthShell, AuthSignInFeatures, PasswordInput } from '@/components/auth-shell';

type Step = 'loading' | 'request' | 'sent' | 'reset' | 'done' | 'invalid';

const copy = {
  loading: ['Password recovery', 'Checking your link…'],
  request: ['Forgot your password?', 'Enter the email address you use to sign in to Workzone.'],
  sent: ['Check your email', 'If the address belongs to an active account with a password, we’ll send a link that works once and expires in 30 minutes.'],
  reset: ['Choose a new password', 'Use 12 to 128 characters. Saving your password signs you out on all devices.'],
  done: ['Password updated', 'Sign in again with your new password.'],
  invalid: ['Link unavailable', 'This link is invalid or has expired. Request a new one to continue.'],
};

export default function Recovery() {
  const [step, setStep] = useState<Step>('loading');
  const [token, setToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // Keep the fragment out of requests, history and storage, including in strict mode.
    const frame = requestAnimationFrame(() => {
      const key = window.location.hash.slice(1);
      if (!key) return setStep('request');
      window.history.replaceState(window.history.state, '', '/reset-password');
      if (!/^[a-f0-9]{64}$/.test(key)) return setStep('invalid');
      setToken(key);
      setStep('reset');
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const reset = step === 'reset';
    if (reset && confirm !== password) return setError('The passwords do not match.');
    setBusy(true);
    setError('');
    try {
      const response = await fetch(reset ? '/api/auth/reset-password' : '/api/auth/forgot-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reset ? { token, password } : { email: email.trim() }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        setError(result.error || 'Please try again.');
        return;
      }
      setToken('');
      setPassword('');
      setConfirm('');
      setStep(reset ? 'done' : 'sent');
    } catch {
      setError('Could not reach Workzone. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const [title, subtitle] = copy[step];
  return <AuthShell brandTitle="Work thoughtfully. Build intelligently."
    brandSubtitle="One unified workspace for tasks, projects, and Asia/Manila working time."
    brandBody={<AuthSignInFeatures />} eyebrow="ACES WORKZONE" title={title} subtitle={subtitle}
    footer={<p className="auth-footer-note"><Link href="/login">Back to sign in</Link></p>}>
    <div aria-live="polite" className="auth-form">
      {step === 'sent' && <p role="status">Check your spam folder. If the email doesn’t arrive within a few minutes, contact your administrator.</p>}
      {step === 'done' && <Link className="button primary auth-submit" href="/login">Sign in</Link>}
      {(step === 'request' || step === 'reset') &&
        <form className="auth-form" onSubmit={submit}>
          {step === 'request' ?
            <label className="field auth-field">Email address
              <input type="email" required maxLength={254} autoComplete="username" placeholder="name@company.com"
                disabled={busy} value={email} onChange={e => setEmail(e.target.value)}/>
            </label> : <>
            <PasswordInput label="New password" required minLength={12} maxLength={128}
              autoComplete="new-password" value={password} onChange={setPassword} disabled={busy}/>
            <PasswordInput label="Confirm new password" required minLength={12} maxLength={128}
              autoComplete="new-password" value={confirm} onChange={setConfirm} disabled={busy}/>
          </>}
          {error && <div className="auth-alert is-error" role="alert">{error}</div>}
          <button className="button primary auth-submit" disabled={busy} type="submit">
            {busy ? 'Please wait…' : step === 'request' ? 'Send reset link' : 'Save new password'}
          </button>
        </form>}
      {(step === 'sent' || step === 'invalid' || (step === 'reset' && error)) &&
        <button type="button" className="button" disabled={busy} onClick={() => {
          setToken(''); setPassword(''); setConfirm(''); setError(''); setStep('request');
        }}>Request another link</button>}
    </div>
  </AuthShell>;
}
