'use client';

import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  Check,
  Circle,
  Clock3,
  Eye,
  EyeOff,
  FolderKanban,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';

const themeListeners = new Set<() => void>();

function subscribeTheme(listener: () => void) {
  themeListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    themeListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readStoredDark() {
  try {
    return localStorage.getItem('aces-theme') === 'dark';
  } catch {
    return false;
  }
}

function getServerDark() {
  return false;
}

export type AuthShellProps = {
  dark?: boolean;
  onToggleTheme?: () => void;
  wide?: boolean;
  brandTitle: string;
  brandSubtitle: string;
  brandBody: React.ReactNode;
  eyebrow: string;
  title: string;
  subtitle?: string;
  notice?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
};

export function AuthShell({
  dark: controlledDark,
  onToggleTheme,
  wide = false,
  brandTitle,
  brandSubtitle,
  brandBody,
  eyebrow,
  title,
  subtitle,
  notice,
  children,
  footer,
}: AuthShellProps) {
  const storedDark = useSyncExternalStore(subscribeTheme, readStoredDark, getServerDark);
  const isControlled = typeof controlledDark === 'boolean' && typeof onToggleTheme === 'function';
  const isDark = isControlled ? controlledDark : storedDark;

  useEffect(() => {
    if (isControlled) return;
    document.documentElement.dataset.theme = storedDark ? 'dark' : 'light';
  }, [isControlled, storedDark]);

  function handleToggleTheme() {
    if (isControlled && onToggleTheme) {
      onToggleTheme();
      return;
    }
    const next = !storedDark;
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    try {
      localStorage.setItem('aces-theme', next ? 'dark' : 'light');
    } catch {
      // Ignore storage failures in restricted browsing contexts.
    }
    themeListeners.forEach((listener) => listener());
  }

  const themeLabel = isDark ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <main className={'auth-shell' + (wide ? ' is-wide' : '')}>
      <aside className="auth-brand" aria-label="ACES Intelligence Workzone">
        <div className="auth-brand-top">
          <aces-logo
            className="aces-logo auth-brand-logo"
            size="76"
            theme="dark"
            wordmark="show"
            data-animate="intro"
          />
          <span className="auth-brand-wordmark">ACES INTELLIGENCE</span>
        </div>

        <div className="auth-mobile-bar">
          <div className="auth-mobile-lockup">
            <aces-logo
              className="aces-logo auth-mobile-logo"
              size="46"
              theme="dark"
              wordmark="hide"
              data-animate="none"
            />
            <div className="auth-mobile-text">
              <span className="auth-mobile-eyebrow">ACES INTELLIGENCE</span>
              <strong>Workzone</strong>
            </div>
          </div>
          <button
            type="button"
            className="auth-theme-btn auth-theme-btn--brand"
            title={themeLabel}
            aria-label="Toggle color theme"
            onClick={handleToggleTheme}
          >
            {isDark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
        </div>

        <div className="auth-brand-copy">
          <h2>{brandTitle}</h2>
          <p>{brandSubtitle}</p>
          <div className="auth-brand-body">{brandBody}</div>
        </div>

        <div className="auth-status-pill">
          <span className="auth-status-dot" aria-hidden="true" />
          <span>ACES Workzone · Asia/Manila (UTC+08)</span>
        </div>
      </aside>

      <section className="auth-main">
        <div className="auth-topbar">
          <button
            type="button"
            className="auth-theme-btn"
            title={themeLabel}
            aria-label="Toggle color theme"
            onClick={handleToggleTheme}
          >
            {isDark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
        </div>

        <div className="auth-card">
          <div className="auth-card-head">
            <span className="auth-eyebrow">{eyebrow}</span>
            <h1>{title}</h1>
            {subtitle && <p className="auth-subtitle">{subtitle}</p>}
          </div>

          {notice && (
            <div className="auth-alert is-warning" role="status">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {children}

          {footer && <div className="auth-card-footer">{footer}</div>}
        </div>
      </section>
    </main>
  );
}

export function AuthSignInFeatures() {
  return (
    <ul className="auth-feature-list">
      <li className="auth-feature-item">
        <span className="auth-feature-icon" aria-hidden="true">
          <Clock3 size={18} />
        </span>
        <div>
          <strong>Task &amp; Time Tracking</strong>
          <span>Log tasks and track focus sessions on Manila time.</span>
        </div>
      </li>
      <li className="auth-feature-item">
        <span className="auth-feature-icon" aria-hidden="true">
          <FolderKanban size={18} />
        </span>
        <div>
          <strong>Project &amp; Account Hub</strong>
          <span>Keep projects, accounts, and approvals organized.</span>
        </div>
      </li>
      <li className="auth-feature-item">
        <span className="auth-feature-icon" aria-hidden="true">
          <ShieldCheck size={18} />
        </span>
        <div>
          <strong>Verified Payroll &amp; Reports</strong>
          <span>Accurate weekly timesheets, reviews, and exports.</span>
        </div>
      </li>
    </ul>
  );
}

export function AuthActivationSteps({ step }: { step: 1 | 2 }) {
  const steps = [
    { num: 1, label: 'Create password' },
    { num: 2, label: 'Sign in to Workzone' },
    { num: 3, label: 'Complete onboarding' },
  ];

  return (
    <ol className="auth-steps" aria-label="Activation progress">
      {steps.map((item) => {
        const isDone = item.num < step;
        const isActive = item.num === step;
        const stateClass = isDone ? 'is-done' : isActive ? 'is-active' : 'is-upcoming';
        return (
          <li key={item.num} className={'auth-step ' + stateClass}>
            <span className="auth-step-marker" aria-hidden="true">
              {isDone ? <Check size={13} /> : null}
            </span>
            <span className="auth-step-label">
              {item.num}. {item.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function AuthOnboardingSteps({
  needsPassword,
  passwordSaved,
  needsSignature,
}: {
  needsPassword: boolean;
  passwordSaved: boolean;
  needsSignature: boolean;
}) {
  const passwordDone = !needsPassword || passwordSaved;
  const steps = [
    { num: 1, label: 'Account active', state: 'is-done' },
    { num: 2, label: 'Update password', state: passwordDone ? 'is-done' : 'is-active' },
    {
      num: 3,
      label: 'Sign agreement',
      state: !needsSignature ? 'is-done' : passwordDone ? 'is-active' : 'is-upcoming',
    },
    { num: 4, label: 'Open Workzone', state: 'is-upcoming' },
  ];

  return (
    <ol className="auth-steps" aria-label="Onboarding progress">
      {steps.map((item) => (
        <li key={item.num} className={'auth-step ' + item.state}>
          <span className="auth-step-marker" aria-hidden="true">
            {item.state === 'is-done' ? <Check size={13} /> : null}
          </span>
          <span className="auth-step-label">
            {item.num}. {item.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

export type PasswordInputProps = {
  label: string;
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  autoComplete?: string;
  placeholder?: string;
  disabled?: boolean;
};

export function PasswordInput({
  label,
  id,
  name,
  value,
  onChange,
  required,
  minLength,
  maxLength,
  autoComplete,
  placeholder,
  disabled,
}: PasswordInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);

  return (
    <label className="field auth-field" htmlFor={inputId}>
      <span>{label}</span>
      <span className="auth-input-wrap">
        <input
          id={inputId}
          name={name}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required={required}
          minLength={minLength}
          maxLength={maxLength}
          autoComplete={autoComplete}
          placeholder={placeholder}
          disabled={disabled}
        />
        <button
          type="button"
          className="auth-eye-btn"
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
          disabled={disabled}
        >
          {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      </span>
    </label>
  );
}

export function PasswordStrength({
  password,
  confirmPassword,
}: {
  password: string;
  confirmPassword: string;
}) {
  const hasMinLength = password.length >= 12;
  const hasLettersAndNumbers = /[A-Za-z]/.test(password) && /\d/.test(password);
  const hasBonus = /[^A-Za-z0-9]/.test(password) || password.length >= 16;
  const matches = password.length > 0 && confirmPassword.length > 0 && password === confirmPassword;

  let score = 0;
  if (password.length > 0) {
    if (!hasMinLength) score = 1;
    else if (hasLettersAndNumbers && hasBonus) score = 4;
    else if (hasLettersAndNumbers) score = 3;
    else score = 2;
  }

  const labels = ['Enter a password', 'Too short', 'Fair', 'Good', 'Strong'];
  const tones = ['empty', 'weak', 'fair', 'good', 'strong'];
  const tone = tones[score];

  const checks = [
    { ok: hasMinLength, text: 'At least 12 characters' },
    { ok: hasLettersAndNumbers, text: 'Letters & numbers' },
    { ok: matches, text: 'Passwords match' },
  ];

  return (
    <div className="auth-strength" aria-live="polite">
      <div className="auth-strength-head">
        <div className="auth-strength-bars" aria-hidden="true">
          {[1, 2, 3, 4].map((index) => (
            <span
              key={index}
              className={'auth-strength-bar' + (score >= index ? ' is-filled is-' + tone : '')}
            />
          ))}
        </div>
        <span className={'auth-strength-label is-' + tone}>{labels[score]}</span>
      </div>
      <ul className="auth-checklist">
        {checks.map((item) => (
          <li key={item.text} className={item.ok ? 'is-met' : undefined}>
            {item.ok ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <Circle size={12} aria-hidden="true" />
            )}
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
