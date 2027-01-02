'use client';

import '@/app/auth.css';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, MailCheck, ShieldCheck } from 'lucide-react';
import {
  AuthActivationSteps,
  AuthShell,
  PasswordInput,
  PasswordStrength,
} from '@/components/auth-shell';

type InspectData = {
  valid: boolean;
  onboardingId: string;
  name: string;
  maskedEmail: string;
  identityResolution: 'new_pending_account' | 'existing_verified_link';
  needsPassword: boolean;
  canReuseCareersVerification: boolean;
  requiresContractSignature: boolean;
  targetProjectName: string | null;
  targetProjectRole: string | null;
  expiresAt: number;
};

export default function OnboardPage() {
  const [tokenKey, setTokenKey] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<InspectData | null>(null);
  const [confirmEmail, setConfirmEmail] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ signedIn: boolean; status: string; requiresContract: boolean } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function init() {
      const raw = window.location.hash.slice(1).trim();
      if (!/^[a-f0-9]{64}$/.test(raw)) {
        if (!cancelled) {
          setLoading(false);
          setError('Open this page from your official ACES onboarding link. Missing or invalid links cannot be used.');
        }
        return;
      }
      if (!cancelled) setTokenKey(raw);
      try {
        const res = await fetch('/api/recruitment/onboard/inspect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: raw }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'This onboarding link is unavailable.');
        if (!cancelled) setInfo(data as InspectData);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to validate onboarding link.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    const timer = window.setTimeout(() => {
      void init();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!info || !tokenKey) return;
    if (!confirmEmail) {
      setError('Confirm ownership of the invited email address to continue.');
      return;
    }
    if (info.needsPassword) {
      if (password.length < 12) {
        setError('Choose a password with at least 12 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please re-enter them.');
        return;
      }
    }

    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/recruitment/onboard/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: tokenKey,
          confirmEmailOwnership: true,
          ...(info.needsPassword ? { password } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to complete onboarding.');
      history.replaceState(null, '', '/onboard');
      setPassword('');
      setConfirmPassword('');
      setDone({
        signedIn: Boolean(data.user),
        status: String(data.status || 'contract_pending'),
        requiresContract: Boolean(data.requiresContractSignature),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete onboarding.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      brandTitle="Welcome to ACES Workzone"
      brandSubtitle="Verify your email and complete your secure onboarding."
      brandBody={<AuthActivationSteps step={done ? 2 : 1} />}
      eyebrow="UNIFIED ONBOARDING"
      title={
        done
          ? 'Email verified'
          : info
            ? `Welcome, ${info.name}`
            : 'Complete your onboarding'
      }
      subtitle={
        done
          ? done.requiresContract
            ? 'Next, review and personally sign your independent contractor agreement in Workzone.'
            : 'Your verification is complete. An administrator will finalize activation.'
          : info
            ? info.needsPassword
              ? 'Confirm your email ownership and create your own password.'
              : 'Confirm your email ownership to link this onboarding. Your existing password stays unchanged.'
            : 'Validating your secure single-use invitation link…'
      }
      footer={
        !done ? (
          <p className="auth-footer-note">
            Already onboarded?{' '}
            <Link className="auth-link" href="/login">
              Sign in to Workzone
            </Link>
          </p>
        ) : undefined
      }
    >
      {loading && <p role="status">Checking your onboarding link…</p>}

      {!loading && error && !info && (
        <div role="alert" className="auth-alert is-error">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {done && (
        <div className="auth-form">
          <div role="status" className="auth-alert is-success">
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>
              {done.signedIn
                ? 'Your account is verified and you are signed in. Continue to review your contract and onboarding status.'
                : 'Email verification synced across Careers and Workzone. Sign in with your existing password to continue.'}
            </span>
          </div>
          <Link href={done.signedIn ? '/' : '/login'} className="button primary auth-submit">
            {done.signedIn ? 'Continue to onboarding' : 'Sign in to Workzone'}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      )}

      {!loading && info && !done && (
        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="notice quiet" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <MailCheck size={16} aria-hidden="true" />
              <strong>Invited email: {info.maskedEmail}</strong>
            </div>
            {info.targetProjectName && (
              <small>
                Intended project: <b>{info.targetProjectName}</b> ({info.targetProjectRole || 'Contributor'}) — access stays locked until all onboarding gates and final approval pass.
              </small>
            )}
            <small>
              <ShieldCheck size={13} style={{ display: 'inline', marginRight: 4 }} aria-hidden="true" />
              {info.canReuseCareersVerification
                ? 'Your existing verified Careers identity binding will be synchronized automatically.'
                : 'Completing this single-use link verifies mailbox control across both Careers and Workzone.'}
            </small>
          </div>

          <label className="popover-check" style={{ padding: '8px 0' }}>
            <input
              type="checkbox"
              checked={confirmEmail}
              disabled={busy}
              onChange={(e) => setConfirmEmail(e.target.checked)}
              required
            />
            <span>I confirm that I control {info.maskedEmail} and opened this link directly.</span>
          </label>

          {info.needsPassword ? (
            <>
              <PasswordInput
                label="Create your password"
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
            </>
          ) : (
            <p className="auth-footer-note">
              You already have an active Workzone account. Your current password and role will be preserved.
            </p>
          )}

          {error && (
            <div role="alert" className="auth-alert is-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button className="button primary auth-submit" type="submit" disabled={busy}>
            {busy ? 'Completing verification…' : 'Verify email & continue'}
            {!busy && <ArrowRight size={16} aria-hidden="true" />}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
