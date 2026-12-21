import { Workforce } from './workforce';
import { useState } from 'react';
import type { Coverage, Need } from '@/lib/wz-foundation-contract';
import type { Props, Row } from './shared';

function requestFields({
  role,
  language,
  skills,
  seats,
  hours,
  start,
  end,
  timeZone,
  qualificationTest,
}: Need) {
  return { role, language, skills, seats, hours, start, end, timeZone, qualificationTest };
}

function Staffing({ d, save }: Props) {
  const rows: Coverage[] = d.staffing.coverage;
  const [edit, setEdit] = useState<number | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const selected = edit === null ? null : rows[edit];
  const write = async (staffing: Need[]) => {
    if (await save('p2.staffing', { version: d.staffing.version, staffing })) {
      setEdit(null);
      setConfirmRemove(null);
    }
  };
  return (
    <article className="z-card">
      <div className="z-card-head z-card-head--row">
        <div>
          <h2>Staffing requests</h2>
          <p className="z-sub">
            Only cleared people fill seats.{' '}
            {d.workforce ? 'Counts use current assignments.' : 'Counts use local test assignments.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setConfirmRemove(null);
            setEdit(rows.length);
          }}
        >
          Add role
        </button>
      </div>
      {rows.map((row, index) => (
        <div className="z-block" key={row.role}>
          <div className="z-sec-head">
            <strong>
              {row.role} · {row.language}
            </strong>
            <button
              type="button"
              onClick={() => {
                setConfirmRemove(null);
                setEdit(index);
              }}
            >
              Edit {row.role}
            </button>
          </div>
          <p>
            {row.skills.join(', ')} · {row.hours} hours per seat · {row.start} – {row.end} (
            {row.timeZone})
          </p>
          <p>Qualification test · {row.qualificationTest}</p>
          <div className="z-line">
            <strong>
              {row.gap} open of {row.seats}
            </strong>
            <span>{row.pending} pending offer</span>
            <span>{row.signed} signed, awaiting activation</span>
            <span>{row.awaiting} active, awaiting clearance</span>
            <span>{row.ready} ready</span>
          </div>
        </div>
      ))}
      {edit !== null && (
        <form
          key={edit}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const field = (name: string) => String(data.get(name) ?? '').trim();
            const next = rows.map(requestFields);
            next[edit] = {
              role: field('role'),
              language: field('language'),
              skills: field('skills')
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
              seats: Number(field('seats')),
              hours: Number(field('hours')),
              start: field('start'),
              end: field('end'),
              timeZone: field('timeZone'),
              qualificationTest: field('qualificationTest'),
            };
            void write(next);
          }}
        >
          <div className="z-grid">
            <label>
              Role
              <input required name="role" defaultValue={selected?.role} />
            </label>
            <label>
              Language
              <input required name="language" defaultValue={selected?.language} />
            </label>
            <label>
              Skills, comma separated
              <input required name="skills" defaultValue={selected?.skills.join(', ')} />
            </label>
            <label>
              Qualification test
              <input required name="qualificationTest" defaultValue={selected?.qualificationTest} />
            </label>
            <label>
              Seats
              <input required type="number" min="1" name="seats" defaultValue={selected?.seats} />
            </label>
            <label>
              Hours per seat
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                name="hours"
                defaultValue={selected?.hours}
              />
            </label>
            <label>
              Start
              <input required type="date" name="start" defaultValue={selected?.start} />
            </label>
            <label>
              End
              <input required type="date" name="end" defaultValue={selected?.end} />
            </label>
            <label>
              Time zone
              <input required name="timeZone" defaultValue={selected?.timeZone ?? 'Asia/Manila'} />
            </label>
          </div>
          <div className="z-line">
            <button className="z-primary">Save request</button>
            <button
              type="button"
              onClick={() => {
                setEdit(null);
                setConfirmRemove(null);
              }}
            >
              Cancel
            </button>
            {selected && confirmRemove !== edit && (
              <button type="button" onClick={() => setConfirmRemove(edit)}>
                Remove request
              </button>
            )}
          </div>
          {selected && confirmRemove === edit && (
            <div className="z-block" role="region" aria-label="Confirm removal" style={{ marginTop: 8 }}>
              <p>Remove this staffing request? Existing assignments will remain.</p>
              <div className="z-line">
                <button
                  type="button"
                  className="z-primary"
                  onClick={() => void write(rows.filter((_, index) => index !== edit).map(requestFields))}
                >
                  Confirm removal
                </button>
                <button type="button" onClick={() => setConfirmRemove(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </form>
      )}
    </article>
  );
}

function resolveName(list: Row[], id: string): string {
  const row = list.find((item) => item.id === id);
  if (!row) return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
  return `${row.name}${row.code ? ` (${row.code})` : ''}`;
}

function resolveSubject(d: Props['d'], kind: string, subjectId: string): string {
  if (kind === 'publication') {
    const post = (d.posts || []).find((p: Row) => p.id === subjectId);
    return post ? `${post.title} · v${post.revision}` : subjectId;
  }
  return resolveName(d.people || [], subjectId);
}

function Recovery({ d, p, save, now }: Props & { now: number }) {
  const [kind, setKind] = useState(p ? 'publication' : 'mailbox');
  const choices: Row[] =
    kind === 'publication'
      ? d.posts.filter((r: Row) => r.kind === 'Announcement' && r.scope === p)
      : d.people.filter(
          (r: Row) => r.role === 'EMPLOYEE' && Boolean(r.active) === (kind === 'mailbox'),
        );
  return (
    <article className="z-card">
      <h2>Recovery queue</h2>
      <p className="z-sub">
        {d.liveMail
          ? 'Admin review required. Dispatches connect to the configured ACES Mail bridge.'
          : 'Admin review only. Running in local simulation mode (no live mail sent).'}
      </p>
      <form
        className="z-line"
        onSubmit={(e) => {
          e.preventDefault();
          const subjectId = new FormData(e.currentTarget).get('subject');
          void save('p2.review', { kind, subjectId, confirmed: true });
        }}
      >
        {!p && (
          <select aria-label="Request" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="mailbox">Mailbox setup</option>
            <option value="revoke">Revoke access</option>
            <option value="publication">Company notification</option>
          </select>
        )}
        <select
          required
          name="subject"
          key={kind}
          aria-label={kind === 'publication' ? 'Announcement version' : 'Employee'}
        >
          <option value="">
            {kind === 'publication' ? 'Choose announcement' : 'Choose employee'}
          </option>
          {choices.map((r) => (
            <option key={r.id} value={r.id}>
              {kind === 'publication'
                ? r.title + ' · v' + r.revision
                : r.name + ' · ' + (r.code || r.id)}
            </option>
          ))}
        </select>
        <button className="z-primary">{p ? 'Review notification' : 'Record admin review'}</button>
      </form>
      {!d.recovery.length && <p className="z-sub">No requests to recover.</p>}
      {d.recovery.map((r: Row) => (
        <div className="z-block" key={r.kind + r.subjectId} style={{ overflowWrap: 'anywhere' }}>
          <strong>
            {r.kind} · {resolveSubject(d, r.kind, r.subjectId)}
          </strong>
          <p>
            Owner {resolveName(d.people || [], r.owner)} · {Math.max(0, Math.floor((now - r.created) / 60000))} min old
          </p>
          <p>Last result · {r.result}</p>
          <p>Next action · {r.next}</p>
          {d.workforce && r.kind !== 'revoke' && (
            <button
              type="button"
              onClick={() =>
                save('p5.dispatch', { retryKey: [r.kind, p || 'company', r.subjectId].join(':') })
              }
            >
              {d.liveMail ? 'Dispatch to Mail' : 'Simulate dispatch'}
            </button>
          )}
        </div>
      ))}
    </article>
  );
}

export function FoundationPanel(props: Props & { now: number }) {
  return (
    <>
      {props.d.staffing && <Staffing key={props.d.staffing.version} {...props} />}
      <Workforce {...props} />
      {props.d.recovery && <Recovery {...props} />}
    </>
  );
}
