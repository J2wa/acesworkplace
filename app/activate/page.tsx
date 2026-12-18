'use client';
import { useState } from 'react';
export default function Activation() {
  const [message, setMessage] = useState(''),
    [done, setDone] = useState(false);
  return (
    <main className="signin-page">
      <section className="signin-card">
        <h1>Activate Workzone</h1>
        {done ? (
          <a href={String('/')} className="button primary">
            Continue to sign in
          </a>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              try {
                const r = await fetch('/api/auth/activate', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ key: location.hash.slice(1), password: form.get('password') }),
                });
                if (!r.ok) throw Error((await r.json()).error);
                history.replaceState(null, '', '/activate');
                setDone(true);
                setMessage('Password saved. Sign in to complete onboarding.');
              } catch (e) {
                setMessage((e as Error).message);
              }
            }}
          >
            <label className="field">
              New password
              <input
                required
                type="password"
                minLength={12}
                maxLength={128}
                name="password"
                autoComplete="new-password"
              />
            </label>
            <button className="button primary">Activate account</button>
          </form>
        )}
        <p role="status">{message}</p>
      </section>
    </main>
  );
}
