'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { UserPlus, Mail, Users, Link2, X, Copy, RefreshCw } from 'lucide-react';
import styles from './project-invites.module.css';

type Invite = {
  id: string;
  email: string | null;
  used: number;
  joined: number;
  capacity: number;
  state: string;
  expires: number;
  created: number;
};
type Details = {
  next: 'signin' | 'register' | 'onboarding' | 'unavailable' | null;
  name: string;
  personal: boolean;
  signedIn: boolean;
  match: boolean;
  expires: number;
  full: boolean;
};
const pendingKey = 'workzone.projectInvite';
function pendingToken() {
  try {
    return sessionStorage.getItem(pendingKey);
  } catch {
    return null;
  }
}
class InviteConflict extends Error {}
async function request<T>(route: string, body: object): Promise<T> {
  const r = await fetch('/api/project-invites/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (r.status === 409) throw new InviteConflict(result.error);
  if (!r.ok) throw new Error(result.error || 'Please try again.');
  return result;
}
const showDate = (time: number) =>
  new Date(time).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const tabs = [
  ['Invite by Email', Mail],
  ['Bulk Invite', Users],
  ['Copy Invite Link', Link2],
] as const;
function historyState(item: Invite, now: number) {
  if (item.joined === item.capacity) return 'Joined';
  if (item.state === 'revoked') return 'Revoked';
  if (item.state === 'failed') return 'Send failed';
  if (item.expires <= now) return 'Expired';
  if (item.used === item.capacity) return 'Onboarding';
  return item.state === 'shared' ? 'Active' : item.state === 'sent' ? 'Sent' : 'Sending';
}

export default function ProjectInvites({ projectId, name }: { projectId: string; name: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button
        type="button"
        className="button row-action"
        onClick={() => {
          setOpened(true);
          ref.current?.showModal();
        }}
      >
        <UserPlus size={16} />
        Invite Members
      </button>
      <dialog
        className={styles.dialog}
        ref={ref}
        aria-label={'Invite members to ' + name}
        onClose={() => setOpened(false)}
      >
        {opened && (
          <InviteForm
            key={projectId}
            projectId={projectId}
            name={name}
            close={() => ref.current?.close()}
          />
        )}
      </dialog>
    </>
  );
}

function InviteForm({ projectId, name, close }: { projectId: string; name: string; close: () => void }) {
  const [tab, change] = useState(0),
    [single, setSingle] = useState(''),
    [bulk, setBulk] = useState('');
  const [days, setDays] = useState('7'),
    [limit, setLimit] = useState('10');
  const [link, setLink] = useState(''),
    [status, setStatus] = useState(''),
    [error, setError] = useState('');
  const [busy, setBusy] = useState(false),
    [items, setItems] = useState<Invite[]>([]),
    [now, setNow] = useState(0);
  const [page, setPage] = useState(0),
    [revoke, setRevoke] = useState('');
  const addresses = [
    ...new Set(
      (tab === 0 ? [single] : bulk.split(/[\s,;]+/)).map((v) => v.trim().toLowerCase()).filter(Boolean),
    ),
  ];
  const seq = useRef(0);
  const history = useCallback(() => {
    const current = ++seq.current;
    return request<{ items: Invite[] }>('manage', { action: 'list', projectId })
      .then((result) => {
        if (current !== seq.current) return;
        setItems(result.items);
        setNow(Date.now());
      })
      .catch(() => {
        if (current === seq.current)
          setError('Could not load invitation history. Refresh to try again.');
      });
  }, [projectId]);
  useEffect(() => {
    void history();
  }, [history]);
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Invite link copied. Save it before closing this window.');
    } catch {
      setStatus('Select and copy the link below before closing this window.');
    }
  }
  async function run(remove?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      if (remove) {
        await request('manage', { action: 'revoke', projectId, id: remove });
        setRevoke('');
        setLink('');
        setStatus('Invitation revoked. Existing members keep their access.');
      } else if (tab === 2) {
        const result = await request<{ url: string }>('manage', {
          action: 'share',
          projectId,
          days: Number(days),
          limit: Number(limit),
        });
        setLink(result.url);
        await copy(result.url);
      } else {
        const result = await request<{ sent: number }>('manage', {
          action: 'email',
          projectId,
          emails: addresses,
          days: Number(days),
        });
        setStatus(
          result.sent === 1 ? 'Invitation sent.' : result.sent + ' invitations sent individually.',
        );
        if (tab === 0) setSingle('');
        else setBulk('');
      }
      if (!remove) setPage(0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await history();
      setBusy(false);
    }
  }
  return (
    <div className={styles.panel}>
      <div className={styles.heading}>
        <div>
          <h2>Invite members</h2>
          <p>{name} · Contributor</p>
        </div>
        <button type="button" aria-label="Close invitations" className="icon-button" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <div className={styles.tabs}>
        {tabs.map(([label, Icon], i) => (
          <button
            type="button"
            key={label}
            disabled={busy}
            aria-pressed={i === tab}
            onClick={() => {
              change(i);
              setStatus('');
              setError('');
            }}
          >
            <Icon size={18} />
            {label}
          </button>
        ))}
      </div>
      <form
        className={styles.stack}
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        {tab === 0 ? (
          <label>
            Email address
            <input
              required
              autoComplete="off"
              type="email"
              value={single}
              placeholder="name@example.com"
              onChange={(e) => setSingle(e.target.value)}
            />
          </label>
        ) : tab === 1 ? (
          <>
            <label>
              Email addresses
              <textarea
                required
                rows={4}
                placeholder="Separate emails with commas, spaces or new lines"
                value={bulk}
                onChange={(e) => setBulk(e.target.value)}
              />
            </label>
            <p>{addresses.length} of 50 unique addresses. Each person receives a private link.</p>
          </>
        ) : (
          <p>
            Anyone with this link can join as a contributor after signing in and meeting the project
            requirements. New users must verify their email.
          </p>
        )}
        <div className={styles.options}>
          <label>
            Expires in
            <select value={days} onChange={(e) => setDays(e.target.value)}>
              {[1, 3, 7, 14, 30].map((d) => (
                <option key={d} value={d}>
                  {d} {d === 1 ? 'day' : 'days'}
                </option>
              ))}
            </select>
          </label>
          {tab === 2 && (
            <label>
              Places (1–200)
              <input
                type="number"
                inputMode="numeric"
                required
                min="1"
                max="200"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
              />
            </label>
          )}
        </div>
        <button
          className="button primary"
          disabled={busy || (tab !== 2 && (!addresses.length || addresses.length > 50))}
        >
          {busy
            ? 'Working…'
            : tab === 2
              ? link
                ? 'Create another link'
                : 'Create & copy link'
              : tab === 1
                ? 'Send invitations (' + addresses.length + ')'
                : 'Send invitation'}
        </button>
        {tab === 2 && link && (
          <div className={styles.link}>
            <input
              readOnly
              aria-label="Shareable invite link"
              value={link}
              onFocus={(e) => e.target.select()}
            />
            <button type="button" className="button" onClick={() => void copy(link)}>
              <Copy size={16} />
              Copy
            </button>
          </div>
        )}
      </form>
      {status && (
        <p role="status" className={styles.success}>
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <section className={styles.history}>
        <div className={styles.heading}>
          <h3>Invitations ({items.length})</h3>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            aria-label="Refresh invitations"
            onClick={() => {
              setError('');
              void history();
            }}
          >
            <RefreshCw size={16} />
          </button>
        </div>
        {!items.length && <p>No invitations yet.</p>}
        {items.slice(page * 5, page * 5 + 5).map((item) => {
          const state = historyState(item, now);
          return (
            <div key={item.id} className={styles.record}>
              <div>
                <strong>{item.email || 'Shared link · ' + item.id.slice(0, 6)}</strong>
                <p>
                  {state} · {item.joined}/{item.capacity} joined
                  {item.used > item.joined ? ' · ' + (item.used - item.joined) + ' reserved' : ''}
                </p>
                <p>
                  Created {showDate(item.created)} · Expires {showDate(item.expires)}
                </p>
              </div>
              {['Active', 'Sent', 'Sending', 'Onboarding'].includes(state) &&
                (revoke === item.id ? (
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      className="button"
                      onClick={() => void run(item.id)}
                    >
                      Confirm revoke
                    </button>
                    <button type="button" className="button" onClick={() => setRevoke('')}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    className="button"
                    onClick={() => setRevoke(item.id)}
                  >
                    Revoke
                  </button>
                ))}
            </div>
          );
        })}
        {items.length > 5 && (
          <div className={styles.heading}>
            <button type="button" className="button" disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button
              type="button"
              className="button"
              disabled={(page + 1) * 5 >= items.length}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

export function InviteSignInNotice() {
  const [name, setName] = useState('');
  useEffect(() => {
    const token = pendingToken();
    if (!token) return;
    let current = true;
    request<Details>('guest', { action: 'inspect', token })
      .then((data) => {
        if (current && !data.signedIn) setName(data.name);
      })
      .catch(() => {
        /* Ordinary sign-in stays available if the invite has expired. */
      });
    return () => {
      current = false;
    };
  }, []);
  if (!name) return null;
  return (
    <div className={styles.signIn} role="status">
      <strong>Invitation to {name}</strong>
      Sign in with the invited email, then select Join project. Your other projects stay assigned.
    </div>
  );
}

export function PendingInvite() {
  const router = useRouter();
  const [pending, setPending] = useState<{ token: string; name: string }>();
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const token = pendingToken();
    if (!token) return;
    let current = true;
    request<Details>('guest', { action: 'inspect', token })
      .then((info) => {
        if (current && info.match && info.signedIn) setPending({ token, name: info.name });
        else if (current) setError('Sign in with the invited email to join this project.');
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, []);
  if (!pending && !error) return null;
  return (
    <section className={styles.banner}>
      {pending && (
        <>
          <strong>Invitation to {pending.name}</strong>
          <button
            className="button primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const data = await request<{ projectId: string }>('accept', { token: pending.token });
                sessionStorage.removeItem(pendingKey);
                router.push('/projects/' + encodeURIComponent(data.projectId));
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            Join project
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        className="button"
        disabled={busy}
        onClick={() => {
          sessionStorage.removeItem(pendingKey);
          setPending(undefined);
          setError('');
        }}
      >
        Dismiss
      </button>
    </section>
  );
}

export function JoinProject() {
  const router = useRouter();
  const [info, setInfo] = useState<Details>(),
    [token, setToken] = useState('');
  const [name, setName] = useState(''),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false);
  const continueWith = useCallback(
    (secret: string) => {
      try {
        sessionStorage.setItem(pendingKey, secret);
      } catch {
        throw new Error('Open the invitation in a browser with site storage enabled to continue.');
      }
      router.replace('/');
    },
    [router],
  );
  const inspect = useCallback(
    (secret: string, active: () => boolean) =>
      request<Details>('guest', { action: 'inspect', token: secret }).then((data) => {
        if (!active()) return;
        if (data.next === 'signin' || (data.signedIn && data.match)) {
          continueWith(secret);
          return;
        }
        setInfo(data);
        setToken(secret);
      }),
    [continueWith],
  );
  useEffect(() => {
    let active = true;
    inspect(window.location.hash.slice(1), () => active).catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [inspect]);
  function continueInWorkspace() {
    try {
      continueWith(token);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (info?.personal) {
        await request('guest', { action: 'register', token, email, password, name });
        continueInWorkspace();
      } else {
        await request('guest', { action: 'verify', token, email });
        setSent(true);
      }
    } catch (e) {
      if (info?.personal && e instanceof InviteConflict) {
        setPassword('');
        try {
          await inspect(token, () => true);
          return;
        } catch (err) {
          setError((err as Error).message);
          return;
        }
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.page}>
      <section className={styles.card}>
        <div className={styles.brand}>
          <UserPlus size={20} />
          ACES Workzone
        </div>
        <h1>{info ? info.name : error ? 'Invitation unavailable' : 'Checking invitation…'}</h1>
        {info && <p>Contributor invitation · Expires {showDate(info.expires)}</p>}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {info &&
          (info.signedIn ? (
            <p>Sign out of Workzone and reopen this link with your invited employee account.</p>
          ) : info.next === 'onboarding' ? (
            <p>
              Finish setting up your account using your original Workzone onboarding email. Then reopen
              this project invitation. If you need a fresh onboarding link, contact your administrator.
            </p>
          ) : info.next === 'unavailable' ? (
            <p>Contact your Workzone administrator to check access for the invited email address.</p>
          ) : sent ? (
            <p role="status">
              Check your inbox for a personal link. It expires in 30 minutes or when this invitation
              expires, whichever comes first.
            </p>
          ) : (
            <>
              <button className="button primary" onClick={continueInWorkspace}>
                Sign in to Workzone
              </button>
              {info.full ? (
                <p>All places are reserved. Sign in if you have already started onboarding.</p>
              ) : (
                <form
                  className={styles.stack}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  <h2>{info.personal ? 'Create your Workzone account' : 'New to Workzone?'}</h2>
                  {info.personal && (
                    <label>
                      Full name
                      <input
                        required
                        autoComplete="name"
                        minLength={2}
                        maxLength={150}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                  )}
                  <label>
                    {info.personal ? 'Invited email' : 'Email address'}
                    <input
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                  {info.personal && (
                    <label>
                      Create a password
                      <input
                        type="password"
                        required
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={128}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <small>Use at least 12 characters.</small>
                    </label>
                  )}
                  <button className="button" disabled={busy}>
                    {busy
                      ? 'Please wait…'
                      : info.personal
                        ? 'Create account & continue'
                        : 'Email me a verification link'}
                  </button>
                </form>
              )}
            </>
          ))}
        {(!info || !info.match) && <Link href="/">Open Workzone</Link>}
      </section>
    </div>
  );
}
