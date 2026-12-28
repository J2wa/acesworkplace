'use client';
import { useEffect, useState } from 'react';
import { KeyRound, Eye, EyeOff, ExternalLink } from 'lucide-react';
import { platformUrl } from '@/lib/platform-url';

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
  unsafe?: boolean;
  configured: boolean;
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
  const [editing, setEditing] = useState(false);
  const [repeat, setRepeat] = useState('');
  const [updated, setUpdated] = useState(false);
  const [secret, setSecret] = useState(''),
    [replacement, setReplacement] = useState(''),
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
    const timer = setTimeout(hide, 30000);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
    };
  }, [secret]);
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
        });
        setReplacement('');
        onSaved?.();
      } else {
        const result = await request(accountId, 'reveal');
        if (!document.hidden) setSecret(result.password);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const url = platformUrl(login?.login_url) || platformUrl(workUrl);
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
          <label className="field">
            Website username / email
            <input
              autoComplete="off"
              readOnly={!isAdmin}
              value={login.username}
              onChange={(e) => setLogin({ ...login, username: e.target.value })}
            />
          </label>
          {!isAdmin && !url && <p>Use the platform link provided by your project manager to sign in.</p>}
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
                  Password · hides after 30 seconds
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
                <button type="button" className="button" disabled={busy} onClick={() => toggleEditor(true)}>
                  <KeyRound size={14} aria-hidden="true" /> Update Password
                </button>
                {updated && <p role="status">Password updated in Workzone.</p>}
              </>
            )
          )}
          {isAdmin ? (
            <fieldset className="assignment">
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
              <button
                type="button"
                className="button primary"
                disabled={
                  busy || !replacement || !login.username || (login.rotation_required && !confirmed)
                }
                onClick={() => void submit(true)}
              >
                Save credentials
              </button>
            </fieldset>
          ) : (
            !login.configured && <p>No credentials added yet. Ask your administrator.</p>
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
