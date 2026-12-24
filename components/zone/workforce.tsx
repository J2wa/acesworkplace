import { useEffect, useState } from 'react';
import { api, type Props, type Row } from './shared';
import type { Coverage } from '@/lib/wz-foundation-contract';

function formatManila(ms: number): string {
  if (!Number.isFinite(ms)) return 'Unknown';
  return (
    new Date(ms).toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }) + ' PHT'
  );
}

function defaultExpiryManila(): string {
  const target = new Date(Date.now() + 7 * 86400000);
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
  return `${parts}T17:00`;
}

function parseManilaDateTime(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  const iso =
    trimmed.length === 16 ? `${trimmed}:00+08:00` : trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed) ? trimmed : `${trimmed}+08:00`;
  return Date.parse(iso);
}

function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

function personLabel(people: Row[], id: string): string {
  const match = people.find((r) => r.id === id);
  if (!match) return shortId(id);
  return `${match.name}${match.code ? ` (${match.code})` : ''}`;
}

export function EmployeeLink() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => {
      const left = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) {
        setCode('');
        setExpiresAt(null);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  const mins = String(Math.floor(remaining / 60)).padStart(2, '0');
  const secs = String(remaining % 60).padStart(2, '0');

  return (
    <details
      className="z-card"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          setCode('');
          setError('');
          setCopied(false);
          setExpiresAt(null);
        }
      }}
    >
      <summary>Link my Careers account</summary>
      <p>Enter this one-time code only in your own Careers account. It expires in five minutes.</p>
      <div className="z-line">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            setCopied(false);
            try {
              const res = await api('', 'p5.linkCode', {});
              setCode(res.code);
              setExpiresAt(Date.now() + 5 * 60 * 1000);
            } catch {
              setError('Unable to create a code.');
              setCode('');
              setExpiresAt(null);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Creating…' : 'Create link code'}
        </button>
        {code && (
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              } catch {
                setError('Copy failed. Select and copy the code manually.');
              }
            }}
          >
            {copied ? 'Copied' : 'Copy code'}
          </button>
        )}
        {expiresAt && remaining > 0 && (
          <span className="z-sub" aria-live="polite">
            Expires in {mins}:{secs}
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="z-sub">
          {error}
        </p>
      )}
      {code && (
        <output style={{ display: 'block', marginTop: 8, fontFamily: 'ui-monospace, monospace', overflowWrap: 'anywhere' }}>
          {code}
        </output>
      )}
    </details>
  );
}

export function EmployeeDirectOffers({ d, save }: { d: Row; save: Props['save'] }) {
  const offers: Row[] = d.myDirectOffers || [];
  const [signingId, setSigningId] = useState<string | null>(null);
  const [signature, setSignature] = useState('');
  const [agree, setAgree] = useState(false);

  if (!offers.length) return null;

  return (
    <article className="z-card" aria-label="Direct project offers">
      <h2>Direct project offers · {offers.length}</h2>
      <p className="z-sub">
        Review and sign or decline offers issued directly by Workzone administrators.
      </p>
      {offers.map((offer: Row) => {
        const terms = (offer.terms || {}) as Row;
        const isSigning = signingId === offer.offerId;
        const rateDisplay =
          Number.isFinite(Number(terms.rateCents)) && Number(terms.rateCents) > 0
            ? `${terms.currency || 'PHP'} ${(Number(terms.rateCents) / 100).toFixed(2)} / ${terms.unit || 'hour'}`
            : 'Rate specified in scope';
        return (
          <div className="z-block" key={offer.offerId}>
            <div className="z-sec-head">
              <strong>
                {offer.projectName} · {offer.role} (v{offer.version})
              </strong>
              <span className="z-pill">{offer.stage}</span>
            </div>
            <p>{terms.scope || 'Project offer terms'}</p>
            <p className="z-sub">
              {rateDisplay} · {offer.start} – {offer.end} · Accept by {formatManila(Number(offer.expires))}
            </p>
            {offer.stage === 'pending' && !isSigning && (
              <div className="z-line">
                <button
                  type="button"
                  className="z-primary"
                  onClick={() => {
                    setSigningId(String(offer.offerId));
                    setSignature('');
                    setAgree(false);
                  }}
                >
                  Review &amp; sign
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void save('p5.respond', { decision: 'decline', offerId: offer.offerId })
                  }
                >
                  Decline
                </button>
              </div>
            )}
            {offer.stage === 'pending' && isSigning && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await save('p5.respond', {
                    decision: 'sign',
                    offerId: offer.offerId,
                    digest: offer.digest,
                    signature: signature.trim(),
                    agree: true,
                  });
                  if (ok) {
                    setSigningId(null);
                    setSignature('');
                    setAgree(false);
                  }
                }}
                style={{ marginTop: 8, display: 'grid', gap: 8 }}
              >
                <label>
                  Typed full name signature
                  <input
                    required
                    minLength={2}
                    maxLength={150}
                    value={signature}
                    onChange={(e) => setSignature(e.target.value)}
                    placeholder="Type your full name"
                  />
                </label>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    required
                    checked={agree}
                    onChange={(e) => setAgree(e.target.checked)}
                  />
                  <span>I agree to these direct Workzone project offer terms.</span>
                </label>
                <div className="z-line">
                  <button className="z-primary" disabled={!agree || signature.trim().length < 2}>
                    Sign offer
                  </button>
                  <button type="button" onClick={() => setSigningId(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {offer.stage === 'signed' && (
              <p className="z-sub">Signed and awaiting project activation.</p>
            )}
          </div>
        );
      })}
    </article>
  );
}

type PendingAction =
  | { kind: 'verify'; person: string; employee: string }
  | { kind: 'rejectLink'; person: string; employee: string }
  | { kind: 'exit'; employeeId: string; label: string }
  | { kind: 'end'; assignmentId: string; label: string }
  | { kind: 'issue'; payload: Record<string, unknown>; replacing: boolean; label: string }
  | { kind: 'appoint'; payload: Record<string, unknown> };

export function Workforce({ d, p, save }: Props) {
  const [confirming, setConfirming] = useState<PendingAction | null>(null);
  const [manualExitId, setManualExitId] = useState(false);
  const [exitEmployeeId, setExitEmployeeId] = useState('');
  const [offerError, setOfferError] = useState('');
  const [appointText, setAppointText] = useState('');
  const [appointError, setAppointError] = useState('');
  const [qualifyEmployee, setQualifyEmployee] = useState('');
  const [qualifyTest, setQualifyTest] = useState('');

  if (!d.workforce) return null;
  const people: Row[] = d.people || [];
  const activeEmployees = people.filter((r: Row) => r.role === 'EMPLOYEE' && Boolean(r.active));

  async function runConfirmed() {
    if (!confirming) return;
    const action = confirming;
    setConfirming(null);
    if (action.kind === 'verify') {
      await save('p5.verify', { applicant: action.person, employeeId: action.employee, confirmed: true });
    } else if (action.kind === 'rejectLink') {
      await save('p5.rejectLink', { applicant: action.person, employeeId: action.employee, confirmed: true });
    } else if (action.kind === 'exit') {
      const ok = await save('p5.exit', { employeeId: action.employeeId, confirmed: true });
      if (ok) setExitEmployeeId('');
    } else if (action.kind === 'end') {
      await save('p5.end', { assignment: action.assignmentId, confirmed: true });
    } else if (action.kind === 'issue') {
      await save('p5.issue', action.payload);
    } else if (action.kind === 'appoint') {
      const ok = await save('p2.appoint', action.payload);
      if (ok) setAppointText('');
    }
  }

  if (!p && d.pendingLinks)
    return (
      <article className="z-card">
        <h2>Workforce access</h2>
        {confirming && (
          <div className="z-block" role="region" aria-label="Confirm action" style={{ borderColor: 'var(--accent, #2563eb)' }}>
            <strong>Confirm action</strong>
            <p>
              {confirming.kind === 'verify'
                ? `Independently verified Careers ${shortId(confirming.person)} and employee ${personLabel(people, confirming.employee)}? Leave uncertain matches pending.`
                : confirming.kind === 'rejectLink'
                  ? `Reject pending link for ${personLabel(people, confirming.employee)} and require fresh proof from both accounts?`
                  : confirming.kind === 'exit'
                    ? `Revoke all company access across Workzone, Mail, Careers, and Leads for ${confirming.label}?`
                    : confirming.kind === 'appoint'
                      ? 'Record this admin manager appointment for the submitted Leads handoff?'
                      : 'Confirm this workforce action?'}
            </p>
            <div className="z-line">
              <button type="button" className="z-primary" onClick={() => void runConfirmed()}>
                Confirm
              </button>
              <button type="button" onClick={() => setConfirming(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {d.pendingLinks.length === 0 ? (
          <p className="z-sub">No pending Careers account links.</p>
        ) : (
          d.pendingLinks.map((r: Row) => (
            <div className="z-block" key={r.employee}>
              <p>
                <strong>{personLabel(people, r.employee)}</strong> · Careers {shortId(r.person)} · Employee {shortId(r.employee)}
              </p>
              <div className="z-line">
                <button
                  type="button"
                  onClick={() => setConfirming({ kind: 'verify', person: r.person, employee: r.employee })}
                >
                  Verify employee link
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming({ kind: 'rejectLink', person: r.person, employee: r.employee })}
                >
                  Reject mismatch
                </button>
              </div>
            </div>
          ))
        )}
        <form
          className="z-block"
          onSubmit={(e) => {
            e.preventDefault();
            const rawId = exitEmployeeId.trim();
            if (!rawId) return;
            setConfirming({
              kind: 'exit',
              employeeId: rawId,
              label: personLabel(people, rawId),
            });
          }}
        >
          <div className="z-sec-head">
            <label htmlFor="wz-exit-employee">Company exit revocation</label>
            <button type="button" onClick={() => setManualExitId((v) => !v)}>
              {manualExitId ? 'Choose from list' : 'Enter ID manually'}
            </button>
          </div>
          {manualExitId ? (
            <input
              id="wz-exit-employee"
              required
              name="employee"
              placeholder="Employee UUID"
              value={exitEmployeeId}
              onChange={(e) => setExitEmployeeId(e.target.value)}
            />
          ) : (
            <select
              id="wz-exit-employee"
              required
              name="employee"
              value={exitEmployeeId}
              onChange={(e) => setExitEmployeeId(e.target.value)}
            >
              <option value="">Select active employee</option>
              {activeEmployees.map((emp: Row) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} · {emp.code || shortId(emp.id)}
                </option>
              ))}
            </select>
          )}
          <div className="z-line" style={{ marginTop: 8 }}>
            <button className="z-primary">Record company exit</button>
          </div>
        </form>
        {d.revocations?.length > 0 && (
          <div className="z-block">
            <strong>Exit revocation checks</strong>
            {d.revocations.map((r: Row) => (
              <div className="z-line" key={r.exit_id + r.app} style={{ marginTop: 6 }}>
                <span>
                  {shortId(r.exit_id)} · <strong>{r.app}</strong> · {r.state}
                </span>
                {r.state === 'urgent' && (
                  <button type="button" onClick={() => save('p5.retry', { exitId: r.exit_id })}>
                    Retry checks
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <details className="z-block">
          <summary>Manager appointments (p2.appoint)</summary>
          <p className="z-sub">
            Optional ACES Leads integration: approve a project manager appointment for a verified ACES Leads handoff before creating a Leads-linked project.
          </p>
          {d.appointments?.length > 0 && (
            <div style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
              {d.appointments.map((apt: Row) => (
                <div key={apt.handoff} style={{ fontSize: 13 }}>
                  <strong>{shortId(apt.handoff)}</strong> · Manager {personLabel(people, apt.manager)} · Requested by{' '}
                  {personLabel(people, apt.creator)} · {formatManila(Number(apt.created))}
                </div>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppointError('');
              try {
                const parsed = JSON.parse(appointText) as Record<string, unknown>;
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                  setAppointError('Paste a valid JSON handoff object.');
                  return;
                }
                setConfirming({ kind: 'appoint', payload: parsed });
              } catch {
                setAppointError('Invalid JSON payload. Copy the exact handoff JSON from Leads.');
              }
            }}
          >
            <label>
              Handoff JSON payload
              <textarea
                rows={4}
                required
                placeholder='{"handoffId":"...","opportunityId":"...","managerId":"...", ...}'
                value={appointText}
                onChange={(e) => setAppointText(e.target.value)}
              />
            </label>
            {appointError && (
              <p role="alert" className="z-sub">
                {appointError}
              </p>
            )}
            <div className="z-line" style={{ marginTop: 8 }}>
              <button className="z-primary">Review manager appointment</button>
            </div>
          </form>
        </details>
      </article>
    );

  if (!d.assignments) return null;
  const isLinked = Boolean(d.linkedProject);
  const verifiedPeople: Row[] = d.verifiedPeople || [];
  const directEmployees: Row[] = d.directEmployees || [];
  const coverageTests = [
    ...new Set(((d.staffing?.coverage || []) as Coverage[]).map((n) => n.qualificationTest).filter(Boolean)),
  ];
  const verifiedMap = new Map<string, string>(
    verifiedPeople.map((v: Row) => [String(v.person), v.name ? `${v.name} (${shortId(String(v.person))})` : shortId(String(v.person))]),
  );
  const directMap = new Map<string, string>(
    directEmployees.map((emp: Row) => [String(emp.id), `${emp.name} (${emp.email})`]),
  );

  return (
    <article className="z-card">
      <div className="z-sec-head" style={{ alignItems: 'center', marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>Project assignments</h2>
        <span className="z-pill">{isLinked ? 'Leads-linked project' : 'Direct Workzone project'}</span>
      </div>
      <p className="z-sub" style={{ marginBottom: 12 }}>
        {isLinked
          ? 'Created through the optional ACES Leads handoff. Offers require Careers verification and non-admin Project Manager activation.'
          : 'Managed directly in Workzone without an ACES Leads handoff. Issue internal offers to existing employees or verified applicants, record project qualifications, and activate eligible contributors.'}
      </p>
      {confirming && (
        <div className="z-block" role="region" aria-label="Confirm action" style={{ borderColor: 'var(--accent, #2563eb)' }}>
          <strong>Confirm action</strong>
          <p>
            {confirming.kind === 'end'
              ? `End assignment for ${confirming.label} and remove project access immediately?`
              : confirming.kind === 'issue'
                ? confirming.replacing
                  ? `Replace the existing offer for ${confirming.label} and pause project access until signed and activated again?`
                  : `Approve and issue these exact offer terms to ${confirming.label}?`
                : 'Confirm this action?'}
          </p>
          <div className="z-line">
            <button type="button" className="z-primary" onClick={() => void runConfirmed()}>
              Confirm
            </button>
            <button type="button" onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {d.assignments.map((a: Row) => {
        const displayName =
          a.employee_name ||
          verifiedMap.get(String(a.person)) ||
          directMap.get(String(a.person)) ||
          shortId(String(a.person));
        const isSelf = Boolean(d.me && a.employee_id && String(a.employee_id) === String(d.me));
        const canActivate = a.stage === 'signed' && !a.ended && (!isLinked || !d.admin) && !isSelf;
        return (
          <div key={a.id} className="z-block">
            <strong>
              {a.role} · {displayName}
            </strong>
            <p>
              {a.ended ? 'Ended' : a.stage || 'Closed'} · {shortId(a.id)}
            </p>
            {a.stage === 'signed' && !a.ended && isLinked && d.admin && (
              <p className="z-sub">
                Signed · Assigned Project Manager activates contributor (separation of duties).
              </p>
            )}
            {a.stage === 'signed' && !a.ended && !isLinked && isSelf && (
              <p className="z-sub">
                Signed · Another administrator or assigned Project Manager must activate this offer.
              </p>
            )}
            {!a.ended && (
              <div className="z-line">
                {a.passed_test && (
                  <button
                    type="button"
                    onClick={() =>
                      save('p5.qualify', { applicant: a.person, test: a.passed_test, passed: true })
                    }
                  >
                    Confirm pass · {a.passed_test}
                  </button>
                )}
                {canActivate && (
                  <button
                    type="button"
                    onClick={() => save('p5.activate', { offerId: a.offer, projectId: p })}
                  >
                    Activate contributor
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setConfirming({
                      kind: 'end',
                      assignmentId: a.id,
                      label: `${a.role} · ${displayName}`,
                    })
                  }
                >
                  End assignment
                </button>
              </div>
            )}
          </div>
        );
      })}
      {!isLinked && coverageTests.length > 0 && directEmployees.length > 0 && (
        <details className="z-block">
          <summary>Record project qualification</summary>
          <p className="z-sub">
            Record a pass or fail for a configured qualification test on this direct Workzone project.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!qualifyEmployee || !qualifyTest) return;
              await save('p5.qualify', {
                applicant: qualifyEmployee,
                test: qualifyTest,
                passed: true,
              });
            }}
          >
            <div className="z-grid">
              <label>
                Employee
                <select
                  required
                  value={qualifyEmployee}
                  onChange={(e) => setQualifyEmployee(e.target.value)}
                >
                  <option value="">Select active employee</option>
                  {directEmployees.map((emp: Row) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} · {emp.email}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Qualification test
                <select
                  required
                  value={qualifyTest}
                  onChange={(e) => setQualifyTest(e.target.value)}
                >
                  <option value="">Select test</option>
                  {coverageTests.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="z-line" style={{ marginTop: 8 }}>
              <button className="z-primary" type="submit">
                Record pass
              </button>
              <button
                type="button"
                disabled={!qualifyEmployee || !qualifyTest}
                onClick={() =>
                  void save('p5.qualify', {
                    applicant: qualifyEmployee,
                    test: qualifyTest,
                    passed: false,
                  })
                }
              >
                Record fail
              </button>
            </div>
          </form>
        </details>
      )}
      {d.admin && (
        <>
          <datalist id="wz-verified-applicants">
            {verifiedPeople.map((v: Row) => (
              <option key={v.person} value={v.person}>
                {v.name ? `${v.name} · ${v.person}` : v.person}
              </option>
            ))}
            {!isLinked &&
              directEmployees.map((emp: Row) => (
                <option key={emp.id} value={emp.id}>
                  {`${emp.name} · Direct Workzone employee`}
                </option>
              ))}
          </datalist>
          {d.staffing.coverage.map((n: Coverage) => (
            <details key={n.role}>
              <summary>Approve private offer · {n.role}</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setOfferError('');
                  const f = new FormData(e.currentTarget);
                  const field = (k: string) => String(f.get(k) ?? '').trim();
                  const applicant = field('applicant');
                  const expiresMs = parseManilaDateTime(field('expires'));
                  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
                    setOfferError('Choose a valid future expiry date and time (Manila time).');
                    return;
                  }
                  const previous = d.assignments.find((a: Row) => a.person === applicant)?.offer ?? null;
                  setConfirming({
                    kind: 'issue',
                    replacing: Boolean(previous),
                    label: verifiedMap.get(applicant) || directMap.get(applicant) || shortId(applicant),
                    payload: {
                      applicant,
                      previous,
                      role: n.role,
                      version: d.staffing.version,
                      scope: field('scope'),
                      rateCents: Math.round(Number(field('rate')) * 100),
                      unit: field('unit'),
                      currency: field('currency'),
                      start: field('start'),
                      end: field('end'),
                      expires: expiresMs,
                      approved: true,
                    },
                  });
                }}
              >
                <label>
                  {isLinked ? 'Verified applicant ID' : 'Employee or verified applicant ID'}
                  <input
                    required
                    name="applicant"
                    list="wz-verified-applicants"
                    placeholder={
                      isLinked ? 'Select or paste applicant ID' : 'Select Workzone employee or applicant ID'
                    }
                  />
                </label>
                <label>
                  Scope
                  <textarea required name="scope" />
                </label>
                <div className="z-grid">
                  <label>
                    Rate
                    <input type="number" required min="0.01" step="0.01" name="rate" />
                  </label>
                  <label>
                    Currency
                    <select name="currency">
                      <option>PHP</option>
                      <option>USD</option>
                    </select>
                  </label>
                  <label>
                    Pay unit
                    <select name="unit">
                      <option>hour</option>
                      <option>task</option>
                      <option>video hour</option>
                    </select>
                  </label>
                  <label>
                    Start
                    <input type="date" name="start" defaultValue={n.start} required />
                  </label>
                  <label>
                    End
                    <input type="date" name="end" defaultValue={n.end} required />
                  </label>
                  <label>
                    Accept by (Manila)
                    <input type="datetime-local" required name="expires" defaultValue={defaultExpiryManila()} />
                  </label>
                </div>
                {offerError && (
                  <p role="alert" className="z-sub">
                    {offerError}
                  </p>
                )}
                <button className="z-primary">Approve and issue</button>
              </form>
            </details>
          ))}
        </>
      )}
    </article>
  );
}
