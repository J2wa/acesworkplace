'use client';
import { useEffect, useState, useRef, useCallback } from 'react';
import {
  Bell,
  ArrowUpRight,
  Search,
  Layers,
  Plus,
  CalendarDays,
  Users,
  UserRound,
  List,
  LayoutGrid,
  Megaphone,
  ArrowRight,
  SlidersHorizontal,
} from 'lucide-react';
import { day, addDays } from '@/lib/core.mjs';
import { widgets, modules, topics } from '@/lib/wz-common';
import { api, path, jump, Stats, Table, phase, progress, format, toggle, type Row } from './shared';
import { Directory, Posts, Rich, Settings } from './content';
import { Production, Reports } from './production';
import Importer from './importer';

export const zonePages = [
  'Home',
  'Projects',
  'Calendar',
  'Directory',
  'Bulk',
  'Resources',
  'Executive',
  'Notifications',
];
export function locationPage() {
  const [, base, id, tab] = location.pathname.split('/').map(decodeURIComponent);
  return {
    page: base === 'projects' ? 'Projects' : base === 'work' ? id : 'Overview',
    p: base === 'projects' ? id || '' : '',
    tab: tab || 'overview',
  };
}
type Nav = { data: Row; go: (page: string, p?: string, tab?: string) => void };
export function CompanyNotice({
  go,
  onUnread,
}: Pick<Nav, 'go'> & { onUnread: (n: number) => void }) {
  const [notice, setNotice] = useState<{ title: string; count: number } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    async function read() {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const response = await fetch('/api/zone?view=Overview', {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) return;
        const result = await response.json();
        if (controller.signal.aborted) return;
        onUnread(result.notices.filter((n: Row) => n.created > result.seen).length);
        const required = result.posts.filter((n: Row) => n.required && !n.ack);
        const post =
          required[0] ||
          result.posts.find((n: Row) => n.kind === 'Announcement' && n.pinned && !n.seen);
        setNotice(post ? { title: post.title, count: required.length } : null);
      } catch {
        /* A feed refresh must not block working on the dashboard. */
      } finally {
        reading = false;
      }
    }
    void read();
    const interval = setInterval(read, 60000);
    window.addEventListener('focus', read);
    return () => {
      controller.abort();
      clearInterval(interval);
      window.removeEventListener('focus', read);
    };
  }, [onUnread]);
  if (!notice) return null;
  return (
    <button type="button" className="company-notice" onClick={() => go('Home')}>
      <Megaphone size={17} />
      <b>{notice.count ? 'Required reading (' + notice.count + ')' : 'Company announcement'}</b>
      <span>{notice.title}</span>
      <ArrowRight size={17} />
    </button>
  );
}
export function Finder({ data, go, pages, unread }: Nav & { pages: string[]; unread: number }) {
  const dialog = useRef<HTMLDialogElement>(null),
    [q, setQ] = useState(''),
    [hits, setHits] = useState<{ term: string; items: Row[] }>({ term: '', items: [] });
  useEffect(() => {
    if (q.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          '/api/zone?action=search&q=' + encodeURIComponent(q.trim().slice(0, 100)),
          { signal: controller.signal, cache: 'no-store' },
        );
        if (res.ok) setHits({ term: q, items: await res.json() });
      } catch {
        /* Local navigation stays available offline. */
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        dialog.current?.showModal();
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const local = [
    ...pages.map((page) => ({ name: page === 'Home' ? 'Company home' : page, page, id: '' })),
    ...data.projects
      .filter((x: Row) => !x.deleted_at)
      .map((x: Row) => ({ name: x.name, page: 'Projects', id: x.id })),
  ].filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));
  const list: Row[] = [...local, ...(hits.term === q ? hits.items : [])];
  function select(x: Row) {
    dialog.current?.close();
    setQ('');
    go(x.page, x.id, x.tab);
  }
  return (
    <div className="z-finder">
      <button aria-label="Search workspace" onClick={() => dialog.current?.showModal()}>
        <Search size={16} />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      <button aria-label={'Notifications ' + unread} onClick={() => go('Notifications')}>
        <Bell size={17} />
        {unread > 0 && <b>{unread}</b>}
      </button>
      <dialog ref={dialog} className="zone">
        <input
          autoFocus
          placeholder="Search pages, projects, people, posts and task IDs"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && list.length) select(list[0]);
          }}
        />
        {list.map((x, i) => (
          <button key={x.name + i} onClick={() => select(x)}>
            {x.name}
            <ArrowUpRight size={14} />
          </button>
        ))}
        {!list.length && <p>No matches.</p>}
        <button onClick={() => dialog.current?.close()}>Close</button>
      </dialog>
    </div>
  );
}
function Projects({ projects, compact = false }: { projects: Row[]; compact?: boolean }) {
  const [list, setList] = useState(false),
    [status, setStatus] = useState(''),
    [q, setQ] = useState('');
  const matches = projects.filter(
    (x) =>
      (!status || status === phase(x)) &&
      [x.name, x.category, phase(x), x.managers].join(' ').toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <section>
      <div className="z-line">
        <h2>
          Projects <span className="count-pill">{matches.length}</span>
        </h2>
        {compact ? (
          <a href={jump('Projects')}>View all ↗</a>
        ) : (
          <>
            <input
              placeholder="Search projects"
              aria-label="Search projects"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select
              aria-label="Filter by project status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {Array.from(new Set(projects.map(phase)))
                .sort()
                .map((name) => (
                  <option key={name}>{name}</option>
                ))}
            </select>
            <div className="z-views" role="group" aria-label="Project layout">
              <button
                aria-label="Grid view"
                title="Grid view"
                aria-pressed={!list}
                onClick={() => setList(false)}
              >
                <LayoutGrid size={17} />
              </button>
              <button
                aria-label="List view"
                title="List view"
                aria-pressed={list}
                onClick={() => setList(true)}
              >
                <List size={17} />
              </button>
            </div>
          </>
        )}
      </div>
      {!matches.length ? (
        <div className="z-card z-empty">
          <Layers size={24} />
          <h3>{projects.length ? 'No matching projects' : 'No projects yet'}</h3>
          {projects.length > 0 && (
            <button
              onClick={() => {
                setStatus('');
                setQ('');
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      ) : list ? (
        <Table
          columns={[
            'name',
            'category',
            'managers',
            'status',
            'size',
            'start',
            'due',
            'progress',
            'latest',
          ]}
          rows={matches.map((x) => ({
            ...x,
            name: <a href={path(x.id)}>{x.name}</a>,
            status: phase(x),
            progress: progress(x).percent === null ? '—' : progress(x).percent + '%',
          }))}
        />
      ) : (
        <div className="z-cards">
          {matches.slice(0, compact ? 4 : matches.length).map((x) => {
            const { target, percent, units } = progress(x);
            return (
              <a href={path(x.id)} className="z-card z-project" key={x.id}>
                <div
                  className="z-cover"
                  style={{
                    backgroundImage: x.cover
                      ? 'linear-gradient(90deg,#041a46bb,#041a4622),url(' +
                        JSON.stringify(x.cover) +
                        ')'
                      : 'radial-gradient(circle at 90% 10%,' +
                        (x.color || '#457bd1') +
                        ',transparent 65%), linear-gradient(120deg,#0c3285,#255fce)',
                  }}
                >
                  <span>{x.icon || <Layers size={18} />}</span>
                  <b>{phase(x)}</b>
                  <ArrowUpRight size={18} />
                </div>
                <div className="z-project-body">
                  <small>{x.category || 'Project'}</small>
                  <h3>{x.name}</h3>
                  <p>
                    <Users size={15} />
                    {x.size} {x.size === 1 ? 'member' : 'members'}
                  </p>
                  <p>
                    <UserRound size={15} />
                    {x.managers || 'No manager assigned'}
                  </p>
                  <p>
                    <CalendarDays size={15} />
                    {x.start ? x.start + ' – ' : ''}
                    {x.due || 'No deadline'}
                  </p>
                </div>
                <div className="z-progress-label">
                  <span>
                    {units.toFixed(x.target ? 0 : 1)}
                    {target ? ' / ' + target : ''} {x.target ? 'approved tasks' : 'hours'}
                  </span>
                  <b>{percent === null ? 'No target' : percent + '%'}</b>
                </div>
                <progress aria-label={x.name + ' progress'} value={percent || 0} max="100" />
                {x.latest && <p>{x.latest}</p>}
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
// Proclamation 1006 (2025). Additional dates can be published through Calendar.
const holidays = [
  ['01-01', 'New Year’s Day'],
  ['02-17', 'Chinese New Year'],
  ['04-02', 'Maundy Thursday'],
  ['04-03', 'Good Friday'],
  ['04-04', 'Black Saturday'],
  ['04-09', 'Araw ng Kagitingan'],
  ['05-01', 'Labor Day'],
  ['06-12', 'Independence Day'],
  ['08-21', 'Ninoy Aquino Day'],
  ['08-31', 'National Heroes Day'],
  ['11-01', 'All Saints’ Day'],
  ['11-02', 'All Souls’ Day'],
  ['11-30', 'Bonifacio Day'],
  ['12-08', 'Immaculate Conception'],
  ['12-24', 'Christmas Eve'],
  ['12-25', 'Christmas Day'],
  ['12-30', 'Rizal Day'],
  ['12-31', 'Last day of the year'],
];
function Agenda({ d, compact = false }: { d: Row; compact?: boolean }) {
  const [start, setStart] = useState(day());
  const items: Row[] = [
    ...holidays.map(([date, title]) => ({ date: '2026-' + date, title, kind: 'PH holiday' })),
    ...d.posts.filter((x: Row) => x.event).map((x: Row) => ({ ...x, date: day(x.event) })),
    ...d.projects
      .filter((x: Row) => x.due)
      .map((x: Row) => ({ date: x.due, scope: x.id, title: x.name, kind: 'Project deadline' })),
    ...d.jobs
      .filter((x: Row) => x.due)
      .map((x: Row) => ({ date: x.due, scope: x.project_id, title: x.label, kind: 'Task due' })),
  ]
    .filter((x) => x.date >= start)
    .sort((a, b) => a.date.localeCompare(b.date));
  return (
    <article className="z-card">
      <div className="z-line">
        <CalendarDays size={18} />
        <h2>Calendar</h2>
        {!compact && (
          <input
            aria-label="Show events from"
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        )}
      </div>
      <p>Asia/Manila · UTC+8</p>
      {items.slice(0, compact ? 5 : 300).map((x, i) => (
        <div className="z-event" key={i}>
          <time>{x.event ? format(x.event) : x.date}</time>
          <span>
            {x.kind}
            <br />
            {x.scope ? <a href={path(x.scope)}>{x.title}</a> : <b>{x.title}</b>}
          </span>
        </div>
      ))}
      {!items.length && <p>No upcoming events.</p>}
    </article>
  );
}
export default function Zone({
  data,
  page,
  p,
  tab,
  go,
  open,
  reload,
  onUnread,
  onFinance,
  finance,
}: Nav & {
  onFinance: (v: { from: string; to: string }) => void;
  finance: { from: string; to: string };
  page: string;
  p: string;
  tab: string;
  open: (type: string, label?: string) => void;
  reload: () => Promise<void>;
  onUnread: (x: number) => void;
}) {
  const [result, setResult] = useState<Row | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [index, setIndex] = useState(0),
    [version, setVersion] = useState(0),
    [from, setFrom] = useState(page === 'Executive' ? finance.from : addDays(day(), -29)),
    [to, setTo] = useState(page === 'Executive' ? finance.to : day());
  const view = p ? tab : page;
  const url =
    '/api/zone?' + new URLSearchParams({ project: p, view, page: String(index), from, to });
  const refresh = useCallback(() => setVersion((n) => n + 1), []);
  useEffect(() => {
    let cancelled = false,
      loading = false;
    async function read() {
      if (loading) return;
      loading = true;
      try {
        const response = await fetch(url, { cache: 'no-store' });
        const d = await response.json();
        if (cancelled) return;
        if (!response.ok) {
          setResult(null);
          throw Error(d.error || 'Unable to load');
        }
        setResult(d);
        setError('');
        onUnread(d.notices.filter((n: Row) => n.created > d.seen).length);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        loading = false;
      }
    }
    void read();
    const timer = setInterval(() => {
      if (!document.hidden) void read();
    }, 30000);
    window.addEventListener('focus', read);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', read);
    };
  }, [url, version, onUnread]);
  async function save(action: string, payload: Row, scope = p) {
    setBusy(true);
    setNotice('');
    try {
      await api(scope, action, payload);
      refresh();
      if (['settings', 'team', 'import', 'review'].includes(action)) await reload();
      if (action !== 'read') setNotice(action === 'invite' ? 'Invitation sent.' : 'Changes saved.');
      return true;
    } catch (e) {
      setNotice((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  if (error)
    return (
      <div className="notice" role="alert">
        {error}
        <button onClick={refresh}>Retry</button>
        <button onClick={() => go('Overview')}>Overview</button>
      </div>
    );
  if (!result)
    return (
      <div className="z-skeleton" role="status">
        Loading workspace…
      </div>
    );
  const d = result,
    c = d.config,
    props = { d, p, save, refresh },
    projects: Row[] = d.projects,
    x = projects.find((r) => r.id === p);
  const current = x ? { ...data.projects.find((a: Row) => a.id === p), ...x } : undefined;
  const who = data.user.name.split(' ')[0];
  const notices: Row[] = d.notices;
  const alerts = notices.filter((n) => n.created > d.seen);
  const order: string[] = c.order || (p ? modules : widgets);
  const visible = order.filter((k) => !c.hidden?.includes(k));
  const tabs = [
    'overview',
    ...visible.filter((k) => k !== 'reports' || d.lead),
    ...(d.manage ? ['settings'] : []),
  ];
  const production = d.jobs.filter((j: Row) => j.owner === data.user.id);
  const quick = (
    <div className="z-line">
      <button className="z-primary" onClick={() => open('task')}>
        <Plus size={15} />
        Log task
      </button>
      <button onClick={() => go('Timesheets')}>Track time</button>
      <button onClick={() => go('Task log')}>Submissions</button>
    </div>
  );
  const reports = (
    <Reports
      {...{ d, p, data, from, to }}
      range={(a, b) => {
        if (a && b && a <= b) {
          setFrom(a);
          setTo(b);
          if (!p) onFinance({ from: a, to: b });
        }
      }}
    />
  );
  return (
    <div className="zone">
      <div className="z-line z-crumb">
        <a href={jump('Overview')}>Workzone</a> /{' '}
        {p ? (
          <>
            <a href={jump('Projects')}>Projects</a> / {current?.name} / {tab}
          </>
        ) : page === 'Home' ? (
          'Company'
        ) : page === 'Bulk' ? (
          'Bulk accounts'
        ) : (
          page
        )}
        <select
          aria-label="Switch project"
          value={p}
          onChange={(e) => go('Projects', e.target.value)}
        >
          <option value="">Switch project</option>
          {projects.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name}
            </option>
          ))}
        </select>
      </div>
      {notice && (
        <div className="z-notice" role="status">
          {notice}
          <button onClick={() => setNotice('')}>Dismiss</button>
        </div>
      )}
      <fieldset disabled={busy}>
        {page === 'Home' && (
          <>
            <div className="z-hero">
              <p>ACES INTELLIGENCE · {day()} · MANILA</p>
              <h1>Welcome back, {who}.</h1>
              <p>{c.welcome || 'Review your assignments, team updates and upcoming deadlines.'}</p>
              {quick}
            </div>
            {d.posts.some((item: Row) => item.required && !item.ack) && (
              <article className="z-card">
                <h2>Required reading</h2>
                {d.posts
                  .filter((item: Row) => item.required && !item.ack)
                  .map((item: Row) => (
                    <details key={item.id}>
                      <summary>
                        {item.title} · {item.kind}
                      </summary>
                      <Rich text={item.body} />
                      <div className="z-line">
                        {item.link && (
                          <a href={item.link} target="_blank" rel="noreferrer">
                            Open reference
                          </a>
                        )}
                        {item.filename && (
                          <a
                            href={
                              '/api/zone?' +
                              new URLSearchParams({
                                action: 'file',
                                id: item.id,
                                project: item.scope,
                              })
                            }
                          >
                            {item.filename}
                          </a>
                        )}
                        <button
                          onClick={() => save('read', { id: item.id, ack: true }, item.scope)}
                        >
                          Acknowledge version {item.revision}
                        </button>
                      </div>
                    </details>
                  ))}
              </article>
            )}
            {d.manage && (
              <details className="company-config">
                <summary>
                  <SlidersHorizontal size={15} /> Customize company page
                </summary>
                <Settings key={d.version} {...props} />
              </details>
            )}
            {visible.map((k) => (
              <div key={k} className="z-block">
                {k === 'My workspace' && (
                  <>
                    <Stats
                      values={{
                        'My assignments': production.length,
                        'Pending approval': d.personal?.pending ?? 0,
                        'Needs revision': d.personal?.revised ?? 0,
                        'Approved tasks': d.personal?.approved ?? 0,
                        'Unread updates': alerts.length,
                      }}
                    />
                    <div className="z-grid">
                      <article className="z-card">
                        <h2>My assignments</h2>
                        <Table
                          rows={production.map((j: Row) => ({
                            ...j,
                            label: <a href={path(j.project_id, 'tasks')}>{j.label}</a>,
                          }))}
                          columns={['label', 'current', 'due']}
                        />
                      </article>
                      <article className="z-card">
                        <h2>Recent activity</h2>
                        <Table
                          rows={d.recent.slice(0, 5)}
                          columns={['video_id', 'date', 'status']}
                        />
                        <a href={jump('Overview')}>My performance ↗</a>
                      </article>
                    </div>
                  </>
                )}
                {k === 'Announcements' && <Posts {...props} kind="Announcement" />}
                {k === 'Projects' && <Projects projects={projects} compact />}
                {k === 'Resources' && <Posts {...props} compact kind="Resources" />}
                {k === 'Calendar' && <Agenda d={d} compact />}
                {k === 'Company' && (
                  <article className="z-card">
                    <h2>Company overview</h2>
                    {['mission', 'values', 'structure'].map(
                      (key) =>
                        c[key] && (
                          <section key={key}>
                            <h3>{key}</h3>
                            <Rich text={c[key]} />
                          </section>
                        ),
                    )}
                    <div className="z-line">
                      <a href={jump('Directory')}>Department directory ↗</a>
                      <a href={jump('Resources')}>Handbook & policies ↗</a>
                    </div>
                  </article>
                )}
              </div>
            ))}
          </>
        )}
        {page === 'Projects' && !p && (
          <>
            <div className="z-line">
              <h1>Project directory</h1>
              <button onClick={() => go('Project management')}>
                {d.admin ? 'Manage projects' : 'Work accounts'}
              </button>
              {d.admin && (
                <button className="z-primary" onClick={() => open('project')}>
                  <Plus size={16} />
                  Create project
                </button>
              )}
            </div>
            <Projects projects={projects} />
          </>
        )}
        {current && (
          <>
            <div
              className="z-hero"
              style={
                current.cover
                  ? {
                      backgroundImage:
                        'linear-gradient(90deg,#071b48ee,#071b4844),url(' +
                        JSON.stringify(current.cover) +
                        ')',
                    }
                  : {}
              }
            >
              <p>
                {phase(current)} · {current.category || 'Project'}
              </p>
              <h1>
                {current.icon} {current.name}
              </h1>
              <p>{current.description}</p>
              {quick}
            </div>
            <nav className="z-tabs">
              {tabs.map((k) => (
                <a key={k} aria-current={view === k ? 'page' : undefined} href={path(p, k)}>
                  {k}
                </a>
              ))}
            </nav>
            {!tabs.includes(view) && <p>This section is unavailable.</p>}
            {view === 'overview' && (
              <>
                <Stats
                  values={{
                    'Team members': current.size,
                    Approved: current.approved,
                    'Pending QA': current.pending,
                    'Daily target': c.daily || '—',
                    'Weekly target': c.weekly || '—',
                    Progress:
                      progress(current).percent === null ? '—' : progress(current).percent + '%',
                  }}
                />
                <article className="z-card">
                  <h2>{current.managers || 'Project overview'}</h2>
                  <p>
                    {current.start || 'Open start'} → {current.due || 'No deadline'}
                  </p>
                  {[
                    'objectives',
                    'requirements',
                    'milestones',
                    'client',
                    'workflow',
                    'fields',
                    'metrics',
                  ].map(
                    (k) =>
                      c[k] && (
                        <section key={k}>
                          <h3>{k}</h3>
                          <Rich text={c[k]} />
                        </section>
                      ),
                  )}
                  <div className="z-line">
                    {!!current.work_enabled && (
                      <a href={current.work_url} rel="noreferrer" target="_blank">
                        Start working ↗
                      </a>
                    )}
                    {!!current.assistant_enabled && (
                      <a href={current.assistant_url} rel="noreferrer" target="_blank">
                        AI assistant ↗
                      </a>
                    )}
                  </div>
                </article>
                {visible.includes('announcements') && (
                  <Posts {...props} kind="Announcement" compact />
                )}
              </>
            )}
            {tabs.includes(view) && (
              <>
                {view === 'settings' && <Settings key={d.version} {...props} project={current} />}
                {view === 'team' && <Directory {...props} />}
                {view === 'announcements' && <Posts {...props} kind="Announcement" />}
                {view === 'resources' && (
                  <>
                    {c.guidelines && (
                      <article className="z-card">
                        <h2>Guidelines</h2>
                        <Rich text={c.guidelines} />
                      </article>
                    )}
                    <Posts {...props} kind="Resources" />
                  </>
                )}
                {['tasks', 'quality'].includes(view) && (
                  <>
                    <Production
                      {...props}
                      open={open}
                      quality={view === 'quality'}
                      user={data.user.id}
                    />
                    <div className="z-line">
                      <button disabled={!index} onClick={() => setIndex(index - 1)}>
                        Previous
                      </button>
                      Page {index + 1}
                      <button
                        disabled={d.jobs.length <= 100 && d.queue?.length <= 100}
                        onClick={() => setIndex(index + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </>
                )}
                {view === 'reports' && reports}
              </>
            )}
          </>
        )}
        {page === 'Directory' && <Directory {...props} />}
        {page === 'Bulk' && d.admin && (
          <Importer
            p=""
            runs={d.runs}
            refresh={() => {
              refresh();
              void reload();
            }}
          />
        )}
        {page === 'Resources' && <Posts {...props} kind="Resources" />}
        {page === 'Calendar' && (
          <>
            <Agenda d={d} />
            <Posts {...props} kind="Calendar" />
          </>
        )}
        {page === 'Executive' && d.admin && reports}
        {page === 'Notifications' && (
          <article className="z-card">
            <div className="z-line">
              <h2>Notifications · {alerts.length} unread</h2>
              <button onClick={() => save('preferences', { read: true, muted: d.muted })}>
                Mark all read
              </button>
            </div>
            <details>
              <summary>Preferences</summary>
              {topics.map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={!d.muted.includes(k)}
                    onChange={() => save('preferences', { read: false, muted: toggle(d.muted, k) })}
                  />
                  {k}
                </label>
              ))}
            </details>
            {notices.map((n, i) => (
              <a
                key={i}
                className="z-event"
                href={
                  n.scope && n.destination !== 'Timesheets' && n.destination !== 'Calendar'
                    ? path(n.scope, n.destination)
                    : jump(
                        n.destination === 'announcements'
                          ? 'Home'
                          : n.destination === 'resources'
                            ? 'Resources'
                            : n.destination,
                      )
                }
              >
                <time>{format(n.created)}</time>
                <span>
                  {n.created > d.seen ? '● ' : ''}
                  {n.kind} · {n.title}
                </span>
              </a>
            ))}
            {!notices.length && <p>You’re up to date.</p>}
          </article>
        )}
      </fieldset>
    </div>
  );
}
