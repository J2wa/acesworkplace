'use client';
import { useState, useEffect, useRef, useId, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { KeyRound, RefreshCw, Play, X, History, Search, ShieldAlert, UserMinus, UserPlus, Share2 } from 'lucide-react';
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

type AdminBucket = 'available' | 'assigned' | 'shared' | 'reserved' | 'rotation' | 'setup' | 'disabled';
function adminAccountBucket(a: Account): AdminBucket {
  if (!a.active) return 'disabled';
  if (Number(a.owners) > 1) return 'shared';
  if (Number(a.owners) === 1) return 'assigned';
  if (a.locked) return 'rotation';
  if (a.reserved) return 'reserved';
  if (!a.configured && !a.tracking_only) return 'setup';
  return 'available';
}

function adminBucketLabel(bucket: AdminBucket, a: Account): string {
  switch (bucket) {
    case 'disabled': return 'Disabled';
    case 'shared': return `Shared (${a.owners})`;
    case 'assigned': return 'Assigned';
    case 'rotation': return 'Rotation required';
    case 'reserved': return 'Reserved';
    case 'setup': return 'Setup required';
    default: return !a.configured ? 'Tracking only · Available' : 'Available';
  }
}

type ImpactState =
  | { kind: 'share'; account: Account; person: Person; add: boolean }
  | { kind: 'remove_member'; account: Account; member: { id: string; name: string } }
  | { kind: 'revoke'; account: Account }
  | { kind: 'reassign'; account: Account };

function ImpactPreviewDialog({
  impact,
  busy,
  onCancel,
  onConfirm,
}: {
  impact: ImpactState;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const a = impact.account;
  const assignees = a.assignees?.length
    ? a.assignees
    : a.owner
      ? a.owner.split(', ').filter(Boolean).map((n, i) => ({ id: `${a.id}-${i}`, name: n }))
      : [];

  const title =
    impact.kind === 'share'
      ? `Share ${a.name}`
      : impact.kind === 'remove_member'
        ? `Revoke ${impact.member.name} from ${a.name}`
        : impact.kind === 'reassign'
          ? `Reassign ${a.name}`
          : `Revoke access to ${a.name}`;

  const confirmLabel =
    impact.kind === 'share'
      ? impact.add
        ? 'Add to project & confirm share'
        : 'Confirm share'
      : impact.kind === 'remove_member'
        ? 'Confirm revoke'
        : impact.kind === 'reassign'
          ? 'Revoke & start rotation'
          : 'Confirm revoke';

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      className={`${styles.panel} ${styles.dialog} ${styles.impactDialog}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current && !busy) onCancel();
      }}
    >
      <header className={styles.dialogHeader}>
        <div>
          <small>
            {impact.kind === 'share'
              ? 'SHARED ACCESS PREVIEW'
              : impact.kind === 'reassign'
                ? 'REASSIGNMENT PREVIEW'
                : 'ACCESS REVOCATION PREVIEW'}
          </small>
          <h2 id={titleId}>{title}</h2>
        </div>
        <button type="button" className="button" aria-label="Close preview" disabled={busy} onClick={onCancel}>
          <X size={18} />
        </button>
      </header>

      <div className={styles.impactBody}>
        <p className={styles.impactLead}>
          {impact.kind === 'share' ? (
            <>
              <strong>{impact.person.name}</strong> ({impact.person.email}) will gain access to{' '}
              <strong>{a.name}</strong>
              {impact.add ? ' and join this project as a Contributor' : ''}.{' '}
              {a.configured
                ? 'All assigned members can reveal the same username and password. Only administrators can update the saved login.'
                : 'All assigned members will share this tracking account.'}
            </>
          ) : impact.kind === 'remove_member' ? (
            <>
              <strong>{impact.member.name}</strong> will lose Workzone access to <strong>{a.name}</strong> immediately.
              {!a.tracking_only &&
                ' End external sessions and rotate the external password. Remaining members keep their assignments but cannot reveal the login until you save the new password.'}
            </>
          ) : impact.kind === 'reassign' ? (
            <>
              To transfer <strong>{a.name}</strong>, Workzone first revokes{' '}
              <strong>{a.owner || 'the current owner'}</strong>&apos;s access immediately
              {a.configured
                ? ' and locks this account for password rotation. Rotate the external password before assigning it to another member.'
                : '. This tracking-only account can then be assigned to another member.'}
            </>
          ) : (
            <>
              This immediately removes Workzone access to <strong>{a.name}</strong> for{' '}
              <strong>{a.owner || 'the current owner'}</strong>.{' '}
              {a.configured
                ? 'Revoke external sessions and rotate the platform password before reuse.'
                : 'Task history remains intact.'}
            </>
          )}
        </p>

        <div className={styles.affectedList} aria-label="Affected members">
          <div className={styles.affectedTitle}>
            <ShieldAlert size={14} aria-hidden="true" />
            <span>Affected members</span>
          </div>
          {impact.kind === 'share' && (
            <>
              {assignees.map((m) => (
                <div key={m.id} className={styles.affectedRow}>
                  <span>{m.name}</span>
                  <span className={`${styles.accountPill} ${styles.accountPillOk}`}>Retains access</span>
                </div>
              ))}
              <div className={styles.affectedRow}>
                <span>
                  <strong>{impact.person.name}</strong>
                  <small>{impact.person.email}</small>
                </span>
                <span className={`${styles.accountPill} ${styles.accountPillIndividual}`}>
                  {impact.add ? 'Gains access · Joins project' : 'Gains access'}
                </span>
              </div>
            </>
          )}
          {impact.kind === 'remove_member' && (
            <>
              <div className={styles.affectedRow}>
                <span>
                  <strong>{impact.member.name}</strong>
                </span>
                <span className={`${styles.accountPill} ${styles.accountPillWarn}`}>Access revoked immediately</span>
              </div>
              {assignees
                .filter((m) => m.id !== impact.member.id)
                .map((m) => (
                  <div key={m.id} className={styles.affectedRow}>
                    <span>{m.name}</span>
                    <span
                      className={`${styles.accountPill} ${
                        a.tracking_only ? styles.accountPillOk : styles.accountPillShared
                      }`}
                    >
                      {a.tracking_only ? 'Retains access' : 'Retains assignment · rotation required'}
                    </span>
                  </div>
                ))}
            </>
          )}
          {(impact.kind === 'revoke' || impact.kind === 'reassign') &&
            assignees.map((m) => (
              <div key={m.id} className={styles.affectedRow}>
                <span>
                  <strong>{m.name}</strong>
                </span>
                <span className={`${styles.accountPill} ${styles.accountPillWarn}`}>Access revoked immediately</span>
              </div>
            ))}
        </div>
      </div>

      <div className={styles.impactFooter}>
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className={`button ${impact.kind === 'share' ? 'primary' : 'danger-button'}`}
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? 'Saving…' : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}

function historyCategory(action: string): string {
  const s = action.toLowerCase();
  if (s.includes('assign') || s.includes('share') || s.includes('reassign')) return 'assign';
  if (s.includes('release') || s.includes('remov') || s.includes('revok')) return 'revoke';
  if (s.includes('claim')) return 'claim';
  if (s.includes('password') || s.includes('rotat') || s.includes('credential')) return 'security';
  return 'status';
}

function HistoryDrawer({
  history,
  items,
  initialAccountId,
  onClose,
}: {
  history: Activity[];
  items: Account[];
  initialAccountId: string;
  onClose: () => void;
}) {
  const [accountFilter, setAccountFilter] = useState(initialAccountId);
  const [catFilter, setCatFilter] = useState('all');
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = history.filter((h) => {
    if (accountFilter && h.id !== accountFilter) return false;
    if (catFilter !== 'all' && historyCategory(h.action) !== catFilter) return false;
    return true;
  });

  const nameFor = (id: string) => items.find((a) => a.id === id)?.name || id;

  return (
    <div
      className={styles.drawerBackdrop}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className={styles.drawer} role="dialog" aria-modal="true" aria-label="Assignment history">
        <header className={styles.drawerHeader}>
          <div>
            <small>WORK ACCOUNTS · MANILA TIME (PHT)</small>
            <h2>Assignment history</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="button"
            aria-label="Close assignment history"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className={styles.drawerFilters}>
          <label>
            Account
            <select value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
              <option value="">All accounts ({items.length})</option>
              {items.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Action
            <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
              <option value="all">All actions</option>
              <option value="assign">Assignments &amp; shares</option>
              <option value="revoke">Revocations &amp; releases</option>
              <option value="claim">Claims</option>
              <option value="security">Passwords &amp; rotation</option>
              <option value="status">Enable / disable / reserve</option>
            </select>
          </label>
        </div>

        <div className={styles.drawerBody}>
          {filtered.length ? (
            <ul className={styles.historyList}>
              {filtered.map((h, idx) => {
                const cat = historyCategory(h.action);
                return (
                  <li key={`${h.id}-${h.created_at}-${idx}`} className={styles.historyItem}>
                    <div className={styles.historyItemTop}>
                      <strong>{nameFor(h.id)}</strong>
                      <span
                        className={`${styles.accountPill} ${
                          cat === 'revoke'
                            ? styles.accountPillWarn
                            : cat === 'assign' || cat === 'claim'
                              ? styles.accountPillOk
                              : cat === 'security'
                                ? styles.accountPillShared
                                : styles.accountPillIndividual
                        }`}
                      >
                        {h.action}
                      </span>
                    </div>
                    <p>
                      {h.employee ? <>Member: <b>{h.employee}</b> · </> : null}
                      {h.actor ? <>By {h.actor}</> : 'System'}
                    </p>
                    <small>{date(h.created_at)} PHT</small>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.drawerEmpty}>No recorded changes match these filters.</p>
          )}
        </div>
      </aside>
    </div>
  );
}

function AssignmentPicker({
  projectId,
  data,
  busy,
  accountId,
  onAccount,
  assign,
  onRequestShare,
  onSaved,
}: {
  projectId: string;
  data: Data;
  busy: boolean;
  accountId: string;
  onAccount: (id: string) => void;
  assign: (a: Account, person: Person, add: boolean) => void;
  onRequestShare: (a: Account, person: Person, add: boolean) => void;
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
          if (sharing) {
            onRequestShare(account, person, add);
            return;
          }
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
  const [adminSearch, setAdminSearch] = useState('');
  const [adminBucket, setAdminBucket] = useState<'all' | AdminBucket | 'needs_attention'>('all');
  const [impact, setImpact] = useState<ImpactState | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyAccountId, setHistoryAccountId] = useState('');
  const picker = useRef<HTMLDivElement>(null);
  const [pickerFocusReq, setPickerFocusReq] = useState<{ nonce: number; focusInput: boolean }>({ nonce: 0, focusInput: false });
  useEffect(() => {
    if (!pickerFocusReq.nonce) return;
    picker.current?.scrollIntoView({ block: 'center' });
    if (pickerFocusReq.focusInput) {
      picker.current?.querySelector('input')?.focus({ preventScroll: true });
    }
  }, [pickerFocusReq]);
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
  async function change(
    action: string,
    a?: Account,
    extra: object = {},
    success?: string,
    opts?: { skipConfirm?: boolean; keepAccountId?: boolean },
  ) {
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
      !opts?.skipConfirm &&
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
      if (opts?.keepAccountId && a) {
        setAccountId(a.id);
        setPickerFocusReq((prev) => ({ nonce: prev.nonce + 1, focusInput: false }));
      }
      await reload().catch(() => setError('Saved. Refresh the page to update your workspace.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      refresh();
      setBusy(false);
    }
  }
  async function confirmImpact() {
    if (!impact) return;
    const current = impact;
    setImpact(null);
    if (current.kind === 'share') {
      await change(
        'assign',
        current.account,
        {
          user_id: current.person.id,
          share: true,
          ...(current.add ? { add_member: true } : {}),
          ...(!current.account.configured ? { tracking_only: true } : {}),
        },
        `${current.account.name} shared with ${current.person.name}.`,
        { skipConfirm: true },
      );
    } else if (current.kind === 'remove_member') {
      await change(
        'remove_member',
        current.account,
        { user_id: current.member.id },
        `${current.member.name} removed from ${current.account.name}.`,
        { skipConfirm: true },
      );
    } else if (current.kind === 'reassign') {
      await change(
        'release',
        current.account,
        {},
        current.account.configured
          ? `${current.account.name} revoked from ${current.account.owner || 'previous member'}. Save the rotated password below to reassign.`
          : `${current.account.name} revoked from ${current.account.owner || 'previous member'}. Select a new member above to reassign.`,
        { skipConfirm: true, keepAccountId: true },
      );
    } else {
      await change(
        'release',
        current.account,
        {},
        `${current.account.name} revoked from ${current.account.owner || 'previous member'}.`,
        { skipConfirm: true },
      );
    }
  }
  const mine = data?.items.filter((a) => a.mine) ?? [];
  const activeMine = mine.find((a) => a.id === selectedMineId) ?? mine[0];
  const available = data?.items.some((a) => a.status === 'Available');
  const bucketCounts: Record<'all' | AdminBucket | 'needs_attention', number> = {
    all: data?.items.length ?? 0,
    available: 0,
    assigned: 0,
    shared: 0,
    reserved: 0,
    rotation: 0,
    setup: 0,
    disabled: 0,
    needs_attention: 0,
  };
  if (admin && data) {
    for (const item of data.items) {
      const b = adminAccountBucket(item);
      bucketCounts[b] += 1;
      if (b === 'rotation' || b === 'setup') bucketCounts.needs_attention += 1;
    }
  }
  const searchTerm = adminSearch.trim().toLowerCase();
  const filteredItems = admin && data
    ? data.items.filter((item) => {
        const b = adminAccountBucket(item);
        if (adminBucket === 'needs_attention' && b !== 'rotation' && b !== 'setup') return false;
        if (adminBucket !== 'all' && adminBucket !== 'needs_attention' && b !== adminBucket) return false;
        if (!searchTerm) return true;
        const names = (item.assignees ?? []).map((m) => m.name).join(' ');
        return `${item.name} ${item.owner || ''} ${names}`.toLowerCase().includes(searchTerm);
      })
    : [];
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
          <div className={styles.barGroup}>
            {admin && data && (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => {
                  setHistoryAccountId('');
                  setHistoryOpen(true);
                }}
              >
                <History size={14} aria-hidden="true" />
                Assignment history ({data.history?.length ?? 0})
              </button>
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
                      ...(add ? { add_member: true } : {}),
                      ...(!a.configured ? { tracking_only: true } : {}),
                    },
                    a.name + ' assigned to ' + m.name + '.',
                  )
                }
                onRequestShare={(a, person, add) => setImpact({ kind: 'share', account: a, person, add })}
                onSaved={() => {
                  setNotice('Credentials saved. Select the member and assign the account.');
                  refresh();
                  void reload();
                }}
              />
            </div>

            <div className={styles.adminToolbar}>
              <label className={styles.adminSearch}>
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search project work accounts"
                  placeholder="Search account or member…"
                  value={adminSearch}
                  onChange={(e) => setAdminSearch(e.target.value)}
                />
              </label>
              <div className={styles.filterChips} role="group" aria-label="Filter project work accounts by status">
                {(
                  [
                    ['all', 'All', bucketCounts.all],
                    ['available', 'Available', bucketCounts.available],
                    ['assigned', 'Assigned', bucketCounts.assigned],
                    ['shared', 'Shared', bucketCounts.shared],
                    ['reserved', 'Reserved', bucketCounts.reserved],
                    ['needs_attention', 'Needs setup / rotation', bucketCounts.needs_attention],
                    ['disabled', 'Disabled', bucketCounts.disabled],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={adminBucket === key}
                    className={`${styles.filterChip} ${adminBucket === key ? styles.filterChipActive : ''}`}
                    onClick={() => setAdminBucket(key)}
                  >
                    <span>{label}</span>
                    <b>{count}</b>
                  </button>
                ))}
              </div>
            </div>

            <p className={styles.adminHint}>
              {data.canAssignAdditional
                ? 'Super Admin can Share assigned accounts so multiple members retain access.'
                : 'Only the Super Admin can assign additional logins or modify shared access.'}{' '}
              Use <strong>Reassign</strong> to transfer a single-owner account (revokes the current owner and triggers password rotation).
            </p>

            {filteredItems.map((a) => {
              const bucket = adminAccountBucket(a);
              const badgeTone =
                bucket === 'available'
                  ? styles.accountPillOk
                  : bucket === 'shared' || bucket === 'reserved'
                    ? styles.accountPillShared
                    : bucket === 'assigned'
                      ? styles.accountPillIndividual
                      : styles.accountPillWarn;
              const isShared = Number(a.owners) > 1;
              const assignees = a.assignees?.length
                ? a.assignees
                : a.owner
                  ? a.owner.split(', ').filter(Boolean).map((n, i) => ({ id: `${a.id}-${i}`, name: n }))
                  : [];
              const toggleButton = (action: string, label: string) => (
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
                    <div className={styles.accountHeadingRow} style={{ margin: 0 }}>
                      <strong>{a.name}</strong>
                      <span
                        className={`${styles.accountPill} ${
                          isShared
                            ? styles.accountPillShared
                            : a.tracking_only && !a.configured
                              ? styles.accountPillIndividual
                              : styles.accountPillNeutral
                        }`}
                      >
                        {isShared
                          ? a.tracking_only && !a.configured
                            ? `Shared · Tracking only · ${a.owners} members`
                            : `Shared · ${a.owners} members`
                          : a.tracking_only && !a.configured
                            ? 'Tracking only'
                            : 'Individual'}
                      </span>
                      <span className={`${styles.accountPill} ${badgeTone}`}>
                        {adminBucketLabel(bucket, a)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button"
                      onClick={() => {
                        setHistoryAccountId(a.id);
                        setHistoryOpen(true);
                      }}
                    >
                      <History size={13} aria-hidden="true" />
                      History
                    </button>
                  </div>
                  {assignees.length > 0 ? (
                    <div className={styles.assigneeRow}>
                      <div className={styles.assigneeChips}>
                        {assignees.map((m) => (
                          <span key={m.id} className={styles.assigneeChip}>{m.name}</span>
                        ))}
                      </div>
                      <small style={{ marginTop: 0 }}>
                        {a.assigned_at
                          ? `${date(a.assigned_at)} PHT`
                          : 'Existing assignment · date unavailable'}
                      </small>
                    </div>
                  ) : (
                    <p className={styles.availabilityLine}>
                      {bucket === 'available'
                        ? 'Unassigned · Ready to assign'
                        : bucket === 'reserved'
                          ? 'Unassigned · Reserved'
                          : bucket === 'rotation'
                            ? 'Unassigned · Rotate password before reuse'
                            : bucket === 'setup'
                              ? 'Unassigned · Add credentials before assigning'
                              : 'Unassigned'}
                    </p>
                  )}
                  {!!a.locked && <p role="alert">Password rotation required before reuse.</p>}
                  {!!a.owners &&
                    a.owners > 1 &&
                    (data.canAssignAdditional ? (
                      <details className={styles.sharedManage}>
                        <summary>Manage access ({a.owners})</summary>
                        {a.assignees?.map((m) => (
                          <div key={m.id} className={styles.bar}>
                            <span>{m.name}</span>
                            <button
                              type="button"
                              className="button danger-button"
                              disabled={busy}
                              aria-label={'Remove ' + m.name + ' from ' + a.name}
                              onClick={() => setImpact({ kind: 'remove_member', account: a, member: m })}
                            >
                              <UserMinus size={13} aria-hidden="true" />
                              Revoke
                            </button>
                          </div>
                        ))}
                      </details>
                    ) : (
                      <p className={styles.adminHint}>Only the Super Admin can change shared access.</p>
                    ))}
                  <div className={styles.actions}>
                    {!!a.active && !a.owners && (
                      <button
                        type="button"
                        className="button primary"
                        disabled={busy}
                        onClick={() => {
                          setAccountId(a.id);
                          setPickerFocusReq((prev) => ({ nonce: prev.nonce + 1, focusInput: true }));
                        }}
                      >
                        <UserPlus size={14} aria-hidden="true" />
                        {a.locked ? 'Rotate & reassign' : accountBlock(a) ? 'Set up & assign' : 'Assign'}
                      </button>
                    )}
                    {!!a.active && !!a.owners && data.canAssignAdditional && (
                      <button
                        type="button"
                        className="button primary"
                        disabled={busy}
                        onClick={() => {
                          setAccountId(a.id);
                          setPickerFocusReq((prev) => ({ nonce: prev.nonce + 1, focusInput: true }));
                        }}
                      >
                        <Share2 size={14} aria-hidden="true" />
                        Share account
                      </button>
                    )}
                    {a.owners === 1 && !!a.active && (
                      <button
                        type="button"
                        className="button"
                        disabled={busy}
                        onClick={() => setImpact({ kind: 'reassign', account: a })}
                      >
                        Reassign
                      </button>
                    )}
                    {a.owners === 1 && (
                      <button
                        type="button"
                        className="button danger-button"
                        disabled={busy}
                        onClick={() => setImpact({ kind: 'revoke', account: a })}
                      >
                        <UserMinus size={14} aria-hidden="true" />
                        Revoke
                      </button>
                    )}
                    {!a.owners &&
                      !!a.active &&
                      !a.locked &&
                      (a.reserved ? toggleButton('unreserve', 'Make available') : toggleButton('reserve', 'Reserve'))}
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
                    {a.active ? toggleButton('disable', 'Disable') : toggleButton('enable', 'Enable')}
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
            {!filteredItems.length && (
              <p className={styles.drawerEmpty}>
                {data.items.length
                  ? 'No work accounts match your search or status filter.'
                  : 'No work accounts created for this project yet.'}
              </p>
            )}
            {impact &&
              createPortal(
                <ImpactPreviewDialog
                  impact={impact}
                  busy={busy}
                  onCancel={() => setImpact(null)}
                  onConfirm={() => void confirmImpact()}
                />,
                document.body,
              )}
            {historyOpen &&
              createPortal(
                <HistoryDrawer
                  history={data.history ?? []}
                  items={data.items}
                  initialAccountId={historyAccountId}
                  onClose={() => setHistoryOpen(false)}
                />,
                document.body,
              )}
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
