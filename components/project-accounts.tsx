'use client';
import { useState, useEffect, useRef, useId, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { KeyRound, RefreshCw, Play, X } from 'lucide-react';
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
  http?: boolean;
  canAssignAdditional?: boolean;
  members?: { id: string; name: string; account_count: number }[];
  history?: Activity[];
};
type Props = {
  projectId: string;
  admin: boolean;
  reload: () => Promise<void>;
  expanded?: boolean;
  editAccount?: (id?: string) => void;
};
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
type WorkActionProps = {
  projectId: string;
  name: string;
  action: 'claim' | 'start' | 'support';
  reload: Props['reload'];
  preview?: boolean;
};

export function ProjectWorkAction(props: WorkActionProps) {
  const [open, setOpen] = useState(false);
  const hintId = useId();
  const claim = props.action === 'claim';
  const Icon = props.action === 'start' ? Play : KeyRound;
  return (
    <>
      <button
        type="button"
        className={`button primary z-primary ${styles.workAction}`}
        aria-haspopup="dialog"
        aria-describedby={claim ? hintId : undefined}
        disabled={props.preview}
        onClick={() => setOpen(true)}
      >
        <Icon size={16} aria-hidden="true" />
        <span>
          {props.action === 'support' ? 'Work Account' : 'Start Working'}
          {claim && <small id={hintId} aria-hidden="true">Claim an account first</small>}
        </span>
      </button>
      {open &&
        !props.preview &&
        createPortal(<WorkDialog {...props} close={() => setOpen(false)} />, document.body)}
    </>
  );
}

function WorkDialog({ projectId, name, reload, close }: WorkActionProps & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    // Close while still attached so the browser restores focus to the card.
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`${styles.panel} ${styles.dialog}`}
      aria-labelledby={title}
      onCancel={close}
    >
      <header className={styles.dialogHeader}>
        <div>
          <small>{name}</small>
          <h2 id={title}>Work Account</h2>
        </div>
        <button type="button" className="button" aria-label="Close work account" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <Panel projectId={projectId} admin={false} reload={reload} inDialog />
    </dialog>
  );
}

function Panel({ projectId, admin, reload, inDialog, editAccount }: Props & { inDialog?: boolean }) {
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
      .then((next) => {
        if (!controller.signal.aborted) setData(next);
      })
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
      setNotice(action === 'claim' ? 'Account claimed.' : 'Account settings saved.');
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
      {(!inDialog || error || (data?.enabled && !data.owns && !available)) && (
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
          {admin && editAccount && (
            <button type="button" className="button primary" disabled={busy} onClick={() => editAccount()}>
              Add account
            </button>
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
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!data && !error && <p role="status">Loading accounts…</p>}
      {data?.http && <p>The work platform uses HTTP. Login details will travel without encryption.</p>}
      {data?.unsafe && (
        <p role="alert">Invalid platform link. Enter an HTTP or HTTPS URL without credentials.</p>
      )}
      {data &&
        !admin &&
        (mine.length ? (
          mine.map((a) => (
            <div key={a.id}>
              <h3>My Work Account · {a.name}</h3>
              {a.status === 'Claimed' ? (
                <>
                  {mine.length > 1 ? (
                    <p>Select {a.name} when logging tasks completed with this account.</p>
                  ) : (
                    <p>Use this account for every batch in this project.</p>
                  )}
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
            {available && (
              <p>Choose an available account. You’ll use it for every batch in this project.</p>
            )}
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
            Employees can claim one account per project.{' '}
            {data.canAssignAdditional
              ? 'As Super Admin, you can assign more accounts to the same member.'
              : 'Only a Super Admin can assign additional accounts.'}{' '}
            Each login has one owner. Release it and rotate its password before reassigning it.
          </p>
          {!data.items.length && (
            <p>{editAccount ? 'Add the first account for this project.' : 'Add a work account in Project management.'}</p>
          )}
          {data.items.map((a) => {
            const target = data.members?.find((m) => m.id === targets[a.id]);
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
                  {editAccount && (
                    <button type="button" className="button" disabled={busy} onClick={() => editAccount(a.id)}>
                      Edit account
                    </button>
                  )}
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
                                    {m.account_count > 0 && ` · ${m.account_count} assigned`}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="button primary"
                                disabled={busy || !targets[a.id]}
                                onClick={() => void change('assign', a, { user_id: targets[a.id] })}
                              >
                                {target?.account_count ? 'Assign additional account' : 'Assign'}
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
  if (props.admin && props.editAccount) {
    return (
      <section className={styles.panel} aria-label="Account management">
        <h2>Account management</h2>
        <Panel key={props.projectId} {...props} />
      </section>
    );
  }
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
