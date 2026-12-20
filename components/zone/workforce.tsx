import { useState } from 'react';
import { api, type Props, type Row } from './shared';
import type { Coverage } from '@/lib/wz-foundation-contract';

export function EmployeeLink() {
  const [code, show] = useState('');
  return (
    <details
      className="z-card"
      onToggle={(e) => {
        if (!e.currentTarget.open) show('');
      }}
    >
      <summary>Link my Careers account</summary>
      <p>Enter this one-time code only in your own Careers account. It expires in five minutes.</p>
      <button
        type="button"
        onClick={async () => {
          try {
            show((await api('', 'p5.linkCode', {})).code);
          } catch {
            show('Unable to create a code.');
          }
        }}
      >
        Create link code
      </button>
      <output style={{ overflowWrap: 'anywhere' }}>{code}</output>
    </details>
  );
}
export function Workforce({ d, p, save }: Props) {
  if (!d.workforce) return null;
  if (!p && d.pendingLinks)
    return (
      <article className="z-card">
        <h2>Workforce access</h2>
        {d.pendingLinks.map((r: Row) => (
          <div className="z-block" key={r.employee}>
            <p>
              Careers {r.person} · Employee {r.employee}
            </p>
            <button
              type="button"
              onClick={() => {
                if (
                  confirm(
                    'Have you independently verified both IDs? Leave uncertain matches pending.',
                  )
                )
                  void save('p5.verify', {
                    applicant: r.person,
                    employeeId: r.employee,
                    confirmed: true,
                  });
              }}
            >
              Verify employee link
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm('Reject this pending link and require fresh proof from both accounts?'))
                  void save('p5.rejectLink', {
                    applicant: r.person,
                    employeeId: r.employee,
                    confirmed: true,
                  });
              }}
            >
              Reject mismatch
            </button>
          </div>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const employeeId = new FormData(e.currentTarget).get('employee');
            if (confirm('Revoke all company access for ' + employeeId + '?'))
              void save('p5.exit', { employeeId, confirmed: true });
          }}
        >
          <label>
            Employee ID
            <input required name="employee" />
          </label>
          <button>Record company exit</button>
        </form>
        {d.revocations.map((r: Row) => (
          <p key={r.exit_id + r.app}>
            {r.exit_id} · {r.app} · {r.state}{' '}
            {r.state === 'urgent' && r.app !== 'leads' && (
              <button type="button" onClick={() => save('p5.retry', { exitId: r.exit_id })}>
                Retry checks
              </button>
            )}
          </p>
        ))}
      </article>
    );
  if (!d.assignments) return null;
  return (
    <article className="z-card">
      <h2>Project assignments</h2>
      {d.assignments.map((a: Row) => (
        <div key={a.id} className="z-block">
          <strong>
            {a.role} · {a.person}
          </strong>
          <p>
            {a.ended ? 'Ended' : a.stage || 'Closed'} · {a.id}
          </p>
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
              {a.stage === 'signed' && !d.admin && (
                <button
                  type="button"
                  onClick={() => save('p5.activate', { offerId: a.offer, projectId: p })}
                >
                  Activate contributor
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (confirm('End this assignment and remove project access?'))
                    void save('p5.end', { assignment: a.id, confirmed: true });
                }}
              >
                End assignment
              </button>
            </div>
          )}
        </div>
      ))}
      {d.admin &&
        d.staffing.coverage.map((n: Coverage) => (
          <details key={n.role}>
            <summary>Approve private offer · {n.role}</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const field = (k: string) => String(f.get(k)).trim();
                const applicant = field('applicant'),
                  previous = d.assignments.find((a: Row) => a.person === applicant)?.offer ?? null;
                if (
                  confirm(
                    previous
                      ? 'Replace this offer and pause access until signed and activated again?'
                      : 'Approve these exact terms?',
                  )
                )
                  void save('p5.issue', {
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
                    expires: Date.parse(field('expires') + '+08:00'),
                    approved: true,
                  });
              }}
            >
              <label>
                Verified applicant ID
                <input required name="applicant" />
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
                  <input type="datetime-local" required name="expires" />
                </label>
              </div>
              <button className="z-primary">Approve and issue</button>
            </form>
          </details>
        ))}
    </article>
  );
}
