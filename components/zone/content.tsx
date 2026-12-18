'use client';
import { useRef, useState } from 'react';
import { roles, modules, widgets, starter, statuses, kinds, isEvent } from '@/lib/wz-common';
import { type Props, type Row, Table, fields, Fields, toggle, format, phase } from './shared';
import Importer from './importer';
export function Settings(props: Props & { project?: Row }) {
  const { d, p, save, project: x } = props;
  const list = p ? modules : widgets,
    c = d.config;
  const [order, setOrder] = useState<string[]>(c.order || list),
    [hidden, setHidden] = useState<string[]>(c.hidden || []),
    [preset, setPreset] = useState(-1);
  const choices = [...starter, ...(d.templates || [])];
  const initial = {
    ...c,
    ...choices[preset]?.config,
    ...(x
      ? {
          name: x.name,
          description: x.description,
          target: x.target,
          work: x.work_enabled ? x.work_url : '',
          assistant: x.assistant_enabled ? x.assistant_url : '',
        }
      : {}),
  };
  function move(i: number, j: number) {
    const next = [...order];
    next.splice(j, 0, ...next.splice(i, 1));
    setOrder(next);
  }
  const long = p
    ? [
        'description',
        'objectives',
        'requirements',
        'milestones',
        'guidelines',
        'quality',
        'calibration',
        'workflow',
        'fields',
        'metrics',
        'client',
      ]
    : ['mission', 'values', 'structure'];
  return (
    <>
      <article className="z-card">
        <h2>{p ? 'Workspace settings' : 'Customize Home'}</h2>
        {p && (
          <label>
            Apply template
            <select value={preset} onChange={(e) => setPreset(Number(e.target.value))}>
              <option value={-1}>Current configuration</option>
              {choices.map((v, i) => (
                <option key={i} value={i}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <form
          key={preset}
          onSubmit={(e) => {
            e.preventDefault();
            const v = fields(e.currentTarget);
            const data: Row = { ...v, order, hidden };
            if (p) {
              for (const k of ['target', 'daily', 'weekly', 'threshold', 'sample'])
                data[k] = Number(v[k]);
              data.tracking = !!v.tracking;
            }
            const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
            if (action === 'template') {
              const name = prompt(
                'Save as template. Exclude any confidential text from the guideline, field and QA settings.',
              );
              if (name) void save('template', { name, config: data });
            } else void save('settings', { data, version: d.version });
          }}
        >
          {x && (
            <div className="z-line">
              <label>
                Status
                <select name="status" defaultValue={phase(x)}>
                  {statuses.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label>
                <input type="checkbox" name="tracking" defaultChecked={!!x.time_tracking_enabled} />
                Time tracking
              </label>
            </div>
          )}
          <Fields
            keys={[
              ...(p
                ? [
                    'name',
                    'category',
                    'icon',
                    'cover',
                    'start',
                    'due',
                    'target',
                    'daily',
                    'weekly',
                    'threshold',
                    'sample',
                    'work',
                    'assistant',
                  ]
                : ['welcome']),
              ...long,
            ]}
            areas={long}
            value={initial}
          />
          <p>
            {p
              ? 'Target counts approved tasks. Threshold and sample use percentages. Separate optional task fields and report metrics with commas. Order board stages with arrows. Client and calibration notes are restricted to managers.'
              : 'Arrange the homepage. Use the arrows or drag each row.'}
          </p>
          {order.map((k, i) => (
            <div
              draggable
              key={k}
              className="z-line z-reorder"
              onDragStart={(e) => e.dataTransfer.setData('text/plain', String(i))}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const j = Number(e.dataTransfer.getData('text/plain'));
                if (order[j]) move(j, i);
              }}
            >
              <label>
                <input
                  type="checkbox"
                  checked={!hidden.includes(k)}
                  onChange={() => setHidden(toggle(hidden, k))}
                />
                {k}
              </label>
              <button
                type="button"
                disabled={!i}
                aria-label={'Move ' + k + ' up'}
                onClick={() => move(i, i - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                disabled={i === order.length - 1}
                aria-label={'Move ' + k + ' down'}
                onClick={() => move(i, i + 1)}
              >
                ↓
              </button>
            </div>
          ))}
          <div className="z-line">
            <button className="z-primary">Save changes</button>
            {p && d.admin && <button value="template">Save reusable template</button>}
          </div>
        </form>
      </article>
      {p && (
        <>
          <article className="z-card">
            <h2>Work accounts</h2>
            <Table rows={d.accounts || []} columns={['name', 'sheet_tab', 'active', 'members']} />
          </article>
          <Importer p={p} runs={d.runs} refresh={props.refresh} />
        </>
      )}
    </>
  );
}
export function Directory({ p, d, save }: Props) {
  const [ids, setIds] = useState<string[]>([]),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState(''),
    [status, setStatus] = useState('');
  const people: Row[] = p ? d.team : d.people;
  const filtered = people.filter(
    (x) =>
      (!filter || x[p ? 'role' : 'department'] === filter) &&
      (!status ||
        (status === 'Pending signature' ? x.unsigned : status === 'Active' ? x.active : !x.active)) &&
      Object.values(x).join(' ').toLowerCase().includes(search.toLowerCase()),
  );
  const columns = p
    ? [
        'name',
        'role',
        'lead',
        ...(d.lead || d.review ? ['training', 'target', 'availability', 'workload'] : []),
      ]
    : [
        'name',
        'department',
        'position',
        ...(d.admin
          ? [
              'code',
              'email',
              'projects',
              'lead',
              'employment',
              'start',
              'status',
              'training',
              'contract',
              'skills',
              'languages',
              'availability',
              'approved',
              'invitation',
            ]
          : []),
      ];
  const selectable = d.manage;
  return (
    <article className="z-card">
      <h2>
        {p ? 'Project team' : 'Employee directory'} · {filtered.length}
      </h2>
      <div className="z-line">
        <input
          aria-label="Search directory"
          placeholder="Search people or skills"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select aria-label="Filter people" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All {p ? 'roles' : 'departments'}</option>
          {Array.from(new Set(people.map((x) => x[p ? 'role' : 'department']).filter(Boolean))).map(
            (v) => (
              <option key={v}>{v}</option>
            ),
          )}
        </select>
        {!p && d.admin && (
          <select
            aria-label="Employee status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            <option>Active</option>
            <option>Inactive</option>
            <option>Pending signature</option>
          </select>
        )}
        {selectable && (
          <button
            onClick={() =>
              setIds(
                ids.length ? [] : filtered.filter((x) => !p || x.role !== 'Manager').map((x) => x.id),
              )
            }
          >
            {ids.length ? 'Clear selection' : 'Select filtered'}
          </button>
        )}
      </div>
      <Table
        columns={[...(selectable ? ['select'] : []), 'photo', ...columns]}
        rows={filtered.map((x) => ({
          ...x,
          photo: (
            <span
              className="z-photo"
              style={x.photo ? { backgroundImage: 'url(' + JSON.stringify(x.photo) + ')' } : {}}
            >
              {!x.photo && x.name[0]}
            </span>
          ),
          select: (
            <input
              type="checkbox"
              aria-label={'Select ' + x.name}
              checked={ids.includes(x.id)}
              onChange={() => setIds(toggle(ids, x.id))}
            />
          ),
          status: x.active ? 'Active' : 'Inactive',
          contract: x.unsigned ? 'Pending' : 'Up to date',
          invitation:
            x.pending && x.active && x.role === 'EMPLOYEE' ? (
              <button onClick={() => save('invite', { id: x.id })}>Invite</button>
            ) : (
              '—'
            ),
        }))}
      />
      {selectable && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const v = fields(e.currentTarget);
            const remove = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'remove';
            if (!confirm('Apply changes to ' + ids.length + ' people?')) return;
            if (
              await save(
                p ? 'team' : 'profile',
                p
                  ? { ...v, ids, remove, target: Number(v.target), approve: !!v.approve }
                  : { ...v, ids },
              )
            )
              setIds([]);
          }}
        >
          {p ? (
            <>
              <h3>Assign or update members</h3>
              <label>
                Existing employees
                <select
                  multiple
                  size={6}
                  value={ids}
                  onChange={(e) => setIds(Array.from(e.target.selectedOptions, (x) => x.value))}
                >
                  {d.candidates?.map((x: Row) => (
                    <option key={x.id} value={x.id}>
                      {x.name} · {x.id}
                    </option>
                  ))}
                </select>
              </label>
              <div className="z-line">
                <label>
                  Project role
                  <select name="role">
                    {roles
                      .filter((r) => r !== 'Manager' || d.admin)
                      .map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                  </select>
                </label>
                {d.admin && (
                  <label>
                    <input type="checkbox" name="approve" />
                    Grant QA approval
                  </label>
                )}
              </div>
              <Fields keys={['lead', 'training', 'target']} />
            </>
          ) : (
            <>
              <h3>Update selected profiles</h3>
              <p>Blank fields stay unchanged. Employee ID and photo apply to one person at a time.</p>
              <Fields
                keys={[
                  'code',
                  'department',
                  'position',
                  'start',
                  'employment',
                  'languages',
                  'skills',
                  'availability',
                  'photo',
                ]}
              />
            </>
          )}
          <div className="z-line">
            <button className="z-primary" disabled={!ids.length}>
              Apply to {ids.length}
            </button>
            {p && (
              <button disabled={!ids.length} value="remove">
                Remove membership
              </button>
            )}
          </div>
        </form>
      )}
    </article>
  );
}
export function Rich({ text }: { text: string }) {
  return (
    <div className="z-rich">
      {text?.split('\n').map((line, i) => (
        <div key={i}>
          {line.startsWith('## ') ? (
            <h3>{line.slice(3)}</h3>
          ) : (
            line
              .split(/(\*\*[^*]+\*\*|_[^_]+_)/g)
              .map((piece, j) =>
                piece.startsWith('**') ? (
                  <b key={j}>{piece.slice(2, -2)}</b>
                ) : piece.startsWith('_') ? (
                  <em key={j}>{piece.slice(1, -1)}</em>
                ) : (
                  piece
                ),
              )
          )}
        </div>
      ))}
    </div>
  );
}
export function Posts(props: Props & { kind: string; compact?: boolean }) {
  const { d, p, save, kind, compact } = props;
  const match = (x: Row) =>
    x.scope === p &&
    (kind === 'Calendar'
      ? isEvent(x.kind)
      : kind === 'Announcement'
        ? x.kind === 'Announcement'
        : !isEvent(x.kind) && x.kind !== 'Announcement');
  const items = d.posts.filter(match),
    editor = useRef<HTMLTextAreaElement>(null);
  const [edit, setEdit] = useState<Row | null>(null),
    [error, setError] = useState('');
  const stamp = (s: string) => (s ? Date.parse(s + ':00+08:00') : null);
  function mark(prefix: string, suffix: string) {
    const el = editor.current!;
    el.setRangeText(
      prefix + el.value.slice(el.selectionStart, el.selectionEnd) + suffix,
      el.selectionStart,
      el.selectionEnd,
      'select',
    );
    el.focus();
  }
  return (
    <article className="z-card">
      <div className="z-line">
        <h2>{kind === 'Announcement' ? 'Announcements' : kind}</h2>
        {d.manage && !compact && (
          <button onClick={() => setEdit(edit ? null : {})}>{edit ? 'Cancel' : 'Create'}</button>
        )}
      </div>
      {edit && (
        <form
          key={edit.id || 'new'}
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              v = fields(form),
              file = (form.elements.namedItem('file') as HTMLInputElement).files?.[0];
            setError('');
            if (file && file.size > 2000000) return setError('Attachments must be under 2 MB.');
            const attachment = file
              ? await new Promise<string>((resolve) => {
                  const r = new FileReader();
                  r.onload = () => resolve(String(r.result).split(',')[1]);
                  r.readAsDataURL(file);
                })
              : null;
            if (
              await save('publish', {
                ...v,
                family: edit.family,
                pinned: !!v.pinned,
                required: !!v.required,
                publish: stamp(v.publish) || Date.now(),
                expires: stamp(v.expires),
                event: stamp(v.event),
                file: file ? { name: file.name, data: attachment } : undefined,
              })
            )
              setEdit(null);
          }}
        >
          <div className="z-line">
            <label>
              Type
              <select name="kind" defaultValue={edit.kind}>
                {kinds
                  .filter((k) => match({ kind: k, scope: p }))
                  .map((k) => (
                    <option key={k}>{k}</option>
                  ))}
              </select>
            </label>
            <label>
              Priority
              <select name="priority">
                <option>Normal</option>
                <option>High</option>
                <option>Urgent</option>
              </select>
            </label>
            <label>
              <input type="checkbox" name="pinned" />
              Pin
            </label>
            <label>
              <input type="checkbox" name="required" />
              Require acknowledgment
            </label>
          </div>
          <Fields keys={['title', 'link', 'note']} value={edit} />
          <div className="z-line">
            <button type="button" onClick={() => mark('**', '**')}>
              <b>Bold</b>
            </button>
            <button type="button" onClick={() => mark('_', '_')}>
              <em>Italic</em>
            </button>
            <button type="button" onClick={() => mark('## ', '')}>
              Heading
            </button>
          </div>
          <textarea ref={editor} aria-label="Message" name="body" rows={6} defaultValue={edit.body} />
          <label>
            PDF or Office document · up to 2 MB
            <input type="file" name="file" accept=".pdf,.docx,.pptx,.xlsx" />
          </label>
          <div className="z-line">
            <label>
              Publish in Manila
              <input name="publish" type="datetime-local" />
            </label>
            <label>
              Expires
              <input name="expires" type="datetime-local" />
            </label>
            {kind === 'Calendar' && (
              <label>
                Event time
                <input type="datetime-local" name="event" required />
              </label>
            )}
            <button className="z-primary">Publish or schedule</button>
          </div>
          {error}
        </form>
      )}
      {!items.length && <p>No published items yet.</p>}
      {items.slice(0, compact ? 3 : 300).map((x: Row) => (
        <details
          key={x.id}
          onToggle={(e) => {
            if (e.currentTarget.open && !x.seen) void save('read', { id: x.id, ack: false }, x.scope);
          }}
        >
          <summary>
            {x.pinned ? 'Pinned · ' : ''}
            {x.priority !== 'Normal' ? x.priority + ' · ' : ''}
            {x.title} {x.required && !x.ack ? ' · Acknowledgment required' : ''}
          </summary>
          <p>
            {x.kind} · {format(x.event || x.publish)} · v{x.revision}
          </p>
          <Rich text={x.body} />
          <div className="z-line">
            {x.link && (
              <a href={x.link} target="_blank" rel="noreferrer">
                Open link ↗
              </a>
            )}
            {x.filename && (
              <a
                href={'/api/zone?' + new URLSearchParams({ project: x.scope, action: 'file', id: x.id })}
              >
                {x.filename}
              </a>
            )}
            {x.required && !x.ack ? (
              <button onClick={() => save('read', { id: x.id, ack: true }, x.scope)}>Acknowledge</button>
            ) : x.ack ? (
              'Acknowledged'
            ) : (
              ''
            )}
            {d.manage && (
              <small>
                {x.readers} read · {x.acknowledged} acknowledged
              </small>
            )}
          </div>
        </details>
      ))}
      {d.manage && !compact && (
        <details>
          <summary>Versions, schedule and receipts</summary>
          <Table
            rows={
              d.history?.filter(match).map((h: Row) => ({
                ...h,
                publish: format(h.publish),
                edit: <button onClick={() => setEdit(h)}>New version</button>,
              })) || []
            }
            columns={['title', 'revision', 'publish', 'change_note', 'edit']}
          />
          <Table
            rows={
              d.receipts?.map((r: Row) => ({ ...r, seen: format(r.seen), ack: format(r.ack) })) || []
            }
            columns={['title', 'name', 'revision', 'seen', 'ack']}
          />
        </details>
      )}
    </article>
  );
}
