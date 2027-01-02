'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import styles from './project-invites.module.css';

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

async function request<T>(route: string, body: object): Promise<T> {
  const r = await fetch('/api/project-invites/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (!r.ok) throw new Error(result.error || 'Please try again.');
  return result;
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
