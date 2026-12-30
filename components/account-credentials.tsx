'use client';
import { useEffect, useState } from 'react';
import { KeyRound, Eye, EyeOff, ExternalLink, Copy, Check } from 'lucide-react';
import { platformUrl } from '@/lib/platform-url';
import styles from './account-credentials.module.css';

type Props = {
  accountId: string;
  isAdmin: boolean;
  workUrl?: string;
  expanded?: boolean;
  onSaved?: () => void;
};
type Login = {
  username: string;
  login_url: string;
  revision?: number;
  rotation_required?: boolean;
  can_update_password?: boolean;
  shared?: boolean;
  password_update_reason?: 'self_claimed' | 'shared' | 'admin_assigned' | 'not_configured';
  unsafe?: boolean;
  configured: boolean;
  shared_setup?: boolean;
  recipients?: { id: string; name: string; email: string; eligible: number }[];
};

async function request(account_id: string, action: string, fields = {}, signal?: AbortSignal) {
  const r = await fetch('/api/accounts/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    signal,
    body: JSON.stringify({ account_id, action, ...fields }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Unable to load account credentials.');
  return j;
}

function LoginFields({ accountId, isAdmin, workUrl, onSaved }: Props) {
  const [login, setLogin] = useState<Login>();
  const [approved, setApproved] = useState(false);
  const [editing, setEditing] = useState(false);
  const [repeat, setRepeat] = useState('');
  const [updated, setUpdated] = useState(false);
  const [copied, setCopied] = useState(false);
  const [secret, setSecret] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [replacement, setReplacement] = useState(''),
    [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request(accountId, 'read', {}, controller.signal)
      .then(setLogin)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [accountId]);
  useEffect(() => {
    if (!secret) return;
    const hide = () => setSecret('');
    const deadline = Date.now() + 30000;
    const tick = setInterval(() => {
      const remaining = Math.ceil((deadline - Date.now()) / 1000);
      if (remaining <= 0) {
        setSecret('');
      } else {
        setSecondsLeft(remaining);
      }
    }, 1000);
    const timer = setTimeout(hide, 30000);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    return () => {
      clearInterval(tick);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
    };
  }, [secret]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  async function copyUsername() {
    const value = login?.username || '';
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = value;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        setCopied(true);
      } catch {
        setError('Could not copy username automatically. Select and copy it manually.');
      }
    }
  }
  function toggleEditor(next: boolean) {
    setSecret('');
    setReplacement('');
    setRepeat('');
    setError('');
    setUpdated(false);
    setEditing(next);
  }
  async function updatePassword() {
    if (!login?.can_update_password || !replacement || replacement !== repeat || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await request(accountId, 'update_password', {
        password: replacement,
        revision: login.revision,
      });
      setLogin({ ...login, revision: result.revision });
      toggleEditor(false);
      setUpdated(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(save: boolean) {
    if (!login) return;
    setError('');
    setBusy(true);
    setSecret('');
    try {
      if (save) {
        await request(accountId, 'save', {
          username: login.username,
          password: replacement,
          login_url: login.login_url,
          revision: login.revision,
          rotated: confirmed,
          ...(approved && login.recipients ? { reviewed_member_ids: login.recipients.map(m => m.id) } : {}),
        });
        setReplacement('');
        onSaved?.();
      } else {
        const result = await request(accountId, 'reveal');
        if (!document.hidden) {
          setSecondsLeft(30);
          setSecret(result.password);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const url = platformUrl(login?.login_url) || platformUrl(workUrl);
  if (isAdmin && login?.shared_setup && !login.recipients)
    return <p role="status">Only the Super Admin can set up a shared login for these assignees.</p>;
  const blocked = login?.recipients?.some(m => !m.eligible);
  return (
    <div className="credentials-body">
      {error && <p role="alert">{error}</p>}
      {!login && !error && <p role="status">Loading login…</p>}
      {login && (
        <>
          {login.unsafe && <p role="alert">Invalid login link. Enter an HTTP or HTTPS URL without credentials.</p>}
          {login.rotation_required && (
            <p role="alert">
              Rotation required. Change the external password and end previous sessions before saving.
            </p>
          )}
          {isAdmin && login.recipients && (
            <section className={styles.review} aria-label="Review shared access">
              <strong>Shared login · {login.recipients.length} assignees</strong>
              <p>Everyone listed below will be able to view the username and password.</p>
              <ul>
                {login.recipients.map(m => (
                  <li key={m.id}>
                    <strong>{m.name}</strong>
                    <span>{m.email}</span>
                    {!m.eligible && <b>Check project membership</b>}
                  </li>
                ))}
              </ul>
              {blocked && <p role="alert">Every assignee must be an active project member before you can save.</p>}
            </section>
          )}
          {(isAdmin || login.configured) && (
            <div className="field">
              <label htmlFor={`cred-user-${accountId}`}>Website username / email</label>
              <div className="credential-copy-row">
                <input
                  id={`cred-user-${accountId}`}
                  autoComplete="off"
                  readOnly={!isAdmin}
                  value={login.username}
                  onChange={(e) => setLogin({ ...login, username: e.target.value })}
                />
                {login.username && (
                  <button
                    type="button"
                    className="button credential-copy-btn"
                    aria-label="Copy username"
                    onClick={() => void copyUsername()}
                  >
                    {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
          {!isAdmin && login.configured && !url && <p>Use the platform link provided by your project manager to sign in.</p>}
          {url.startsWith('http:') && (
            <p>HTTP connection. This site does not encrypt your login details.</p>
          )}
          {url && (
            <a className="button" href={url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} />
              Open working site
            </a>
          )}
          {login.configured && !editing && (
            <>
              {secret && (
                <label className="field">
                  {`Password · hides in ${secondsLeft}s`}
                  <input readOnly autoComplete="off" value={secret} />
                </label>
              )}
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => (secret ? setSecret('') : void submit(false))}
              >
                {secret ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
                {secret ? 'Hide password' : 'Reveal password'}
              </button>
            </>
          )}
          {!isAdmin && !login.can_update_password && login.password_update_reason === 'shared' && (
            <p className="credential-note">
              Shared login managed by your administrator. You cannot change this password directly.
            </p>
          )}
          {!isAdmin && !login.can_update_password && login.password_update_reason === 'admin_assigned' && (
            <p className="credential-note">
              This password is managed by your administrator. Request a reset if you cannot sign in.
            </p>
          )}
          {!isAdmin && login.can_update_password && (
            editing ? (
              <fieldset className="assignment" disabled={busy}>
                <legend>Update Password</legend>
                <p>
                  Change your password on the work site first. This saves a copy in Workzone
                  that your administrator can view. Use a unique work password.
                </p>
                <label className="field">
                  New work site password
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={2000}
                    value={replacement}
                    onChange={(e) => setReplacement(e.target.value)}
                  />
                </label>
                <label className="field">
                  Confirm work site password
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={2000}
                    value={repeat}
                    onChange={(e) => setRepeat(e.target.value)}
                  />
                </label>
                {repeat && repeat !== replacement && <p role="alert">Passwords do not match.</p>}
                <button
                  type="button"
                  className="button primary"
                  disabled={busy || !replacement || repeat !== replacement}
                  onClick={() => void updatePassword()}
                >
                  {busy ? 'Saving…' : 'Save Password'}
                </button>
                <button type="button" className="button" onClick={() => toggleEditor(false)}>
                  Cancel
                </button>
              </fieldset>
            ) : (
              <>
                <p className="credential-note">
                  Updating here saves a copy in Workzone only — change the password on the working site first.
                </p>
                <button type="button" className="button" disabled={busy} onClick={() => toggleEditor(true)}>
                  <KeyRound size={14} aria-hidden="true" /> Update Password
                </button>
                {updated && <p role="status">Password updated in Workzone.</p>}
              </>
            )
          )}
          {isAdmin ? (
            <fieldset className={`assignment ${styles.editor}`}>
              <legend>{login.rotation_required ? 'Rotate credentials' : 'Update credentials'}</legend>
              <label className="field">
                Login URL (optional)
                <input
                  type="url"
                  placeholder="http:// or https://"
                  autoComplete="off"
                  value={login.login_url}
                  onChange={(e) => setLogin({ ...login, login_url: e.target.value })}
                />
              </label>
              <label className="field">
                New website password
                <input
                  autoComplete="new-password"
                  type="password"
                  value={replacement}
                  onChange={(e) => setReplacement(e.target.value)}
                />
              </label>
              {login.rotation_required && (
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />{' '}
                  I changed the password on the external platform and revoked prior sessions.
                </label>
              )}
              {login.recipients && (
                <label className={styles.confirm}>
                  <input type="checkbox" checked={approved} disabled={busy || blocked}
                    onChange={e=>setApproved(e.target.checked)} />
                  Share this login with all {login.recipients.length} listed assignees.
                </label>
              )}
              <button
                type="button"
                className="button primary"
                disabled={
                  busy || !replacement || !login.username || (login.rotation_required && !confirmed) ||
                  (login.shared_setup && (!approved || blocked))
                }
                onClick={() => void submit(true)}
              >
                {login.shared_setup ? 'Save shared credentials' : 'Save credentials'}
              </button>
            </fieldset>
          ) : (
            !login.configured && <p>Use this account to log work. No website login has been saved yet.</p>
          )}
        </>
      )}
    </div>
  );
}

export default function AccountCredentials(props: Props) {
  const [open, setOpen] = useState(!!props.expanded),
    [saved, setSaved] = useState(false);
  return (
    <div className="task-credentials">
      {!props.expanded && (
        <button
          type="button"
          className="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            setSaved(false);
          }}
        >
          <KeyRound size={15} />
          Account credentials
        </button>
      )}
      {open && (
        <LoginFields
          key={props.accountId}
          {...props}
          onSaved={() => {
            setOpen(false);
            setSaved(true);
            props.onSaved?.();
          }}
        />
      )}
      {saved && <p role="status">Credentials saved.</p>}
    </div>
  );
}
