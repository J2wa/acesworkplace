'use client';

import '@/app/auth.css';
import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight } from 'lucide-react';
import { AuthShell, AuthSignInFeatures, PasswordInput } from '@/components/auth-shell';
import { InviteSignInNotice } from '@/components/invite-notices';
import LoadingStatus from '@/components/loading-status';
import { sanitizeNextPath } from '@/lib/login-redirect';

export default function LoginForm({
  preview = false,
  nextPath = '/',
}: {
  preview?: boolean;
  nextPath?: string;
}) {
  const [dark, setDark] = useState(false);
  const [form, setForm] = useState<{ email?: string; password?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem('aces-theme');
        const initialDark =
          saved === 'dark'
            ? true
            : saved === 'light'
              ? false
              : document.documentElement.dataset.theme === 'dark' ||
                window.matchMedia('(prefers-color-scheme: dark)').matches;
        setDark(initialDark);
        document.documentElement.dataset.theme = initialDark ? 'dark' : 'light';
      } catch {
        /* ignore storage errors */
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    try {
      localStorage.setItem('aces-theme', next ? 'dark' : 'light');
    } catch {
      /* ignore storage errors */
    }
  }

  return (
    <AuthShell
      dark={dark}
      onToggleTheme={toggleTheme}
      brandTitle="Work thoughtfully. Build intelligently."
      brandSubtitle="One unified workspace for tasks, projects, and Asia/Manila working time."
      brandBody={<AuthSignInFeatures />}
      eyebrow="ACES INTELLIGENCE"
      title="Welcome to Workzone"
      subtitle="Sign in to manage your tasks, projects, and working hours."
      notice={
        preview
          ? 'Isolated review · Use test data only. Changes reset when the server restarts.'
          : undefined
      }
      footer={
        <p className="auth-footer-note">
          Access is managed by your administrator.
          <br />
          All working time uses Asia/Manila (UTC+08).
        </p>
      }
    >
      <form
        className="auth-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const r = await fetch('/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(form),
            });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error);
            window.location.assign(sanitizeNextPath(nextPath));
          } catch (cause) {
            const err = cause as Error;
            setError(err.message);
            setBusy(false);
          }
        }}
      >
        <InviteSignInNotice />
        <label className="field auth-field">
          Email address
          <input
            type="email"
            required
            autoComplete="username"
            placeholder="name@company.com"
            value={form.email ?? ''}
            onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
          />
        </label>
        <PasswordInput
          label="Password"
          required
          autoComplete="current-password"
          placeholder="Enter your password"
          value={form.password ?? ''}
          onChange={(v) => setForm((prev) => ({ ...prev, password: v }))}
          disabled={busy}
        />
        <a href="/reset-password" className="auth-forgot-link">
          Forgot password?
        </a>
        <button className="button primary auth-submit" disabled={busy} type="submit">
          {busy ? (
            <LoadingStatus>Signing in…</LoadingStatus>
          ) : (
            <>
              Sign in
              <ArrowRight size={16} />
            </>
          )}
        </button>
        {error && (
          <div role="alert" className="auth-alert is-error">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </AuthShell>
  );
}
