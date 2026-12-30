'use client';
import { useRef, useState } from 'react';
import {
  Pin,
  Paperclip,
  ExternalLink,
  CheckCircle2,
  Megaphone,
  BookOpen,
  CalendarDays,
  Plus,
  Search,
  Users,
  Eye,
  Mail,
} from 'lucide-react';
import { roles, modules, widgets, starter, statuses, kinds, isEvent } from '@/lib/wz-common';
import {
  path,
  type Props,
  type Row,
  Table,
  fields,
  Fields,
  toggle,
  format,
  phase,
  Avatar,
  StatusPill,
  FilterChips,
  EmptyState,
} from './shared';
import Importer from './importer';
import { ProjectGuidelineUpload } from './guideline-pdf';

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
        <div className="z-card-head">
          <h2>{p ? 'Workspace settings' : 'Customize Home'}</h2>
          <p className="z-sub">
            {p
              ? 'Configure project metadata, targets, templates, and visible tabs.'
              : 'Set the company welcome message, overview sections, and widget order.'}
          </p>
        </div>
        {p && (
          <label className="z-template-pick">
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
          <p className="z-help">
            {p
              ? 'Target counts approved tasks. Threshold and sample use percentages. Separate optional task fields and report metrics with commas. Order board stages with arrows. Client and calibration notes are restricted to managers.'
              : 'Arrange the homepage. Use the arrows or drag each row.'}
          </p>
          <div className="z-reorder-list">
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
                <div className="z-reorder-btns">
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
              </div>
            ))}
          </div>
          <div className="z-line">
            <button className="z-primary">Save changes</button>
            {p && d.admin && <button value="template">Save reusable template</button>}
          </div>
        </form>
      </article>
      {p && (
        <>
          <ProjectGuidelineUpload
            projectId={p}
            guideline={d.guideline}
            save={save}
            refresh={props.refresh}
          />
          <article className="z-card">
            <div className="z-card-head">
              <h2>Work accounts</h2>
              {d.admin && x?.status === 'active' && (
                <a className="z-text-link" href={path(p, 'accounts')}>Manage accounts</a>
              )}
            </div>
            <Table
              compact
              rows={(d.accounts || []).map((a: Row) => ({
                ...a,
                _active: a.active ? 'Active' : 'Inactive',
                active: a.active ? 'Active' : 'Inactive',
              }))}
              columns={['name', 'sheet_tab', 'active', 'members']}
              render={{ active: (r) => <StatusPill status={r.active} /> }}
              emptyTitle="No work accounts mapped"
              emptyHint="Add work accounts in Project management to link tracker tabs."
            />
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

  const statusCounts = !p && d.admin
    ? [
        { value: '', label: 'All', count: people.length },
        { value: 'Active', label: 'Active', count: people.filter((x) => x.active).length },
        { value: 'Inactive', label: 'Inactive', count: people.filter((x) => !x.active).length },
        {
          value: 'Pending signature',
          label: 'Pending contract',
          count: people.filter((x) => x.unsigned).length,
        },
      ]
    : [];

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
              ...(!d.workforce ? ['invitation'] : []),
            ]
          : []),
      ];
  const selectable = d.manage && !(p && d.workforce);
  const allShownIds = filtered.filter((x) => !p || x.role !== 'Manager').map((x) => x.id);

  return (
    <article className="z-card">
      <div className="z-card-head z-card-head--row">
        <div>
          <h2>
            {p ? 'Project team' : 'Employee directory'}{' '}
            <span className="z-count-pill">{filtered.length}</span>
          </h2>
          <p className="z-sub">
            {p
              ? 'Manage project roles, reviewers, and individual targets.'
              : 'Browse people across departments, roles, and project assignments.'}
          </p>
        </div>
        {selectable && ids.length > 0 && (
          <span className="z-pill z-pill--info">
            <i aria-hidden="true" />
            {ids.length} selected
          </span>
        )}
      </div>

      <div className="z-toolbar">
        {!p && d.admin && (
          <FilterChips
            label="Filter by employee status"
            options={statusCounts}
            value={status}
            onChange={setStatus}
          />
        )}
        <div className="z-toolbar-controls">
          <label className="z-search-field">
            <Search size={15} aria-hidden="true" />
            <input
              aria-label="Search directory"
              placeholder="Search people or skills"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <select aria-label="Filter people" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All {p ? 'roles' : 'departments'}</option>
            {Array.from(new Set(people.map((x) => x[p ? 'role' : 'department']).filter(Boolean))).map(
              (v) => (
                <option key={v}>{v}</option>
              ),
            )}
          </select>
          {selectable && (
            <button
              type="button"
              className="z-btn-subtle"
              onClick={() => setIds(ids.length ? [] : allShownIds)}
            >
              {ids.length ? 'Clear selection' : 'Select filtered'}
            </button>
          )}
        </div>
      </div>

      <Table
        rowKey={(r) => r.id}
        columns={columns}
        selectedIds={selectable ? ids : undefined}
        onToggleRow={selectable ? (id) => setIds((prev) => toggle(prev, id)) : undefined}
        onToggleAll={selectable ? (next) => setIds(next) : undefined}
        canSelect={selectable ? (r) => !p || r.role !== 'Manager' : undefined}
        rows={filtered.map((x) => ({
          ...x,
          _name: x.name,
          _status: x.active ? 'Active' : 'Inactive',
          _contract: x.unsigned ? 'Pending' : 'Up to date',
          status: x.active ? 'Active' : 'Inactive',
          contract: x.unsigned ? 'Pending' : 'Up to date',
          invitation:
            x.pending && x.active && x.role === 'EMPLOYEE' ? (
              <button
                type="button"
                className="z-btn-ghost"
                onClick={() => save('invite', { id: x.id })}
              >
                <Mail size={13} />
                Invite
              </button>
            ) : (
              '—'
            ),
        }))}
        render={{
          name: (x) => (
            <div className="z-person-cell">
              <Avatar name={x.name} photo={x.photo} size="sm" />
              <div>
                <strong>{x.name}</strong>
                {!p && d.admin && x.email && <small className="z-cell-sub">{x.email}</small>}
                {p && x.contact_email && (
                  <small className="z-cell-sub">
                    <a className="z-contact-link" href={`mailto:${encodeURIComponent(String(x.contact_email))}`}>
                      <Mail size={11} aria-hidden="true" /> {x.contact_email}
                    </a>
                  </small>
                )}
              </div>
            </div>
          ),
          code: (x) => (x.code ? <span className="z-id-chip">{x.code}</span> : '—'),
          role: (x) => <span className="z-role-tag">{x.role}</span>,
        }}
        emptyTitle="No matching people"
        emptyHint="Try broadening your search or clearing the active filter."
        emptyAction={
          (search || filter || status) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilter('');
                setStatus('');
              }}
            >
              Clear filters
            </button>
          )
        }
      />

      {selectable && (
        <form
          className="z-panel-form"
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
              <h3>
                <Users size={16} /> Assign or update members
              </h3>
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
              <p className="z-help">
                Blank fields stay unchanged. Employee ID and photo apply to one person at a time.
              </p>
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
      {p && d.workforce && d.manage && (
        <p className="z-help" style={{ marginTop: 14 }}>
          {d.linkedProject
            ? 'Leads-linked project: membership changes are managed through the Leads-linked workforce offer and Project Manager activation workflow above.'
            : 'Direct Workzone project: assign active, fully onboarded employees through Project Management → Assign Employees, or manage staffing requests and project offers above.'}
        </p>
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
  const heading = kind === 'Announcement' ? 'Announcements' : kind;
  const emptyIcon =
    kind === 'Announcement' ? (
      <Megaphone size={20} />
    ) : kind === 'Calendar' ? (
      <CalendarDays size={20} />
    ) : (
      <BookOpen size={20} />
    );

  return (
    <article className="z-card">
      <div className="z-card-head z-card-head--row">
        <div className="z-head-inline">
          <h2>{heading}</h2>
          {items.length > 0 && <span className="z-count-pill">{items.length}</span>}
        </div>
        {d.manage && !compact && (
          <button type="button" className={edit ? '' : 'z-btn-subtle'} onClick={() => setEdit(edit ? null : {})}>
            {edit ? (
              'Cancel'
            ) : (
              <>
                <Plus size={14} /> Create
              </>
            )}
          </button>
        )}
      </div>

      {edit && (
        <form
          className="z-panel-form"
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
              <select name="priority" defaultValue={edit.priority || 'Normal'}>
                <option>Normal</option>
                <option>High</option>
                <option>Urgent</option>
              </select>
            </label>
            <label>
              <input type="checkbox" name="pinned" defaultChecked={!!edit.pinned} />
              Pin
            </label>
            <label>
              <input type="checkbox" name="required" defaultChecked={!!edit.required} />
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
          {error && <p className="z-error-text">{error}</p>}
        </form>
      )}

      {!items.length && (
        <EmptyState
          compact
          icon={emptyIcon}
          title={kind === 'Calendar' ? 'No scheduled events yet' : `No ${heading.toLowerCase()} yet`}
          hint={
            d.manage && !compact
              ? `Publish a ${kind === 'Announcement' ? 'company update' : kind === 'Calendar' ? 'scheduled event' : 'guide or policy'} for the team.`
              : `Updates published here will show up automatically.`
          }
          action={
            d.manage && !compact && !edit ? (
              <button type="button" className="z-btn-subtle" onClick={() => setEdit({})}>
                <Plus size={14} /> Create {kind === 'Announcement' ? 'announcement' : 'item'}
              </button>
            ) : undefined
          }
        />
      )}

      {items.length > 0 && (
        <div className="z-post-list">
          {items.slice(0, compact ? 3 : 300).map((x: Row) => {
            const needsAck = !!x.required && !x.ack;
            return (
              <details
                key={x.id}
                className={`z-post${x.pinned ? ' is-pinned' : ''}${needsAck ? ' is-required' : ''}`}
                onToggle={(e) => {
                  if (e.currentTarget.open && !x.seen)
                    void save('read', { id: x.id, ack: false }, x.scope);
                }}
              >
                <summary>
                  <div className="z-post-summary">
                    <div className="z-post-badges">
                      {!!x.pinned && (
                        <span className="z-mini-tag is-blue">
                          <Pin size={11} /> Pinned
                        </span>
                      )}
                      {Number(x.revision) > 1 && (
                        <span className="z-mini-tag is-blue">Updated · v{x.revision}</span>
                      )}
                      {x.priority && x.priority !== 'Normal' && <StatusPill status={x.priority} />}
                      {needsAck && <span className="z-mini-tag is-danger">Required</span>}
                      {!!x.ack && (
                        <span className="z-mini-tag is-success">
                          <CheckCircle2 size={11} /> Acknowledged
                        </span>
                      )}
                    </div>
                    <strong className="z-post-title">{x.title}</strong>
                    <span className="z-post-meta">
                      {x.kind} · {format(x.event || x.publish)} · v{x.revision}
                    </span>
                    {Number(x.revision) > 1 && x.change_note && (
                      <span className="z-post-change-preview">
                        Changed in v{x.revision}: {x.change_note}
                      </span>
                    )}
                  </div>
                </summary>
                <div className="z-post-body">
                  {Number(x.revision) > 1 && x.change_note && (
                    <p className="z-post-change-note" role="note">
                      <strong>What changed (v{x.revision}):</strong> {x.change_note}
                    </p>
                  )}
                  <Rich text={x.body} />
                  <div className="z-post-foot">
                    <div className="z-post-links">
                      {x.link && (
                        <a className="z-link-pill" href={x.link} target="_blank" rel="noreferrer">
                          <ExternalLink size={13} /> Open link
                        </a>
                      )}
                      {x.filename && (
                        <a
                          className="z-link-pill"
                          href={
                            '/api/zone?' +
                            new URLSearchParams({ project: x.scope, action: 'file', id: x.id })
                          }
                        >
                          <Paperclip size={13} /> {x.filename}
                        </a>
                      )}
                      {needsAck ? (
                        <button
                          type="button"
                          className="z-primary"
                          onClick={() => save('read', { id: x.id, ack: true }, x.scope)}
                        >
                          <CheckCircle2 size={14} /> Acknowledge
                        </button>
                      ) : null}
                    </div>
                    {d.manage && (
                      <small className="z-post-stats">
                        <Eye size={13} /> {x.readers ?? 0} read · {x.acknowledged ?? 0} acknowledged
                      </small>
                    )}
                  </div>
                </div>
              </details>
            );
          })}
        </div>
      )}

      {d.manage && !compact && (
        <details className="z-disclosure">
          <summary>Versions, schedule and receipts</summary>
          <div className="z-disclosure-body">
            <h3>Publication history</h3>
            <Table
              compact
              rows={
                d.history?.filter(match).map((h: Row) => ({
                  ...h,
                  _publish: String(h.publish || ''),
                  publish: format(h.publish),
                  edit: (
                    <button type="button" className="z-btn-ghost" onClick={() => setEdit(h)}>
                      New version
                    </button>
                  ),
                })) || []
              }
              columns={['title', 'revision', 'publish', 'change_note', 'edit']}
              emptyTitle="No publication history yet"
              emptyHint="Published versions and scheduled posts appear here."
            />
            <h3>Read receipts</h3>
            <Table
              compact
              rows={
                d.receipts?.map((r: Row) => ({
                  ...r,
                  _seen: String(r.seen || ''),
                  _ack: String(r.ack || ''),
                  seen: format(r.seen),
                  ack: format(r.ack),
                })) || []
              }
              columns={['title', 'name', 'revision', 'seen', 'ack']}
              emptyTitle="No receipts recorded"
              emptyHint="Reads and acknowledgments will appear as team members open posts."
            />
          </div>
        </details>
      )}
    </article>
  );
}
