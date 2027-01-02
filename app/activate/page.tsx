'use client';

import '@/app/auth.css';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import {
  AuthActivationSteps,
  AuthShell,
  PasswordInput,
  PasswordStrength,
} from '@/components/auth-shell';

type StatusMessage = { kind: 'error' | 'success'; text: string } | null;

function subscribeHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

function getMissingKeySnapshot() {
  return !/^[a-f0-9]{64}$/.test(window.location.hash.slice(1));
}

function getMissingKeyServerSnapshot() {
  return false;
}

export default function Activation() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [status, setStatus] = useState<StatusMessage>(null);
  const missingKey = useSyncExternalStore(
    subscribeHash,
    getMissingKeySnapshot,
    getMissingKeyServerSnapshot,
  );

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (password.length < 12) {
      setStatus({ kind: 'error', text: 'Use at least 12 characters for your password.' });
      return;
    }
    if (password !== confirmPassword) {
      setStatus({ kind: 'error', text: 'Passwords do not match. Please re-enter them.' });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const r = await fetch('/api/auth/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: location.hash.slice(1), password }),
      });
      if (!r.ok) throw Error((await r.json()).error);
      history.replaceState(null, '', '/activate');
      setDone(true);
      setPassword('');
      setConfirmPassword('');
      setStatus({ kind: 'success', text: 'Password saved. Sign in to complete onboarding.' });
    } catch (err) {
      setStatus({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      brandTitle="You're invited to Workzone"
      brandSubtitle="Create your personal password to activate your employee account."
      brandBody={<AuthActivationSteps step={done ? 2 : 1} />}
      eyebrow="ACCOUNT ACTIVATION"
      title={done ? 'Account activated' : 'Activate your account'}
      subtitle={
        done
          ? 'Your password is set. You can now sign in to Workzone.'
          : 'Choose a strong password of at least 12 characters.'
      }
      notice={
        !done && missingKey
          ? 'Open this page from your administrator’s invitation link. Missing or invalid activation links cannot be submitted.'
          : undefined
      }
      footer={
        !done ? (
          <p className="auth-footer-note">
            Already activated?{' '}
            <Link className="auth-link" href="/login">
              Sign in
            </Link>
          </p>
        ) : undefined
      }
    >
      {done ? (
        <>
          {status && (
            <div role="status" className="auth-alert is-success">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{status.text}</span>
            </div>
          )}
          <Link href="/login" className="button primary auth-submit">
            Continue to sign in
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </>
      ) : (
        <form className="auth-form" onSubmit={handleSubmit}>
          <PasswordInput
            label="New password"
            name="password"
            required
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
            placeholder="At least 12 characters"
            value={password}
            onChange={setPassword}
            disabled={busy}
          />
          <PasswordStrength password={password} confirmPassword={confirmPassword} />
          <PasswordInput
            label="Confirm password"
            name="confirm_password"
            required
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
            placeholder="Re-enter your password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            disabled={busy}
          />
          <button className="button primary auth-submit" type="submit" disabled={busy}>
            {busy ? (
              'Activating account…'
            ) : (
              <>
                Activate account
                <ArrowRight size={16} aria-hidden="true" />
              </>
            )}
          </button>
          {status && (
            <div
              role={status.kind === 'error' ? 'alert' : 'status'}
              className={'auth-alert ' + (status.kind === 'error' ? 'is-error' : 'is-success')}
            >
              {status.kind === 'error' ? (
                <AlertCircle size={16} aria-hidden="true" />
              ) : (
                <CheckCircle2 size={16} aria-hidden="true" />
              )}
              <span>{status.text}</span>
            </div>
          )}
        </form>
      )}
    </AuthShell>
  );
}
