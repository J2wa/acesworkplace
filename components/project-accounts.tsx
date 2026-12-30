'use client';
import { useState, useEffect, useRef, useId, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { KeyRound, RefreshCw, Play, X } from 'lucide-react';
import AccountCredentials from './account-credentials';
import { getSelectedAccount, setSelectedAccount } from '@/lib/nav-preferences';
import styles from './project-accounts.module.css';

type Account = {
  id: string;
  name: string;
  revision: number;
  status: string;
  mine?: boolean;
  owner?: string;
  owners?: number;
  assignees?: { id: string; name: string }[];
  shared?: boolean;
  active?: number;
  configured?: number;
  tracking_only?: number;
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
  members?: { id: string; name: string; email: string; account_count: number }[];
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
  const claim = props.action === 'claim';
  const Icon = props.action === 'start' ? Play : KeyRound;
  return (
    <>
      <button
        type="button"
        className={`button primary z-primary ${styles.workAction}`}
        aria-haspopup="dialog"
        disabled={props.preview}
        onClick={() => setOpen(true)}
      >
        <Icon size={16} aria-hidden="true" />
        <span>
          {claim
            ? 'Claim Account & Start Working'
            : props.action === 'start'
              ? 'Start Working'
              : 'Work Account'}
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

type Person = {
  id: string;
  name: string;
  email: string;
  account_count?: number;
  status?: string;
  reason?: string;
};
type Roster = { project: { eligible: boolean; reason: string }; candidates: Person[] };
function accountBlock(a: Account, additional = false, canShare = false, personId = '') {
  if (a.owners && !canShare) return 'Assigned to ' + (a.owner || 'a member');
  if (a.assignees?.some((m) => m.id === personId)) return 'Already assigned to this member';
  if (!a.active) return 'Disabled';
  if (a.owners && a.reserved) return 'Reserved';
  if (a.locked) return 'Password rotation required';
  if (!a.configured && (!a.tracking_only || additional)) return 'Credentials required';
  return '';
}
function AssignmentPicker({
  projectId,
  data,
  busy,
  accountId,
  onAccount,
  assign,
  onSaved,
}: {
  projectId: string;
  data: Data;
  busy: boolean;
  accountId: string;
  onAccount: (id: string) => void;
  assign: (a: Account, person: Person, add: boolean) => void;
  onSaved: () => void;
}) {
  const [search, setSearch] = useState('');
  const [personId, setPersonId] = useState('');
  const [roster, setRoster] = useState<Roster>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function loadRoster() {
    if (loading || roster) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        '/api/projects/direct-assignment?project_id=' + encodeURIComponent(projectId),
        { cache: 'no-store' },
      );
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Unable to check other employees.');
      setRoster(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const query = search.trim().toLowerCase();
  const current: Person[] = data.members || [];
  const matches = (m: Person) => (m.name + ' ' + m.email).toLowerCase().includes(query);
  const members = current.filter(matches);
  const others = roster?.candidates.filter((m) => m.status !== 'already_assigned' && matches(m)) || [];
  const person = [...members, ...others].find((m) => m.id === personId);
  const add = !!person?.status;
  const reason = add
    ? !roster?.project.eligible
      ? roster?.project.reason
      : person?.status !== 'eligible'
        ? person?.reason
        : ''
    : '';
  const account = data.items.find((a) => a.id === accountId);
  const extra = !!person?.account_count;
  const canShare = !!data.canAssignAdditional;
  const block = (a: Account) => accountBlock(a, extra, canShare, personId);
  const sharing = !!account?.owners && canShare;
  const available = data.items.filter((a) => !block(a));
  const problem = account ? block(account) : '';
  const empty = !data.items.length;
  const needsLogin =
    account &&
    (!account.owners || canShare) &&
    !!account.active &&
    (problem === 'Password rotation required' || problem === 'Credentials required');
  return (
    <section className={styles.assignBox} aria-label="Assign work account">
      <div className={styles.bar}>
        <h3>Assign work account</h3>
        <small>
          {available.length} ready · {data.items.length} total
        </small>
      </div>
      <div className={styles.assignFields}>
        <label>
          Find employee
          <input
            type="search"
            placeholder="Name or email"
            value={search}
            disabled={busy}
            onFocus={() => void loadRoster()}
            onChange={(e) => {
              setSearch(e.target.value);
              setPersonId('');
              void loadRoster();
            }}
          />
        </label>
        <label>
          Member
          <select
            value={personId}
            disabled={busy}
            onFocus={() => void loadRoster()}
            onChange={(e) => setPersonId(e.target.value)}
          >
            <option value="">Select member</option>
            {members.length > 0 && (
              <optgroup label="Project members">
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.email}
                    {m.account_count ? ' · ' + m.account_count + ' assigned' : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="Other Workzone employees">
                {others.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.email}
                    {m.status === 'eligible' ? ' · Add to project' : ' · Check eligibility'}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label>
          Work account
          <select disabled={busy || empty} value={accountId} onChange={(e) => onAccount(e.target.value)}>
            <option value="">{empty ? 'No accounts yet' : 'Select account'}</option>
            {data.items.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ·{' '}
                {block(a) ||
                  (a.owners ? 'Share with another member' : '') ||
                  (!a.configured ? 'Tracking only' : a.reserved ? 'Reserved' : 'Available')}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loading && <p role="status">Checking project eligibility…</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="button" type="button" onClick={() => void loadRoster()}>
            Retry
          </button>
        </p>
      )}
      {!current.length && !roster && !loading && (
        <p>Search by name to find an employee who hasn’t joined this project.</p>
      )}
      {roster && !members.length && !others.length && (
        <p>
          {roster.candidates.some((m) => matches(m) && m.status === 'already_assigned')
            ? 'This employee already has an account or is inactive. Only the Super Admin can assign additional logins.'
            : 'No matching employees. Check the spelling or invite a new member.'}
        </p>
      )}
      {reason ? (
        <p role="alert">{reason}</p>
      ) : (
        add && (
          <p>
            {person?.name} will also join this project as a Contributor. Other projects stay assigned.
          </p>
        )
      )}
      {empty ? (
        <p>Add an account to this project first.</p>
      ) : !account && !available.length ? (
        <p>No accounts are ready. Select an account to see what it needs, or add another one.</p>
      ) : null}
      {account && problem && (
        <p role="status">
          {problem}.{' '}
          {needsLogin
            ? 'Save the login below before assigning.'
            : account.owners && !canShare
              ? 'Choose another account.'
              : !account.active
                ? 'Enable this account below.'
                : 'Choose another account or member.'}
        </p>
      )}
      {needsLogin && (
        <AccountCredentials key={account.id} accountId={account.id} isAdmin expanded onSaved={onSaved} />
      )}
      {account && sharing && !problem && (
        <p role="status">
          <strong>{account.owner} will keep access.</strong>{' '}
          {account.configured
            ? 'Everyone assigned can see the same username and password. Only admins can update the saved login.'
            : 'The same tracking account will be shared.'}
        </p>
      )}
      {account && !problem && !account.configured && (
        <p>This is a tracking account. The employee can log work without an external login.</p>
      )}
      {account && !problem && !!account.reserved && (
        <p>Assigning this account removes its reservation.</p>
      )}
      <button
        type="button"
        className="button primary"
        disabled={busy || !person || !account || !!problem || !!reason}
        onClick={() => {
          if (!person || !account) return;
          if (
            sharing &&
            !window.confirm(
              (add ? 'Add ' + person.name + ' as a Contributor and share ' : 'Share ') +
                account.name +
                ' with ' +
                person.name +
                ' (' +
                person.email +
                ')? ' +
                account.owner +
                ' will keep access.' +
                (account.configured ? ' All assigned members can reveal this password.' : ''),
            )
          )
            return;
          assign(account, person, add);
        }}
      >
        {busy
          ? 'Saving…'
          : sharing
            ? add
              ? 'Add to project & share'
              : 'Share account'
            : add
              ? 'Add to project & assign'
              : extra
                ? 'Assign additional account'
                : 'Assign account'}
      </button>
    </section>
  );
}

function Panel({ projectId, admin, reload, inDialog, editAccount }: Props & { inDialog?: boolean }) {
  const [data, setData] = useState<Data>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false),
    [selected, setSelected] = useState(''),
    [selectedMineId, setSelectedMineId] = useState(''),
    [version, setVersion] = useState(0);
  const [accountId, setAccountId] = useState('');
  const picker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    request(projectId, 'list', {}, controller.signal)
      .then((next: Data) => {
        if (controller.signal.aborted) return;
        setData(next);
        const saved = getSelectedAccount(projectId);
        const ownList = (next.items || []).filter((a) => a.mine);
        if (saved && ownList.some((a) => a.id === saved)) {
          setSelectedMineId(saved);
        } else if (ownList.length > 0) {
          setSelectedMineId((prev) => (ownList.some((a) => a.id === prev) ? prev : ownList[0].id));
        }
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
  }
  async function change(action: string, a?: Account, extra: object = {}, success?: string) {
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
      setNotice(success || (action === 'claim' ? 'Account claimed.' : 'Account settings saved.'));
      if (action === 'assign') setAccountId('');
      await reload().catch(() => setError('Saved. Refresh the page to update your workspace.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      refresh();
      setBusy(false);
    }
  }
  const mine = data?.items.filter((a) => a.mine) ?? [];
  const activeMine = mine.find((a) => a.id === selectedMineId) ?? mine[0];
  const available = data?.items.some((a) => a.status === 'Available');
  const statusPillClass = (s: string) =>
    s === 'Claimed' ? styles.accountPillOk : styles.accountPillWarn;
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
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => editAccount()}
            >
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
        (mine.length && activeMine ? (
          mine.length === 1 ? (
            <div>
              <div className={styles.accountHeadingRow}>
                <h3>My Work Account · {activeMine.name}</h3>
                <span
                  className={`${styles.accountPill} ${
                    activeMine.shared ? styles.accountPillShared : styles.accountPillIndividual
                  }`}
                >
                  {activeMine.shared ? 'Shared' : 'Individual'}
                </span>
                <span className={`${styles.accountPill} ${statusPillClass(activeMine.status)}`}>
                  {activeMine.status === 'Claimed' ? 'Active' : activeMine.status}
                </span>
              </div>
              {activeMine.status === 'Claimed' ? (
                <>
                  <p>Use this account for every batch in this project.</p>
                  {activeMine.tracking_only ? (
                    <p>Use this account to log work. No website login has been saved yet.</p>
                  ) : (
                    <>
                      {activeMine.shared && (
                        <p>Shared login. Contact your administrator for password changes.</p>
                      )}
                      <AccountCredentials accountId={activeMine.id} isAdmin={false} expanded />
                    </>
                  )}
                </>
              ) : (
                <p>
                  {activeMine.status === 'Rotation required'
                    ? 'An administrator must rotate this password before access resumes.'
                    : 'Account disabled. Please contact your project manager.'}
                </p>
              )}
            </div>
          ) : (
            <div>
              <div
                className={styles.accountSelector}
                role="group"
                aria-label="Assigned work accounts"
              >
                {mine.map((a) => {
                  const selectedTab = activeMine.id === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className={`${styles.accountTab} ${selectedTab ? styles.accountTabActive : ''}`}
                      aria-pressed={selectedTab}
                      onClick={() => {
                        setSelectedMineId(a.id);
                        setSelectedAccount(projectId, a.id);
                      }}
                    >
                      <span>My Work Account · {a.name}</span>
                      <span className={styles.accountTabBadges}>
                        <span
                          className={`${styles.accountPill} ${
                            a.shared ? styles.accountPillShared : styles.accountPillIndividual
                          }`}
                        >
                          {a.shared ? 'Shared' : 'Individual'}
                        </span>
                        <span className={`${styles.accountPill} ${statusPillClass(a.status)}`}>
                          {a.status === 'Claimed' ? 'Active' : a.status}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className={styles.activeAccountDetail}>
                {activeMine.status === 'Claimed' ? (
                  <>
                    <p>Select {activeMine.name} when logging tasks completed with this account.</p>
                    {activeMine.shared && (
                      <p>Shared login. Contact your administrator for password changes.</p>
                    )}
                    <AccountCredentials
                      key={activeMine.id}
                      accountId={activeMine.id}
                      isAdmin={false}
                      expanded
                    />
                  </>
                ) : (
                  <p>
                    {activeMine.status === 'Rotation required'
                      ? 'An administrator must rotate this password before access resumes.'
                      : 'Account disabled. Please contact your project manager.'}
                  </p>
                )}
              </div>
            </div>
          )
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
          <div ref={picker} className={styles.pickerAnchor}>
            <AssignmentPicker
              projectId={projectId}
              data={data}
              busy={busy}
              accountId={accountId}
              onAccount={setAccountId}
              assign={(a, m, add) =>
                void change(
                  'assign',
                  a,
                  {
                    user_id: m.id,
                    ...(a.owners ? { share: true } : {}),
                    ...(add ? { add_member: true } : {}),
                    ...(!a.configured ? { tracking_only: true } : {}),
                  },
                  a.name + (a.owners ? ' shared with ' : ' assigned to ') + m.name + '.',
                )
              }
              onSaved={() => {
                setNotice('Credentials saved. Select the member and assign the account.');
                refresh();
                void reload();
              }}
            />
          </div>
          <p>
            {data.canAssignAdditional
              ? 'Select an assigned account to share it with another member.'
              : 'Only the Super Admin can assign additional logins.'}{' '}
            To transfer access, release the account and rotate its password.
          </p>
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
                  <span>
                    {a.tracking_only && !a.configured && a.active
                      ? Number(a.owners) > 1 ? 'Shared · Tracking only' : 'Tracking only'
                      : Number(a.owners) > 1 && a.active
                        ? 'Shared'
                        : a.status}
                  </span>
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
                {!!a.owners &&
                  a.owners > 1 &&
                  (data.canAssignAdditional ? (
                    <details>
                      <summary>Manage access ({a.owners})</summary>
                      {a.assignees?.map((m) => (
                        <div key={m.id} className={styles.bar}>
                          <span>{m.name}</span>
                          <button
                            type="button"
                            className="button"
                            disabled={busy}
                            aria-label={'Remove ' + m.name + ' from ' + a.name}
                            onClick={() => {
                              if (
                                window.confirm(
                                  'Remove ' +
                                    m.name +
                                    ' from ' +
                                    a.name +
                                    '?' +
                                    (a.tracking_only
                                      ? ''
                                      : ' End external sessions and change the external password. Remaining members keep their assignments but cannot reveal the login until you save the new password.'),
                                )
                              )
                                void change(
                                  'remove_member',
                                  a,
                                  { user_id: m.id },
                                  m.name + ' removed from ' + a.name + '.',
                                );
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </details>
                  ) : (
                    <p>Only the Super Admin can change shared access here.</p>
                  ))}
                <div className={styles.actions}>
                  {editAccount && (
                    <button
                      type="button"
                      className="button"
                      disabled={busy}
                      onClick={() => editAccount(a.id)}
                    >
                      Edit account
                    </button>
                  )}
                  {a.active ? button('disable', 'Disable') : button('enable', 'Enable')}
                  {a.owners === 1 && button('release', 'Release')}
                  {!a.owners &&
                    !!a.active &&
                    !a.locked &&
                    (a.reserved ? button('unreserve', 'Make available') : button('reserve', 'Reserve'))}
                  {!!a.active && (!a.owners || data.canAssignAdditional) && (
                    <button
                      type="button"
                      className="button primary"
                      disabled={busy}
                      onClick={() => {
                        setAccountId(a.id);
                        picker.current?.scrollIntoView({ block: 'center' });
                        picker.current?.querySelector('input')?.focus({ preventScroll: true });
                      }}
                    >
                      {a.owners ? 'Share account' : accountBlock(a) ? 'Set up & assign' : 'Assign'}
                    </button>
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
        {props.admin ? 'Assign work account' : 'Work Account'}
        <span>{open ? '−' : '+'}</span>
      </button>
      {open && <Panel key={props.projectId} {...props} />}
    </section>
  );
}
