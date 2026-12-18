'use client';
import { useState } from 'react';
import { day, weekStart, midnight, addDays } from '@/lib/core.mjs';
import { stages, fieldNames } from '@/lib/wz-common';
import {
  Table,
  Select,
  Stats,
  fields,
  Fields,
  type Props,
  type Row,
  format,
  phase,
  progress,
  path,
  toggle,
} from './shared';
export function Production({
  d,
  save,
  open,
  quality,
  user,
}: Props & { open: (kind: string, label?: string) => void; quality: boolean; user: string }) {
  const [board, setBoard] = useState(true),
    [selected, setSelected] = useState<string[]>([]),
    [item, setItem] = useState<Row | null>(null),
    [sample, setSample] = useState(false);
  const jobs: Row[] = d.jobs.slice(0, 100);
  const move = async (list: Row[], stage: string, owner = '') => {
    if (await save('move', { items: list.map(({ id, version }) => ({ id, version })), stage, owner }))
      setSelected([]);
  };
  function actions(j: Row) {
    return (
      <div className="z-line">
        {!j.owner && <button onClick={() => move([j], 'In Progress')}>Claim</button>}
        {j.owner === user &&
          !j.task &&
          (j.current === 'Assigned' ? (
            <button onClick={() => move([j], 'In Progress')}>Start</button>
          ) : (
            <button onClick={() => open('task', j.label)}>Submit task</button>
          ))}
        {d.review && j.current === 'Submitted' && (
          <button onClick={() => move([j], 'QA Review')}>Start QA</button>
        )}
        {d.lead && j.current === 'Approved' && (
          <button onClick={() => move([j], 'Completed')}>Complete</button>
        )}
      </div>
    );
  }
  const pick = (j: Row) => (
    <input
      type="checkbox"
      aria-label={'Select ' + j.label}
      checked={selected.includes(j.id)}
      onChange={() => setSelected(toggle(selected, j.id))}
    />
  );
  const queue: Row[] = d.queue || [];
  const configured = String(d.config.workflow || '')
    .split(/[,→\n]/)
    .map((v) => v.trim().toLowerCase());
  const sequence = [...stages, 'Failed'].sort(
    (a, b) =>
      (configured.indexOf(a.toLowerCase()) < 0 ? 99 : configured.indexOf(a.toLowerCase())) -
      (configured.indexOf(b.toLowerCase()) < 0 ? 99 : configured.indexOf(b.toLowerCase())),
  );
  const reviewers: Row[] = d.team.filter((x: Row) => x.role === 'QA');
  const details = (t: Row) =>
    (JSON.parse(t.details || '[]') as Row[]).map((v) => v.name + ' · ' + v.value).join(' / ');
  return (
    <>
      {!quality && (
        <article className="z-card">
          <div className="z-line">
            <h2>Production</h2>
            <button onClick={() => open('task')}>Log task</button>
            <button onClick={() => open('bulk-task')}>Mass upload</button>
            <button onClick={() => setBoard(!board)}>{board ? 'Table' : 'Kanban'}</button>
          </div>
          {d.lead && (
            <details>
              <summary>Allocate batch</summary>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    v = fields(form);
                  if (await save('jobs', { ...v, labels: v.labels.split(/\r?\n/).filter(Boolean) }))
                    form.reset();
                }}
              >
                <textarea name="labels" placeholder="One unique task ID per line, up to 100" required />
                <div className="z-line">
                  <Fields keys={['batch', 'due']} />
                  <Select people={d.team} />
                  <label>
                    Priority
                    <select name="priority">
                      <option>Normal</option>
                      <option>High</option>
                      <option>Urgent</option>
                    </select>
                  </label>
                  <button className="z-primary">Allocate</button>
                </div>
              </form>
            </details>
          )}
          {d.lead && (
            <form
              className="z-line"
              onSubmit={(e) => {
                e.preventDefault();
                void move(
                  jobs.filter((j) => selected.includes(j.id)),
                  'Assigned',
                  fields(e.currentTarget).owner,
                );
              }}
            >
              <Select people={d.team} />
              <button disabled={!selected.length}>Reassign {selected.length}</button>
            </form>
          )}
          {!jobs.length ? (
            <p>No allocated batches. Existing submissions appear below.</p>
          ) : board ? (
            <div className="z-board">
              {sequence.map((stage) => {
                const list = jobs.filter((j) => j.current === stage);
                return (
                  <section key={stage}>
                    <b>
                      {stage} · {list.length}
                    </b>
                    {list.map((j) => (
                      <div key={j.id}>
                        {d.lead && pick(j)} <b>{j.label}</b>
                        <p>
                          {j.owner_name || 'Open'} · {j.priority}
                        </p>
                        {j.batch} {j.due}
                        {actions(j)}
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          ) : (
            <Table
              rows={jobs.map((j) => ({ ...j, select: d.lead && pick(j), action: actions(j) }))}
              columns={[
                'select',
                'label',
                'batch',
                'priority',
                'owner_name',
                'due',
                'current',
                'action',
              ]}
            />
          )}
        </article>
      )}
      <article className="z-card">
        <h2>{quality ? 'Quality reviews' : 'Submissions'}</h2>
        {quality && (
          <>
            <p>
              {d.config.quality} · Approval threshold {d.config.threshold ?? 0}% · QA sample{' '}
              {d.config.sample ?? 100}%
            </p>
            {d.config.calibration && <p>Calibration · {d.config.calibration}</p>}
            <label>
              <input type="checkbox" checked={sample} onChange={() => setSample(!sample)} />
              Show sampled submissions
            </label>
          </>
        )}
        {item && (
          <form
            key={item.id}
            onSubmit={async (e) => {
              e.preventDefault();
              const v = fields(e.currentTarget);
              if (
                await save('review', {
                  ...v,
                  score: Number(v.score),
                  task: item.id,
                  version: item.version,
                })
              )
                setItem(null);
            }}
          >
            <h3>
              {item.video_id} · {item.name}
            </h3>
            <p>{item.notes}</p>
            <p>{details(item)}</p>
            <Fields keys={['category', 'feedback']} areas={['feedback']} />
            <div className="z-line">
              <label>
                Score
                <input name="score" type="number" min="0" max="100" required />
              </label>
              <label>
                Decision
                <select name="decision">
                  <option>Feedback</option>
                  <option>Escalate</option>
                  {d.review && <option>Revision</option>}
                  {d.approve && <option>Approve</option>}
                </select>
              </label>
              <button className="z-primary">Record review</button>
              <button type="button" onClick={() => setItem(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
        <Table
          rows={queue
            .slice(0, 100)
            .filter((t) => !sample || parseInt(t.id.slice(0, 6), 16) % 100 < (d.config.sample ?? 100))
            .map((t) => ({
              ...t,
              fields: details(t),
              reviewer:
                d.manage && t.status === 'PENDING' ? (
                  <select
                    aria-label={'QA reviewer for ' + t.video_id}
                    value={t.assigned_qa || ''}
                    onChange={(e) =>
                      save('route', { task: t.id, reviewer: e.target.value, version: t.version })
                    }
                  >
                    <option value="">Project queue</option>
                    {reviewers
                      .filter((r) => r.id !== t.user_id)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                  </select>
                ) : (
                  reviewers.find((x) => x.id === t.assigned_qa)?.name
                ),
              review:
                (d.review || d.lead) && user !== t.user_id && t.status === 'PENDING' ? (
                  <button onClick={() => setItem(t)}>Review</button>
                ) : null,
            }))}
          columns={[
            'video_id',
            'name',
            'account',
            'fields',
            'reviewer',
            'date',
            'status',
            'score',
            'category',
            'feedback',
            'review',
          ]}
        />
        {quality && (
          <details>
            <summary>Review history</summary>
            <Table
              rows={d.reviews?.map((r: Row) => ({ ...r, created: format(r.created) })) || []}
              columns={['video_id', 'name', 'created', 'score', 'category', 'feedback', 'decision']}
            />
          </details>
        )}
      </article>
    </>
  );
}
const money = (n: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(n / 100);
const ratio = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—');
export function Reports({
  d,
  p,
  data,
  from,
  to,
  range,
}: {
  d: Row;
  p: string;
  data: Row;
  from: string;
  to: string;
  range: (a: string, b: string) => void;
}) {
  const [person, setPerson] = useState(''),
    [project, setProject] = useState(p),
    [dept, setDept] = useState(''),
    [period, setPeriod] = useState('Daily');
  const people: Row[] = d.people || d.team || [],
    projects: Row[] = d.projects.filter((r: Row) => !project || project === r.id);
  const staff = people.filter((e) => (!dept || e.department === dept) && (!person || person === e.id));
  const ids = new Set(staff.map((r) => r.id));
  const matches = (r: Row) =>
    (!project || r.project_id === project) && ((!person && !dept) || ids.has(r.user_id));
  const list: Row[] = (d.production || []).filter(matches);
  const totals: Row = {},
    groups = new Map<string, Row>(),
    dates = new Map<string, number>();
  for (const row of list) {
    const date =
      period === 'Daily' ? row.date : period === 'Weekly' ? weekStart(row.date) : row.date.slice(0, 7);
    const key = [date, row.user_id, row.project_id].join('|');
    const group = groups.get(key) || {
      date,
      employee: row.name || 'Unassigned',
      project: d.projects.find((x: Row) => x.id === row.project_id)?.name,
    };
    for (const k of [
      'submitted',
      'approved',
      'failed',
      'pending',
      'revised',
      'paid',
      'assigned',
      'hours',
      'overdue',
      'points',
      'scored',
    ]) {
      group[k] = (group[k] || 0) + Number(row[k]);
      totals[k] = (totals[k] || 0) + Number(row[k]);
    }
    dates.set(date, (dates.get(date) || 0) + row.submitted);
    groups.set(key, group);
  }
  const series = Array.from(dates).sort(([a], [b]) => a.localeCompare(b)),
    max = Math.max(...dates.values(), 1);
  const output = Array.from(groups.values()).map((r) => ({
    ...r,
    hours: r.hours.toFixed(2),
    approval: ratio(r.approved, r.submitted),
    rejection: ratio(r.failed, r.submitted),
    revision: ratio(r.revised, r.submitted),
    quality: ratio(r.points, r.scored * 100),
  }));
  const allMetrics = [
    'assigned',
    'submitted',
    'approved',
    'pending',
    'paid',
    'failed',
    'revised',
    'hours',
    'approval',
    'rejection',
    'revision',
    'quality',
    'overdue',
  ];
  const chosen = fieldNames(d.config.metrics)
    .map((x) => x.toLowerCase().replace(/^revisions$/, 'revised'))
    .filter((k) => allMetrics.includes(k));
  const [full, setFull] = useState(false);
  const approved: Row[] = (data.profit_rows || []).filter(
    (r: Row) => r.approved && matches(r) && r.date >= from && r.date <= to,
  );
  const sum = (key: string) => approved.reduce((v, r) => v + (r[key] || 0), 0);
  const priced = approved.length > 0 && approved.every((r) => r.revenue_cents != null);
  const workforce = staff.filter((x) => x.active && x.role === 'EMPLOYEE'),
    assigned = workforce.filter((x) =>
      data.assignments.some(
        (a: Row) =>
          a.user_id === x.id && projects.some((v) => v.id === a.project_id && phase(v) === 'Active'),
      ),
    );
  return (
    <article className="z-card">
      <h2>{p ? 'Production report' : 'Executive dashboard'}</h2>
      <form
        key={from + to}
        className="z-line"
        onSubmit={(e) => {
          e.preventDefault();
          const v = fields(e.currentTarget);
          range(v.from, v.to);
        }}
      >
        <label>
          From
          <input name="from" type="date" required defaultValue={from} />
        </label>
        <label>
          To
          <input name="to" type="date" required defaultValue={to} />
        </label>
        <button>Apply dates</button>
        {!p && (
          <>
            <select
              aria-label="Project filter"
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">All projects</option>
              {d.projects.map((x: Row) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)}>
              <option value="">All departments</option>
              {Array.from(new Set(people.map((x) => x.department).filter(Boolean))).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </>
        )}
        <select aria-label="Employee" value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">All employees</option>
          {people.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option>Daily</option>
          <option>Weekly</option>
          <option>Monthly</option>
        </select>
      </form>
      {!p && (
        <Stats
          values={{
            'Active staff': workforce.length,
            'No active assignment': workforce.length - assigned.length,
            Utilization: ratio(assigned.length, workforce.length),
            'Active projects': projects.filter((x) => phase(x) === 'Active').length,
            Upcoming: projects.filter((x) => ['Draft', 'Onboarding', 'Training'].includes(phase(x)))
              .length,
            'Estimated payable': money(
              approved.filter((x) => !x.paid_invoice_id).reduce((n, x) => n + x.cents, 0),
            ),
            'Earned revenue': priced ? money(sum('revenue_cents')) : 'Unavailable',
            'Gross profit': priced ? money(sum('profit_cents')) : 'Unavailable',
          }}
        />
      )}
      <Stats
        values={{
          Submitted: totals.submitted || 0,
          Approved: totals.approved || 0,
          'Pending QA': totals.pending || 0,
          'Paid tasks': totals.paid || 0,
          Overdue: totals.overdue || 0,
          'Mean QA': ratio(totals.points, totals.scored * 100),
        }}
      />
      <p>
        Hours use the Manila start date. Paid tasks have a linked payment. Assignments use creation date.
        QA averages use scored work only.
      </p>
      <div className="z-chart">
        {series.map(([date, count]) => (
          <button
            key={date}
            title={date + ' · ' + count + ' submitted'}
            aria-label={date + ' · ' + count + ' submitted'}
            style={{ height: Math.max(4, (count / max) * 100) + '%' }}
            onClick={() =>
              range(
                date.length === 7 ? date + '-01' : date,
                date.length === 7
                  ? addDays(
                      new Date(Date.parse(date + '-01') + 32 * 86400000).toISOString().slice(0, 7) +
                        '-01',
                      -1,
                    )
                  : period === 'Weekly'
                    ? addDays(date, 6)
                    : date,
              )
            }
          />
        ))}
      </div>
      {chosen.length > 0 && (
        <label>
          <input type="checkbox" checked={full} onChange={() => setFull(!full)} />
          Show all reporting metrics
        </label>
      )}
      <Table
        rows={output}
        columns={[
          'date',
          'project',
          'employee',
          ...new Set(chosen.length && !full ? [...chosen, 'submitted', 'approved', 'paid'] : allMetrics),
        ]}
        exportName="production"
      />
      <h3>Project health · lifetime progress</h3>
      <Table
        rows={projects.map((x) => {
          const { target, units, percent } = progress(x);
          const days = (midnight(to) - midnight(from)) / 86400000 + 1,
            rate =
              list
                .filter((r) => r.project_id === x.id)
                .reduce((n, r) => n + (x.target ? r.approved : r.hours), 0) / days,
            remaining = target ? Math.max(0, target - units) : null;
          return {
            name: <a href={path(x.id)}>{x.name}</a>,
            due: x.due,
            progress: percent === null ? '—' : percent + '%',
            remaining: remaining?.toFixed(1),
            pending: x.pending,
            health:
              x.due && x.due < day() && percent !== 100
                ? 'Past deadline'
                : x.pending
                  ? 'Awaiting review'
                  : phase(x),
            forecast:
              remaining && rate && !person && !dept && remaining / rate < 36500
                ? addDays(day(), Math.ceil(remaining / rate))
                : '—',
          };
        })}
        columns={['name', 'due', 'progress', 'remaining', 'pending', 'health', 'forecast']}
      />
      <p>
        Forecast uses the selected period’s average daily production. Revenue and profit require captured
        client rates for every approved line.
      </p>
    </article>
  );
}
