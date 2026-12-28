'use client';
import { useState, useEffect } from 'react';
import { KeyRound, RefreshCw } from 'lucide-react';
import AccountCredentials from './account-credentials';
import styles from './project-accounts.module.css';

type Account = {
  id: string;
  name: string;
  revision: number;
  status: string;
  mine?: boolean;
  owner?: string;
  owners?: number;
  active?: number;
  configured?: number;
  locked?: number;
  reserved?: number;
  assigned_at?: number;
};
type Activity = { id: string; action: string; created_at: number; actor?: string; employee?: string };
type Data = {
  enabled: boolean;
  owns?: boolean;
  items: Account[];
  unsafe?: boolean;
  members?: { id: string; name: string }[];
  history?: Activity[];
};
type Props = { projectId: string; admin: boolean; reload: () => Promise<void>; expanded?: boolean };
const date = (ms: number) =>
  new Date(ms).toLocaleString('en-PH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Manila',
  });
async function request(project_id: string, action: string, fields: object = {}, signal?: AbortSignal) {
  const response = await fetch('/api/accounts/project', {
    method: 'POST',
    cache: 'no-store',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id, action, ...fields }),
  });
  const json = await response.json();
  if (!response.ok) throw Error(json.error || 'Unable to load accounts.');
  return json;
}
function Panel({ projectId, admin, reload }: Props) {
  const [data, setData] = useState<Data>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false),
    [selected, setSelected] = useState(''),
    [version, setVersion] = useState(0);
  const [targets, setTargets] = useState<Record<string, string>>({});
  useEffect(() => {
    const controller = new AbortController();
    request(projectId, 'list', {}, controller.signal)
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [projectId, version]);
  function refresh() {
    setData(undefined);
    setVersion((v) => v + 1);
    setSelected('');
    setTargets({});
  }
  async function change(action: string, a?: Account, extra: object = {}) {
    if (
      action === 'claim' &&
      !window.confirm(
        'Claim ' +
          a?.name +
          '? This will be your dedicated account for this project, including future batches. Only an administrator can change it.',
      )
    )
      return;
    if (
      action === 'release' &&
      !window.confirm(
        'Release ' +
          a?.name +
          ' from ' +
          a?.owner +
          '? This immediately removes Workzone access. Revoke external sessions and rotate the platform password before reuse.',
      )
    )
      return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await request(projectId, action, {
        ...(a ? { account_id: a.id, revision: a.revision } : {}),
        ...extra,
      });
      setNotice(
        action === 'claim' ? 'Account claimed. Use it for every batch.' : 'Account settings saved.',
      );
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      refresh();
      setBusy(false);
    }
  }
  const mine = data?.items.filter((a) => a.mine) ?? [];
  const available = data?.items.some((a) => a.status === 'Available');
  return (
    <>
      <div className={styles.bar}>
        {admin && data && (
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={data.enabled}
              onChange={(e) => void change('configure', undefined, { enabled: e.target.checked })}
            />{' '}
            Self-service claiming
          </label>
        )}
        <button
          className="button"
          type="button"
          disabled={busy}
          onClick={() => {
            setError('');
            setNotice('');
            refresh();
          }}
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!data && !error && <p role="status">Loading accounts…</p>}
      {data?.unsafe && (
        <p role="alert">Insecure platform link blocked. Update the project website to HTTPS.</p>
      )}
      {data &&
        !admin &&
        (mine.length ? (
          mine.map((a) => (
            <div key={a.id}>
              <h3>My Work Account · {a.name}</h3>
              {a.status === 'Claimed' ? (
                <>
                  <p>Use this account for every batch in this project.</p>
                  <AccountCredentials accountId={a.id} isAdmin={false} expanded />
                </>
              ) : (
                <p>Account disabled. Please contact your project manager.</p>
              )}
            </div>
          ))
        ) : data.owns ? (
          <p>Your account is unavailable. Please contact your project manager.</p>
        ) : !data.enabled ? (
          <p>Account claiming is off. Contact your project manager for an assignment.</p>
        ) : (
          <>
            <div className={styles.grid}>
              {data.items.map((a) => (
                <label key={a.id} className={styles.choice}>
                  <input
                    type="radio"
                    name={'claim-' + projectId}
                    value={a.id}
                    disabled={busy || a.status !== 'Available'}
                    checked={selected === a.id}
                    onChange={() => setSelected(a.id)}
                  />
                  <span>
                    <strong>{a.name}</strong>
                    <small>{a.status}</small>
                  </span>
                </label>
              ))}
            </div>
            {available ? (
              <button
                type="button"
                className="button primary"
                disabled={busy || !selected}
                onClick={() =>
                  void change(
                    'claim',
                    data.items.find((a) => a.id === selected),
                  )
                }
              >
                Claim Account
              </button>
            ) : (
              <p>All accounts are currently assigned. Please contact your project manager.</p>
            )}
          </>
        ))}
      {admin && data && (
        <>
          <p>
            One login per member. To reassign, release the login, rotate its password, then assign the
            reserved account.
          </p>
          {!data.items.length && <p>Add a work account in Project management.</p>}
          {data.items.map((a) => {
            const button = (action: string, label: string) => (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => void change(action, a)}
              >
                {label}
              </button>
            );
            return (
              <div className={styles.row} key={a.id}>
                <div className={styles.bar}>
                  <strong>{a.name}</strong>
                  <span>{a.status}</span>
                </div>
                {a.owner && (
                  <p>
                    {a.owner} ·{' '}
                    {a.assigned_at
                      ? date(a.assigned_at) + ' PHT'
                      : 'Existing assignment · date unavailable'}
                  </p>
                )}
                {!!a.locked && <p role="alert">Password rotation required before reuse.</p>}
                {!!a.owners && a.owners > 1 && (
                  <p role="alert">Shared assignment. Release clears all listed owners.</p>
                )}
                <div className={styles.actions}>
                  {a.active ? button('disable', 'Disable') : button('enable', 'Enable')}
                  {a.owners
                    ? button('release', 'Release')
                    : !!a.active &&
                      !a.locked && (
                        <>
                          {a.reserved
                            ? button('unreserve', 'Make available')
                            : button('reserve', 'Reserve')}
                          {!!a.configured && (
                            <>
                              <select
                                aria-label={'Assign ' + a.name}
                                value={targets[a.id] || ''}
                                onChange={(e) => setTargets({ ...targets, [a.id]: e.target.value })}
                              >
                                <option value="">Select member</option>
                                {data.members?.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="button primary"
                                disabled={busy || !targets[a.id]}
                                onClick={() => void change('assign', a, { user_id: targets[a.id] })}
                              >
                                Assign
                              </button>
                            </>
                          )}
                        </>
                      )}
                </div>
                {!!a.active && (
                  <AccountCredentials
                    isAdmin
                    accountId={a.id}
                    onSaved={() => {
                      setNotice('Credentials saved.');
                      refresh();
                      void reload();
                    }}
                  />
                )}
              </div>
            );
          })}
          <details>
            <summary>Assignment history · Manila time</summary>
            <div className={styles.history}>
              {data.history?.length ? (
                data.history.map((h, i) => (
                  <p key={i}>
                    <strong>{data.items.find((a) => a.id === h.id)?.name || h.id}</strong> · {h.action}{' '}
                    {h.employee} {h.actor && 'by ' + h.actor}
                    <small>{date(h.created_at)}</small>
                  </p>
                ))
              ) : (
                <p>No recorded changes yet.</p>
              )}
            </div>
          </details>
        </>
      )}
    </>
  );
}
export default function ProjectAccounts(props: Props) {
  const [open, setOpen] = useState(!!props.expanded);
  return (
    <section className={styles.panel}>
      <button
        type="button"
        className={styles.heading}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <KeyRound size={17} />
        Work Account<span>{open ? '−' : '+'}</span>
      </button>
      {open && <Panel key={props.projectId} {...props} />}
    </section>
  );
}
