'use client';
import {QAResults} from './qa';
import ProjectInvites from '@/components/project-invites';
import ProjectAccounts from '@/components/project-accounts';
import {platformUrl} from '@/lib/platform-url';
import { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import {
  Bell,
  ArrowUpRight,
  Search,
  Layers,
  Plus,
  CalendarDays,
  Users,
  List,
  LayoutGrid,
  Megaphone,
  ArrowRight,
  SlidersHorizontal,
  Clock,
  FileText,
  BookOpen,
  Headphones,
  Video,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  ClipboardList,
  Home as HomeIcon,
  Menu,
  FolderKanban,
  ExternalLink,
  Sparkles,
  Check,
  Building2,
  Star,
  Wallet,
  Briefcase,
  ChevronDown,
  CheckCheck,
  MailOpen,
} from 'lucide-react';
import {
  getFavoriteProjects,
  toggleFavoriteProject,
  getProjectViewMode,
  setProjectViewMode,
  getNotificationReadState,
  isNoticeUnread,
  markAllNotificationsReadLocal,
  markNotificationRead,
  markNotificationUnread,
  NAV_PREFS_EVENT,
  type NotificationReadState,
} from '@/lib/nav-preferences';
import { formatManilaDateTime } from '@/lib/status-labels';
import NotificationsCenter from '../notifications-center';
import WorkspaceSkeleton from '../workspace-skeleton';
import {
  computeProjectProgress,
  formatDeadlinePht,
  getProjectCategoryKind,
  normalizeProjectStatus,
} from '@/lib/project-display';
import { day, addDays, PAY_BASES } from '@/lib/core.mjs';
import { widgets, modules } from '@/lib/wz-common';
import {
  api,
  path,
  jump,
  Stats,
  Table,
  phase,
  format,
  shortDate,
  greeting,
  manilaLongDate,
  projectGradient,
  AvatarStack,
  StatusPill,
  DateTile,
  FilterChips,
  EmptyState,
  MiniMonth,
  type Row,
  type KpiItem,
} from './shared';
import { EmployeeDirectOffers, EmployeeLink } from './workforce';
import { FoundationPanel } from './foundation';
import { Directory, Posts, Rich, Settings } from './content';
import { Production, Reports } from './production';
import Importer from './importer';
import { GuidelinePdfViewer } from './guideline-pdf';
import ProjectTaskManager from '../project-task-manager';
import TaskClaims, { type ClaimRow } from '../task-claims';

const zoneCache = new Map<string, Row>();
export function clearZoneCache() {
  zoneCache.clear();
}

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
    tab: tab === 'guidelines' ? 'resources' : tab || 'overview',
  };
}

type Nav = { data: Row; go: (page: string, p?: string, tab?: string) => void };

export function MobileBottomNav({
  page,
  go,
  onMenu,
  onLogTask,
  inPreview = false,
  pending,
  unread = 0,
}: {
  page: string;
  go: (page: string, p?: string, tab?: string) => void;
  onMenu: () => void;
  onLogTask?: () => void;
  inPreview?: boolean;
  pending: number;
  unread?: number;
}) {
  const moreBadge = Math.max(0, pending) + Math.max(0, unread);
  return (
    <nav className="z-bottom-nav" aria-label="Mobile quick navigation">
      <button
        type="button"
        className={page === 'Overview' ? 'is-active' : undefined}
        aria-current={page === 'Overview' ? 'page' : undefined}
        onClick={() => go('Overview')}
      >
        <span className="z-bottom-nav-icon">
          <HomeIcon size={19} />
        </span>
        <span>Home</span>
      </button>
      <button
        type="button"
        className={page === 'Projects' ? 'is-active' : undefined}
        aria-current={page === 'Projects' ? 'page' : undefined}
        onClick={() => go('Projects')}
      >
        <span className="z-bottom-nav-icon">
          <FolderKanban size={19} />
        </span>
        <span>Projects</span>
      </button>
      <button
        type="button"
        className="is-primary"
        disabled={inPreview}
        aria-label="Log a task"
        onClick={() => (onLogTask ? onLogTask() : go('Task log'))}
      >
        <span className="z-bottom-nav-icon">
          <Plus size={19} />
        </span>
        <span>Log Task</span>
      </button>
      <button
        type="button"
        className={page === 'Payroll' ? 'is-active' : undefined}
        aria-current={page === 'Payroll' ? 'page' : undefined}
        onClick={() => go('Payroll')}
      >
        <span className="z-bottom-nav-icon">
          <Wallet size={19} />
        </span>
        <span>Earnings</span>
      </button>
      <button type="button" onClick={onMenu} aria-label="Open full navigation menu">
        <span className="z-bottom-nav-icon">
          <Menu size={19} />
          {moreBadge > 0 && <b>{moreBadge > 99 ? '99+' : moreBadge}</b>}
        </span>
        <span>More</span>
      </button>
    </nav>
  );
}

export function CompanyNotice({
  go,
  onUnread,
  onProjects,
  onPosts,
  userId,
}: Pick<Nav, 'go'> & {
  onUnread: (n: number) => void;
  onProjects: (projects: Row[]) => void;
  onPosts?: (posts: Row[]) => void;
  userId?: string;
}) {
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
        onProjects(result.projects ?? []);
        onPosts?.(result.posts ?? []);
        const readState = userId ? getNotificationReadState(userId) : { readIds: [], unreadIds: [] };
        const notices: Row[] = result.notices ?? [];
        const seen = Number(result.seen ?? 0);
        onUnread(notices.filter((n) => isNoticeUnread(n, seen, readState)).length);
        const required = (result.posts ?? []).filter((n: Row) => n.required && !n.ack);
        const post =
          required[0] ||
          (result.posts ?? []).find((n: Row) => n.kind === 'Announcement' && n.pinned && !n.seen);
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
  }, [onUnread, onProjects, onPosts, userId]);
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

function previewNoticeHref(n: Row): string {
  if (n.scope && n.destination !== 'Timesheets' && n.destination !== 'Calendar') {
    return path(String(n.scope), String(n.destination || 'overview'));
  }
  const dest = String(n.destination || '');
  return jump(
    dest === 'announcements'
      ? 'Home'
      : dest === 'resources'
        ? 'Resources'
        : dest || 'Notifications',
  );
}

export function Finder({
  data,
  go,
  pages,
  unread,
  onUnread,
  labelMap,
}: Nav & {
  pages: string[];
  unread: number;
  onUnread?: (n: number) => void;
  labelMap?: (page: string) => string;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    notifWrapRef = useRef<HTMLDivElement>(null),
    [q, setQ] = useState(''),
    [hits, setHits] = useState<{ term: string; items: Row[] }>({ term: '', items: [] }),
    [notifOpen, setNotifOpen] = useState(false),
    [notifFeed, setNotifFeed] = useState<{
      notices: Row[];
      seen: number;
      muted: string[];
      returnedCount: number;
      requiredCount: number;
      loaded: boolean;
    } | null>(null),
    [notifBusy, setNotifBusy] = useState(false),
    [readState, setReadState] = useState<NotificationReadState>({ readIds: [], unreadIds: [] });

  const userId = String(data.user?.id ?? '');

  useEffect(() => {
    const sync = () => setReadState(getNotificationReadState(userId));
    const raf = requestAnimationFrame(sync);
    window.addEventListener(NAV_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener(NAV_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [userId]);

  const loadPreview = useCallback(async (signal?: AbortSignal) => {
    if (!userId) return;
    try {
      const res = await fetch('/api/zone?view=Notifications', { signal, cache: 'no-store' });
      if (!res.ok) return;
      const body = await res.json();
      if (signal?.aborted) return;
      const notices: Row[] = body.notices ?? [];
      const seen = Number(body.seen ?? 0);
      const muted: string[] = body.muted ?? [];
      const returnedCount = Array.isArray(body.returned_tasks) ? body.returned_tasks.length : 0;
      const requiredCount = Array.isArray(body.posts)
        ? body.posts.filter((post: Row) => post.required && !post.ack).length
        : 0;
      setNotifFeed({ notices, seen, muted, returnedCount, requiredCount, loaded: true });
    } catch {
      /* Preview stays non-blocking when offline. */
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    async function fetchInitial() {
      try {
        const res = await fetch('/api/zone?view=Notifications', {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) return;
        const body = await res.json();
        if (controller.signal.aborted) return;
        const notices: Row[] = body.notices ?? [];
        const seen = Number(body.seen ?? 0);
        const muted: string[] = body.muted ?? [];
        const returnedCount = Array.isArray(body.returned_tasks) ? body.returned_tasks.length : 0;
        const requiredCount = Array.isArray(body.posts)
          ? body.posts.filter((post: Row) => post.required && !post.ack).length
          : 0;
        setNotifFeed({ notices, seen, muted, returnedCount, requiredCount, loaded: true });
      } catch {
        /* Preview stays non-blocking when offline. */
      }
    }
    void fetchInitial();
    return () => controller.abort();
  }, [userId]);

  useEffect(() => {
    if (!notifOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (notifWrapRef.current && !notifWrapRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [notifOpen]);

  const previewItems = useMemo(() => {
    if (!notifFeed) return [];
    return notifFeed.notices.map((n): Row & { nid: string; isUnread: boolean } => {
      const nid = String(n.nid ?? `${String(n.kind)}:${String(n.title)}:${String(n.created)}`);
      const isUnread = isNoticeUnread({ nid, created: n.created }, notifFeed.seen, readState);
      return { ...n, nid, isUnread };
    });
  }, [notifFeed, readState]);

  const effectiveUnread = useMemo(() => {
    if (!notifFeed) return unread;
    return previewItems.filter((n) => n.isUnread).length;
  }, [notifFeed, previewItems, unread]);

  useEffect(() => {
    if (notifFeed) onUnread?.(effectiveUnread);
  }, [notifFeed, effectiveUnread, onUnread]);

  async function markAllPreviewRead() {
    if (!notifFeed || notifBusy) return;
    const nids = previewItems.map((n) => n.nid);
    setReadState(markAllNotificationsReadLocal(userId, nids));
    setNotifBusy(true);
    try {
      await api('', 'preferences', { read: true, muted: notifFeed.muted });
      await loadPreview();
    } catch {
      /* Local read state remains applied. */
    } finally {
      setNotifBusy(false);
    }
  }

  function togglePreviewRead(nid: string, currentlyUnread: boolean) {
    setReadState(
      currentlyUnread
        ? markNotificationRead(userId, nid)
        : markNotificationUnread(userId, nid),
    );
  }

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
    ...pages.map((page) => ({
      name: labelMap ? labelMap(page) : page === 'Home' ? 'Company' : page,
      page,
      id: '',
    })),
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
  const actionCount = (notifFeed?.returnedCount ?? 0) + (notifFeed?.requiredCount ?? 0);
  const topSix = previewItems.slice(0, 6);

  return (
    <div className="z-finder">
      <button type="button" aria-label="Search workspace" onClick={() => dialog.current?.showModal()}>
        <Search size={16} />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="notif-bell-wrap" ref={notifWrapRef}>
        <button
          type="button"
          aria-label={'Notifications ' + effectiveUnread}
          aria-haspopup="dialog"
          aria-expanded={notifOpen}
          onClick={() => {
            if (!notifOpen) void loadPreview();
            setNotifOpen((open) => !open);
          }}
        >
          <Bell size={17} />
          {effectiveUnread > 0 && <b>{effectiveUnread}</b>}
        </button>
        {notifOpen && (
          <div className="notif-popover" role="dialog" aria-label="Notifications preview">
            <div className="notif-popover-head">
              <div className="notif-popover-title">
                <strong>Notifications</strong>
                <span className="z-count-pill tabular">{effectiveUnread} unread</span>
              </div>
              <button
                type="button"
                className="notif-popover-markall"
                disabled={!effectiveUnread || notifBusy}
                onClick={() => void markAllPreviewRead()}
              >
                <CheckCheck size={14} /> Mark all read
              </button>
            </div>
            {actionCount > 0 && (
              <button
                type="button"
                className="notif-popover-banner"
                onClick={() => {
                  setNotifOpen(false);
                  go('Notifications');
                }}
              >
                <AlertCircle size={15} />
                <span>
                  {actionCount} action {actionCount === 1 ? 'item' : 'items'} require attention
                </span>
                <ArrowRight size={14} />
              </button>
            )}
            {topSix.length ? (
              <ul className="notif-popover-list">
                {topSix.map((n) => {
                  const urgency = String(n.urgency || 'informational');
                  const tag =
                    urgency === 'urgent' ? 'Urgent' : urgency === 'actionable' ? 'Action' : 'Info';
                  return (
                    <li
                      key={n.nid}
                      className={`notif-popover-item is-${urgency}${n.isUnread ? ' is-unread' : ''}`}
                    >
                      <a
                        className="notif-popover-link"
                        href={previewNoticeHref(n)}
                        onClick={() => {
                          if (n.isUnread) togglePreviewRead(n.nid, true);
                          setNotifOpen(false);
                        }}
                      >
                        <div className="notif-item-top">
                          <span className={`notif-urgency-pill is-${urgency}`}>{tag}</span>
                          {n.project_name && <span className="notif-popover-proj">{String(n.project_name)}</span>}
                        </div>
                        <strong className="notif-popover-item-title">{String(n.title)}</strong>
                        <time className="notif-time">{formatManilaDateTime(Number(n.created))}</time>
                      </a>
                      <button
                        type="button"
                        className="notif-popover-toggle"
                        aria-label={n.isUnread ? `Mark "${String(n.title)}" as read` : `Mark "${String(n.title)}" as unread`}
                        title={n.isUnread ? 'Mark read' : 'Mark unread'}
                        onClick={() => togglePreviewRead(n.nid, n.isUnread)}
                      >
                        {n.isUnread ? <Check size={14} /> : <MailOpen size={14} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="notif-popover-empty">
                <Bell size={18} />
                <span>{notifFeed?.loaded ? 'You’re all caught up.' : 'Loading notifications…'}</span>
              </div>
            )}
            <div className="notif-popover-foot">
              <button
                type="button"
                className="notif-popover-viewall"
                onClick={() => {
                  setNotifOpen(false);
                  go('Notifications');
                }}
              >
                Open Notifications Center
                <ArrowRight size={14} />
              </button>
              <button
                type="button"
                className="notif-popover-prefs"
                onClick={() => {
                  setNotifOpen(false);
                  go('Notifications');
                }}
              >
                Preferences
              </button>
            </div>
          </div>
        )}
      </div>
      <dialog
        ref={dialog}
        className="zone"
        aria-label="Search workspace"
        onMouseDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
            dialog.current?.close();
          }
        }}
      >
        <input
          autoFocus
          aria-label="Search pages, projects, people, posts and task IDs"
          placeholder="Search pages, projects, people, posts and task IDs"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && list.length) select(list[0]);
          }}
        />
        {list.map((x, i) => (
          <button type="button" key={x.name + i} onClick={() => select(x)}>
            {x.name}
            <ArrowUpRight size={14} />
          </button>
        ))}
        {!list.length && <p>No matches.</p>}
        <button type="button" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </dialog>
    </div>
  );
}

function projectGlyph(x: Row) {
  if (x.icon) return <span>{x.icon}</span>;
  const kind = getProjectCategoryKind(x.category, x.name);
  if (kind === 'audio') return <Headphones size={20} aria-hidden="true" />;
  if (kind === 'video') return <Video size={20} aria-hidden="true" />;
  if (kind === 'image') return <ImageIcon size={20} aria-hidden="true" />;
  if (kind === 'text') return <FileText size={20} aria-hidden="true" />;
  if (kind === 'specialist') return <Briefcase size={20} aria-hidden="true" />;
  return <Layers size={20} aria-hidden="true" />;
}

const fmtRate = (cents: number, basis: string) =>
  `${new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }).format(cents / 100)} / ${basis === 'TASK' ? 'task' : 'hr'}`;

function projectMembers(data: Row, projectId: string): Array<{ id: string; name: string; photo?: string | null }> {
  const assignments: Row[] = data?.assignments || [];
  const users: Row[] = data?.users || [];
  const userIds = assignments.filter((a) => a.project_id === projectId).map((a) => a.user_id);
  return users
    .filter((u) => userIds.includes(u.id))
    .map((u) => ({ id: u.id, name: u.name, photo: u.photo }));
}

function Projects({
  projects,
  data,
  renderProjectActions,
  compact = false,
}: {
  projects: Row[];
  data: Row;
  renderProjectActions: (projectId: string) => React.ReactNode;
  compact?: boolean;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [list, setList] = useState(false),
    [status, setStatus] = useState(''),
    [category, setCategory] = useState(''),
    [favoritesOnly, setFavoritesOnly] = useState(false),
    [favoriteIds, setFavoriteIds] = useState<string[]>([]),
    [sort, setSort] = useState('name'),
    [q, setQ] = useState('');

  useEffect(() => {
    const sync = () => {
      setFavoriteIds(getFavoriteProjects());
      setList(getProjectViewMode() === 'list');
    };
    sync();
    window.addEventListener(NAV_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(NAV_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const setViewMode = (nextList: boolean) => {
    setList(nextList);
    setProjectViewMode(nextList ? 'list' : 'grid');
  };

  const wsById = useMemo(
    () => new Map<string, Row>((data.projects ?? []).map((p: Row) => [String(p.id), p])),
    [data.projects],
  );

  const today = day();
  const isOverdue = (x: Row) =>
    !!x.due && x.due < today && computeProjectProgress(x).percent !== 100 && phase(x) !== 'Archived';

  const statusCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const x of projects) {
      const s = normalizeProjectStatus(x.status, x.phase);
      map.set(s, (map.get(s) || 0) + 1);
    }
    return [
      { value: '', label: 'All', count: projects.length },
      ...Array.from(map.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([label, count]) => ({ value: label, label, count })),
    ];
  }, [projects]);

  const categories = useMemo(
    () => Array.from(new Set(projects.map((x) => x.category).filter(Boolean))).sort(),
    [projects],
  );

  const matches = useMemo(() => {
    const term = q.trim().toLowerCase();
    const filtered = projects.filter((x) => {
      const normalized = normalizeProjectStatus(x.status, x.phase);
      return (
        (!favoritesOnly || favoriteIds.includes(String(x.id))) &&
        (!status || status === normalized) &&
        (!category || category === x.category) &&
        (!term ||
          [x.name, x.category, normalized, x.managers, x.my_role].join(' ').toLowerCase().includes(term))
      );
    });
    return [...filtered].sort((a, b) => {
      if (sort === 'due') return (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99');
      if (sort === 'progress') {
        return (computeProjectProgress(b).percent ?? -1) - (computeProjectProgress(a).percent ?? -1);
      }
      if (sort === 'pending') {
        return (Number(b.pending || 0) + Number(b.returned || 0)) - (Number(a.pending || 0) + Number(a.returned || 0));
      }
      return String(a.name).localeCompare(String(b.name));
    });
  }, [projects, favoritesOnly, favoriteIds, status, category, sort, q]);

  const shown = compact ? matches.slice(0, 3) : matches;
  const labels = new Map<string, string[]>();
  if (data.user.role === 'EMPLOYEE') {
    const mine = new Set((data.account_assignments ?? [])
      .filter((m: Row) => m.user_id === data.user.id).map((m: Row) => m.account_id));
    for (const a of data.accounts ?? []) {
      if (!a.active || a.deleted_at || !mine.has(a.id)) continue;
      const names = labels.get(a.project_id) ?? [];
      names.push(a.name);
      labels.set(a.project_id, names);
    }
  }

  return (
    <section className="z-projects-sec">
      {compact && (
        <div className="z-sec-head">
          <div className="z-head-inline">
            <h2>Projects</h2>
            <span className="z-count-pill">{matches.length}</span>
          </div>
          <a className="z-text-link" href={jump('Projects')}>
            View all <ArrowUpRight size={14} />
          </a>
        </div>
      )}

      {!compact && (
        <div className="z-toolbar">
          <div className="z-toolbar-chips">
            <FilterChips
              label="Filter projects by status"
              options={statusCounts}
              value={status}
              onChange={setStatus}
            />
            <button
              type="button"
              className={`z-fav-filter-chip${favoritesOnly ? ' is-active' : ''}`}
              aria-pressed={favoritesOnly}
              onClick={() => setFavoritesOnly((prev) => !prev)}
            >
              <Star size={13} fill={favoritesOnly ? 'currentColor' : 'none'} aria-hidden="true" />
              <span>Favorites</span>
              <b>{projects.filter((x) => favoriteIds.includes(String(x.id))).length}</b>
            </button>
          </div>
          <div className="z-toolbar-controls">
            <label className="z-search-field">
              <Search size={15} aria-hidden="true" />
              <input
                placeholder="Search projects"
                aria-label="Search projects"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </label>
            <button className="project-filter-toggle" type="button" aria-expanded={filtersOpen}
              aria-controls="project-options" onClick={() => setFiltersOpen(!filtersOpen)}>
              <SlidersHorizontal size={16} /> Filters{category || sort !== 'name' || list || favoritesOnly ? ' •' : ''}
            </button>
            <div id="project-options" className={'project-options' + (filtersOpen ? ' is-open' : '')}>
            <select className="mobile-project-switch" aria-label="Switch project" value=""
              onChange={(e) => { if (e.target.value) location.assign(path(e.target.value)); }}>
              <option value="">Switch project</option>
              {projects.map((proj) => <option key={proj.id} value={proj.id}>{proj.name}</option>)}
            </select>
            {categories.length > 0 && (
              <select
                aria-label="Filter by category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">All categories</option>
                {categories.map((cat) => (
                  <option key={cat}>{cat}</option>
                ))}
              </select>
            )}
            <select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="name">Sort: Name</option>
              <option value="due">Sort: Due date</option>
              <option value="progress">Sort: Progress</option>
              <option value="pending">Sort: Pending &amp; returned</option>
            </select>
            <div className="z-views" role="group" aria-label="Project layout">
              <button
                type="button"
                aria-label="Grid view"
                title="Grid view"
                aria-pressed={!list}
                onClick={() => setViewMode(false)}
              >
                <LayoutGrid size={16} />
              </button>
              <button
                type="button"
                aria-label="List view"
                title="List view"
                aria-pressed={list}
                onClick={() => setViewMode(true)}
              >
                <List size={16} />
              </button>
            </div>
            </div>
          </div>
        </div>
      )}

      {!matches.length ? (
        <div className="z-card">
          <EmptyState
            icon={<Layers size={22} />}
            title={projects.length ? 'No matching projects' : 'No projects yet'}
            hint={
              projects.length
                ? 'Try clearing your search or status filter.'
                : 'Projects assigned to you will appear here once created.'
            }
            action={
              projects.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStatus('');
                    setCategory('');
                    setFavoritesOnly(false);
                    setQ('');
                  }}
                >
                  Clear filters
                </button>
              )
            }
          />
        </div>
      ) : list && !compact ? (
        <div className="z-card">
          <Table
            rowKey={(x) => x.id}
            exportName="projects"
            columns={[
              'name',
              'role',
              'rate',
              'status',
              'due',
              'progress',
              'pending',
              'returned',
              'latest',
            ]}
            rows={matches.map((x) => {
              const wsProj = wsById.get(String(x.id));
              const prog = computeProjectProgress(x);
              const basis = String(wsProj?.pay_basis || x.pay_basis || 'WORKING_HOUR');
              const statusLabel = isOverdue(x) ? 'Overdue' : normalizeProjectStatus(x.status, x.phase);
              return {
                ...x,
                _name: x.name,
                role: x.my_role || (data.user.role === 'ADMIN' ? 'Admin' : 'Contributor'),
                rate:
                  wsProj?.rate_cents != null
                    ? fmtRate(Number(wsProj.rate_cents), basis)
                    : PAY_BASES[basis as keyof typeof PAY_BASES] || basis,
                _status: statusLabel,
                _progress: prog.percent ?? -1,
                _due: x.due || '',
                status: statusLabel,
              };
            })}
            render={{
              name: (x) => {
                const isFav = favoriteIds.includes(String(x.id));
                return (
                  <div className="z-list-name-cell">
                    <div className="z-list-name-row">
                      <a className="z-proj-link" href={path(x.id)}>
                        {x.name}
                      </a>
                      <button
                        type="button"
                        className={`z-card-fav-btn${isFav ? ' is-active' : ''}`}
                        aria-pressed={isFav}
                        aria-label={isFav ? `Remove ${x.name} from favorites` : `Add ${x.name} to favorites`}
                        onClick={() => setFavoriteIds(toggleFavoriteProject(String(x.id)))}
                      >
                        <Star size={14} fill={isFav ? 'currentColor' : 'none'} aria-hidden="true" />
                      </button>
                    </div>
                    {renderProjectActions(x.id)}
                  </div>
                );
              },
              role: (x) => <span className="z-role-tag">{x.role}</span>,
              due: (x) => {
                const info = formatDeadlinePht(x.due);
                return info.exact ? (
                  <span className={`z-due-chip${info.urgency === 'overdue' ? ' is-overdue' : info.urgency === 'soon' ? ' is-soon' : ''}`}>
                    {info.exact}
                  </span>
                ) : (
                  <span className="z-muted">No deadline</span>
                );
              },
              progress: (x) => {
                const prog = computeProjectProgress(x);
                if (prog.percent === null) return <span className="z-muted">{prog.label}</span>;
                return (
                  <div className="z-rate-bar">
                    <div className="z-rate-track">
                      <span style={{ width: `${prog.percent}%` }} />
                    </div>
                    <span className="z-tabular">{prog.shortPct}</span>
                  </div>
                );
              },
              pending: (x) => (
                <span className={x.pending > 0 ? 'z-amber-text z-tabular' : 'z-muted z-tabular'}>
                  {x.pending || 0}
                </span>
              ),
              returned: (x) => (
                <span className={x.returned > 0 ? 'z-error-text z-tabular' : 'z-muted z-tabular'}>
                  {x.returned || 0}
                </span>
              ),
            }}
          />
        </div>
      ) : (
        <div className="z-cards">
          {shown.map((x) => {
            const wsProj = wsById.get(String(x.id));
            const prog = computeProjectProgress(x);
            const overdue = isOverdue(x);
            const deadlineInfo = formatDeadlinePht(x.due);
            const actions = renderProjectActions(x.id);
            const accounts = x.status === 'active' ? labels.get(x.id) ?? [] : [];
            const tint = /^#[a-f0-9]{6}$/i.test(x.color) ? x.color : undefined;
            const isFav = favoriteIds.includes(String(x.id));
            const basis = String(wsProj?.pay_basis || x.pay_basis || 'WORKING_HOUR');
            const roleLabel = x.my_role || (data.user.role === 'ADMIN' ? 'Admin' : 'Contributor');
            return (
              <article className="z-card z-project" key={x.id}>
                <div className="z-project-fav-wrap">
                  <button
                    type="button"
                    className={`z-card-fav-btn${isFav ? ' is-active' : ''}`}
                    aria-pressed={isFav}
                    aria-label={isFav ? `Remove ${x.name} from favorites` : `Add ${x.name} to favorites`}
                    onClick={() => setFavoriteIds(toggleFavoriteProject(String(x.id)))}
                  >
                    <Star size={14} fill={isFav ? 'currentColor' : 'none'} aria-hidden="true" />
                  </button>
                </div>
                <a href={path(x.id)} className="z-project-main">
                  <div className="card-head">
                    <div className="icon-box" aria-hidden="true" style={x.cover
                      ? { backgroundImage: `linear-gradient(#14234588,#14234588),url(${JSON.stringify(x.cover)})`, color: 'white' }
                      : tint ? {backgroundColor: tint + '1a',color: `color-mix(in srgb, ${tint} 50%, var(--text))`} : undefined}>
                      {projectGlyph(x)}
                    </div>
                    <div className="heading-copy">
                      <div className="z-card-kicker">
                        {x.category && <small>{x.category}</small>}
                        <span className="z-role-tag">{roleLabel}</span>
                      </div>
                      <h3>{x.name}</h3>
                    </div>
                    <StatusPill status={overdue ? 'Overdue' : normalizeProjectStatus(x.status, x.phase)} />
                  </div>
                  <div className="info-row">
                    {wsProj?.rate_cents != null && (
                      <span className="z-rate-chip z-tabular">
                        {fmtRate(Number(wsProj.rate_cents), basis)}
                      </span>
                    )}
                    <span className="z-basis-chip">
                      {PAY_BASES[basis as keyof typeof PAY_BASES] || basis}
                    </span>
                    <span><Users aria-hidden="true" /> {x.size} {x.size === 1 ? 'member' : 'members'}</span>
                    <span className={deadlineInfo.urgency === 'overdue' ? 'z-error-text' : deadlineInfo.urgency === 'soon' ? 'z-amber-text' : undefined}>
                      <CalendarDays aria-hidden="true" />
                      {deadlineInfo.exact ? `${deadlineInfo.exact}${deadlineInfo.remaining ? ` · ${deadlineInfo.remaining}` : ''}` : 'No deadline'}
                    </span>
                  </div>
                  <div className="work-stats">
                    <div className="z-progress-label">
                      <span>{prog.label}</span>
                      <b className={prog.percent === null ? 'is-muted' : undefined}>{prog.shortPct}</b>
                    </div>
                    {prog.percent !== null && (
                      <div
                        className="z-progress-bar"
                        role="progressbar"
                        aria-label={prog.ariaLabel}
                        aria-valuemin={0}
                        aria-valuemax={prog.barMax}
                        aria-valuenow={prog.barValue}
                      >
                        <span style={{ width: `${prog.percent}%` }} />
                      </div>
                    )}
                    <div className="qa-line">
                      {(!!x.pending || !!x.returned) && <i aria-hidden="true" />}
                      <span>
                        <b>{x.approved || 0}</b> approved · <b>{x.pending || 0}</b> pending QA
                        {Number(x.returned) > 0 && (
                          <> · <strong className="z-error-text">{x.returned} returned</strong></>
                        )}
                      </span>
                    </div>
                    {accounts.length > 0 && (
                      <div className="account-line"><span>Work accounts</span>
                        {accounts.slice(0, 3).map((name, i) => <b key={i}>{name}</b>)}
                        {accounts.length > 3 && <span>+{accounts.length - 3} more</span>}
                      </div>
                    )}
                    {x.latest && <span className="z-project-latest">{x.latest}</span>}
                  </div>
                </a>
                {actions && <div className="z-project-action">{actions}</div>}
              </article>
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
  const todayIso = day();
  const [start, setStart] = useState(todayIso);
  const [viewMonth, setViewMonth] = useState(todayIso.slice(0, 7));
  const [scope, setScope] = useState<'upcoming' | 'month' | 'day'>('upcoming');

  const allItems: Row[] = useMemo(
    () =>
      [
        ...holidays.map(([date, title]) => ({ date: '2026-' + date, title, kind: 'PH holiday' })),
        ...d.posts.filter((x: Row) => x.event).map((x: Row) => ({ ...x, date: day(x.event) })),
        ...d.projects
          .filter((x: Row) => x.due)
          .map((x: Row) => ({ date: x.due, scope: x.id, title: x.name, kind: 'Project deadline' })),
        ...d.jobs
          .filter((x: Row) => x.due)
          .map((x: Row) => ({ date: x.due, scope: x.project_id, title: x.label, kind: 'Task due' })),
      ].sort((a, b) => a.date.localeCompare(b.date)),
    [d.posts, d.projects, d.jobs],
  );

  const activeScope = compact ? 'upcoming' : scope;
  const items = allItems.filter((x) => {
    if (activeScope === 'day') return x.date === start;
    if (activeScope === 'month') return String(x.date || '').slice(0, 7) === viewMonth;
    return x.date >= start;
  });

  const tileTone = (kind: string) => {
    const k = kind.toLowerCase();
    if (k.includes('holiday')) return 'red' as const;
    if (k.includes('deadline') || k.includes('due')) return 'amber' as const;
    return 'blue' as const;
  };

  const monthLabel = (() => {
    const [y, m] = viewMonth.split('-').map(Number);
    if (!y || !m) return viewMonth;
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  })();

  const caption =
    activeScope === 'day'
      ? `Selected day: ${shortDate(start, true)}`
      : activeScope === 'month'
        ? monthLabel
        : `From ${shortDate(start, true)}`;

  function jumpToday() {
    const t = day();
    setStart(t);
    setViewMonth(t.slice(0, 7));
    if (!compact) setScope('upcoming');
  }

  return (
    <article className="z-card z-agenda-card">
      <div className="z-card-head z-card-head--row">
        <div className="z-head-inline">
          <CalendarDays size={17} className="z-accent-icon" />
          <h2>{compact ? 'Upcoming' : 'Calendar'}</h2>
        </div>
        {compact ? (
          <a className="z-text-link" href={jump('Calendar')}>
            Full calendar <ArrowUpRight size={13} />
          </a>
        ) : (
          <div className="z-agenda-controls">
            <div className="segmented z-agenda-seg" role="group" aria-label="Calendar view">
              {(['upcoming', 'month', 'day'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={scope === mode ? 'selected' : ''}
                  aria-pressed={scope === mode}
                  onClick={() => setScope(mode)}
                >
                  {mode[0].toUpperCase() + mode.slice(1)}
                </button>
              ))}
            </div>
            <button type="button" className="z-agenda-today" onClick={jumpToday}>
              Today
            </button>
            <input
              className="z-date-input"
              aria-label="Show events from"
              type="date"
              value={start}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                setStart(val);
                setViewMonth(val.slice(0, 7));
              }}
            />
          </div>
        )}
      </div>

      <div className={compact ? 'z-agenda-compact' : 'z-agenda-full'}>
        <div className="z-agenda-cal">
          <MiniMonth
            events={allItems.map((ev) => ({ date: String(ev.date || ''), kind: String(ev.kind || '') }))}
            selectedDate={start}
            month={viewMonth}
            onMonthChange={(nextMonth) => {
              setViewMonth(nextMonth);
              if (!compact && scope === 'day') setScope('month');
            }}
            onSelectDate={(iso) => {
              setStart(iso);
              setViewMonth(iso.slice(0, 7));
              if (!compact) setScope('day');
            }}
          />
          <div className="z-cal-legend">
            <span>
              <i className="z-cal-dot z-cal-dot--red" /> PH holiday
            </span>
            <span>
              <i className="z-cal-dot z-cal-dot--blue" /> Event
            </span>
            <span>
              <i className="z-cal-dot z-cal-dot--amber" /> Deadline
            </span>
          </div>
        </div>
        <div className="z-agenda-list">
          <div className="z-agenda-subbar">
            <p className="z-agenda-tz">
              {caption} · Asia/Manila (UTC+8) <span className="z-count-pill">{items.length}</span>
            </p>
            {!compact && scope === 'day' && (
              <button type="button" className="z-text-link" onClick={() => setScope('upcoming')}>
                Show all upcoming
              </button>
            )}
          </div>
          {items.slice(0, compact ? 4 : 300).map((x, i) => (
            <div className="z-event-row" key={x.date + x.title + i}>
              <DateTile date={x.date} tone={tileTone(x.kind)} />
              <div className="z-event-info">
                <strong>
                  {x.scope ? <a href={path(x.scope)}>{x.title}</a> : x.title}
                </strong>
                <span>
                  {x.kind}
                  {x.event ? ` · ${format(x.event)}` : ''}
                </span>
              </div>
            </div>
          ))}
          {!items.length && (
            <EmptyState
              compact
              icon={<CalendarDays size={18} />}
              title={
                activeScope === 'day'
                  ? `No events on ${shortDate(start, true)}`
                  : activeScope === 'month'
                    ? `No events in ${monthLabel}`
                    : 'No upcoming events'
              }
              hint={
                activeScope === 'day'
                  ? 'Pick another date on the calendar or view upcoming dates.'
                  : 'Select another month or date to review scheduled items.'
              }
              action={
                !compact && activeScope !== 'upcoming' ? (
                  <button type="button" onClick={() => setScope('upcoming')}>
                    Show all upcoming
                  </button>
                ) : undefined
              }
            />
          )}
        </div>
      </div>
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
  now,
  onEditTask,
  onExportProject,
  renderProjectActions,
  mutate,
  onDelegate,
}: Nav & {
  onFinance: (v: { from: string; to: string }) => void;
  finance: { from: string; to: string };
  page: string;
  p: string;
  tab: string;
  open: (type: string, label?: string) => void;
  reload: () => Promise<void>;
  onUnread: (x: number) => void;
  now: number;
  onEditTask: (task: Row) => void;
  onExportProject: (projectId: string) => void;
  renderProjectActions: (projectId: string) => React.ReactNode;
  mutate?: (path: string, body: Row) => Promise<Row>;
  onDelegate?: () => void;
}) {
  const [index, setIndex] = useState(0),
    [version, setVersion] = useState(0),
    [from, setFrom] = useState(page === 'Executive' ? finance.from : addDays(day(), -29)),
    [to, setTo] = useState(page === 'Executive' ? finance.to : day());
  const view = p ? (tab === 'guidelines' ? 'resources' : tab) : page;
  const tabBar = useRef<HTMLElement>(null);
  const stickyBarRef = useRef<HTMLDivElement>(null);
  const moreTabsRef = useRef<HTMLDivElement>(null);
  const [moreTabsOpen, setMoreTabsOpen] = useState(false);
  const [projectBarHeight, setProjectBarHeight] = useState(0);
  const url =
    '/api/zone?' + new URLSearchParams({ project: p, view, page: String(index), from, to });
  const cacheKey = `${data.user.id}:${url}`;
  const [result, setResult] = useState<Row | null>(() => zoneCache.get(cacheKey) ?? null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [favorites, setFavorites] = useState<string[]>([]);
  useEffect(() => {
    const syncFavorites = () => setFavorites(getFavoriteProjects());
    syncFavorites();
    window.addEventListener(NAV_PREFS_EVENT, syncFavorites);
    window.addEventListener('storage', syncFavorites);
    return () => {
      window.removeEventListener(NAV_PREFS_EVENT, syncFavorites);
      window.removeEventListener('storage', syncFavorites);
    };
  }, []);
  useEffect(() => {
    const el = stickyBarRef.current;
    if (!el) return;
    const updateHeight = () => setProjectBarHeight(Math.round(el.getBoundingClientRect().height));
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    window.addEventListener('resize', updateHeight);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateHeight);
    };
  }, [result, p]);
  useEffect(() => {
    if (!moreTabsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (moreTabsRef.current && !moreTabsRef.current.contains(e.target as Node)) {
        setMoreTabsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreTabsOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreTabsOpen]);
  const refresh = useCallback(() => {
    zoneCache.clear();
    setVersion((n) => n + 1);
  }, []);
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
          zoneCache.delete(cacheKey);
          setResult(null);
          throw Error(d.error || 'Unable to load');
        }
        zoneCache.set(cacheKey, d);
        setResult(d);
        setError('');
        const readState = getNotificationReadState(String(data.user.id));
        const seen = Number(d.seen ?? 0);
        onUnread((d.notices ?? []).filter((n: Row) => isNoticeUnread(n, seen, readState)).length);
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
  }, [url, cacheKey, version, onUnread, data.user.id]);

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

  useEffect(() => {
    const bar = tabBar.current;
    const active = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !active) return;
    if (active.offsetLeft < bar.scrollLeft || active.offsetLeft + active.offsetWidth > bar.scrollLeft + bar.clientWidth) {
      bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
    }
  }, [result, view, error]);

  if (error)
    return (
      <div className="notice" role="alert">
        {error}
        <button onClick={refresh}>Retry</button>
        <button onClick={() => go('Overview')}>Overview</button>
      </div>
    );
  if (!result)
    return <WorkspaceSkeleton variant="page" label="Loading workspace…" />;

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
  const manageAccounts = d.admin && current?.status === 'active' && !data.employee_preview;
  const contributorAccounts = !d.admin && current?.status === 'active' && !data.employee_preview;
  const showAccountsTab = manageAccounts || contributorAccounts;
  const tabs = [
    'overview',
    ...(showAccountsTab ? ['accounts'] : []),
    ...visible.filter((k) => k !== 'reports' || d.lead),
    ...(d.manage ? ['settings'] : []),
  ];
  const TAB_LABELS: Record<string, string> = {
    overview: 'Overview',
    tasks: 'Tasks',
    resources: 'Guidelines',
    announcements: 'Announcements',
    accounts: 'Work Accounts',
    quality: 'Quality',
    team: 'Team',
    reports: 'Reports',
    settings: 'Settings',
  };
  const PRIMARY_TABS = new Set(['overview', 'tasks', 'resources', 'announcements', 'accounts']);
  if (order.join() === modules.join()) {
    const preferred = ['overview', 'tasks', 'resources', 'announcements', 'accounts', 'quality', 'team', 'reports', 'settings'];
    tabs.sort((a, b) => preferred.indexOf(a) - preferred.indexOf(b));
  }
  const production = d.jobs.filter((j: Row) => j.owner === data.user.id);
  const requiredPosts: Row[] = d.posts.filter((item: Row) => item.required);
  const unreadRequired: Row[] = requiredPosts.filter((item: Row) => !item.ack);
  const ackedRequired = requiredPosts.length - unreadRequired.length;

  const quick = (
    <div className="z-quick-actions">
      <button type="button" className="z-primary" onClick={() => open('task')}>
        <Plus size={15} />
        Log task
      </button>
      <div className="z-quick-secondary">
        <button type="button" onClick={() => go('Timesheets')}>
          <Clock size={14} /> Track time
        </button>
        <button type="button" onClick={() => go('Task log')}>
          <FileText size={14} /> Submissions
        </button>
      </div>
    </div>
  );

  const homeKpis: KpiItem[] = [
    {
      label: 'My assignments',
      value: production.length,
      hint: production.length ? `${production.filter((j: Row) => j.due === day()).length} due today` : 'Queue is clear',
      tone: 'blue',
      icon: <ClipboardList size={16} />,
    },
    {
      label: 'Pending approval',
      value: d.personal?.pending ?? 0,
      hint: (d.personal?.pending ?? 0) > 0 ? 'In QA review' : 'Nothing waiting',
      tone: 'amber',
      icon: <Clock size={16} />,
    },
    {
      label: 'Needs revision',
      value: d.personal?.revised ?? 0,
      hint: (d.personal?.revised ?? 0) > 0 ? 'Action needed' : 'No revisions',
      tone: (d.personal?.revised ?? 0) > 0 ? 'red' : 'neutral',
      icon: <AlertCircle size={16} />,
    },
    {
      label: 'Approved tasks',
      value: d.personal?.approved ?? 0,
      hint: 'Lifetime approved',
      tone: 'green',
      icon: <CheckCircle2 size={16} />,
    },
    {
      label: 'Unread updates',
      value: alerts.length,
      hint: alerts.length > 0 ? 'Check notifications' : 'All caught up',
      tone: alerts.length > 0 ? 'violet' : 'neutral',
      icon: <Bell size={16} />,
    },
  ];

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

  const projectMembersList = current ? projectMembers(data, current.id) : [];

  const requiredCard = unreadRequired.length > 0 && (
    <article className="z-card z-req-card">
      <div className="z-card-head z-card-head--row">
        <div className="z-head-inline">
          <BookOpen size={17} />
          <h2>Required reading</h2>
        </div>
        <span className="z-mini-tag is-amber">
          {ackedRequired} of {requiredPosts.length} read
        </span>
      </div>
      <progress
        aria-label="Required reading progress"
        value={requiredPosts.length ? Math.round((ackedRequired / requiredPosts.length) * 100) : 0}
        max="100"
      />
      <div className="z-req-list">
        {unreadRequired.map((item: Row) => (
          <details key={item.id} className="z-req-item">
            <summary>
              <strong>{item.title}</strong>
              <span className="z-muted">{item.kind}</span>
            </summary>
            <Rich text={item.body} />
            <div className="z-line">
              {item.link && (
                <a className="z-link-pill" href={item.link} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} /> Open reference
                </a>
              )}
              {item.filename && (
                <a
                  className="z-link-pill"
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
                type="button"
                className="z-primary"
                onClick={() => save('read', { id: item.id, ack: true }, item.scope)}
              >
                <Check size={14} /> Acknowledge v{item.revision}
              </button>
            </div>
          </details>
        ))}
      </div>
    </article>
  );

  const overviewHasDetails = current
    ? ['objectives', 'requirements', 'milestones', 'client', 'workflow', 'fields', 'metrics'].some(
        (k) => !!c[k],
      ) || !!d.guideline
    : false;

  const mainHomeWidgets = visible.filter((k) => ['My workspace', 'Announcements', 'Resources'].includes(k));
  const railHomeWidgets = visible.filter((k) => ['Calendar', 'Company'].includes(k));

  return (
    <div className={page === 'Projects' && !p ? 'zone project-directory' : 'zone'}>
      <div className="z-line z-crumb">
        <div className="z-crumb-trail">
          <a href={jump('Overview')}>Workzone</a>
          <span>/</span>
          {p ? (
            <>
              <a href={jump('Projects')}>Projects</a>
              <span>/</span>
              <span>{current?.name}</span>
              <span>/</span>
              <strong className="z-cap">{tab}</strong>
            </>
          ) : (
            <strong>
              {page === 'Home' ? 'Company' : page === 'Bulk' ? 'Bulk accounts' : page}
            </strong>
          )}
        </div>
        <div className="z-line" style={{ gap: 8, flexWrap: 'nowrap' }}>
          {p && (
            <button
              type="button"
              className="z-fav-btn"
              aria-pressed={favorites.includes(p)}
              aria-label={favorites.includes(p) ? 'Remove project from favorites' : 'Favorite project'}
              title={favorites.includes(p) ? 'Remove from favorites' : 'Add to favorites'}
              onClick={() => setFavorites(toggleFavoriteProject(p))}
            >
              <Star size={15} fill={favorites.includes(p) ? 'currentColor' : 'none'} />
              <span>{favorites.includes(p) ? 'Favorited' : 'Favorite'}</span>
            </button>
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
      </div>

      {notice && (
        <div className="z-notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}

      <fieldset disabled={busy}>
        {page === 'Home' && (
          <>
            {d.workforce && !d.admin && (
              <>
                <EmployeeDirectOffers d={d} save={save} />
                <EmployeeLink />
              </>
            )}
            <header className="z-header-banner">
              <div className="z-accent-bar" aria-hidden="true" />
              <div className="z-greeting-row">
                <div className="z-greeting-copy">
                  <p className="z-eyebrow">{manilaLongDate()}</p>
                  <h1>
                    {greeting()}, {who}.
                  </h1>
                  <p className="z-greeting-sub">
                    {c.welcome || 'Review your assignments, team updates and upcoming deadlines.'}
                  </p>
                </div>
                <div className="z-greeting-actions">
                  {quick}
                  {d.manage && (
                    <details className="company-config">
                      <summary>
                        <SlidersHorizontal size={14} /> Customize page
                      </summary>
                      <div className="company-config-panel">
                        <Settings key={d.version} {...props} />
                      </div>
                    </details>
                  )}
                </div>
              </div>
            </header>

            {visible.includes('My workspace') && (
              <div className="z-home-kpis">
                <Stats items={homeKpis} className="z-kpi-grid--5" />
              </div>
            )}

            <div className="z-home-layout">
              <div className="z-home-main">
                {mainHomeWidgets.map((k) => (
                  <div key={k} className="z-stack-item">
                    {k === 'My workspace' && (
                      <div className="z-home-work-grid">
                        <article className="z-card">
                          <div className="z-card-head z-card-head--row">
                            <div className="z-head-inline">
                              <h2>My assignments</h2>
                              <span className="z-count-pill">{production.length}</span>
                            </div>
                            <a className="z-text-link" href={jump('Task log')}>
                              View all <ArrowUpRight size={13} />
                            </a>
                          </div>
                          {production.length ? (
                            <div className="z-compact-list">
                              {production.slice(0, 6).map((j: Row) => (
                                <a
                                  key={j.id}
                                  href={path(j.project_id, 'tasks')}
                                  className="z-compact-row"
                                >
                                  <span className="z-id-chip">{j.label}</span>
                                  <span className="z-compact-title">
                                    {projects.find((pr) => pr.id === j.project_id)?.name || 'Project'}
                                  </span>
                                  <StatusPill status={j.current} />
                                  {j.due && <span className="z-due-chip">{shortDate(j.due)}</span>}
                                </a>
                              ))}
                            </div>
                          ) : (
                            <EmptyState
                              compact
                              icon={<ClipboardList size={18} />}
                              title="No assignments right now"
                              hint="Allocated tasks assigned to you will appear here."
                              action={
                                <button type="button" className="z-btn-subtle" onClick={() => open('task')}>
                                  <Plus size={14} /> Log a task
                                </button>
                              }
                            />
                          )}
                        </article>

                        <article className="z-card">
                          <div className="z-card-head z-card-head--row">
                            <h2>Recent activity</h2>
                            <a className="z-text-link" href={jump('Overview')}>
                              My performance <ArrowUpRight size={13} />
                            </a>
                          </div>
                          {d.recent.length ? (
                            <div className="z-compact-list">
                              {d.recent.slice(0, 5).map((r: Row) => (
                                <div key={r.id || r.video_id + r.date} className="z-compact-row">
                                  <span className="z-id-chip">{r.video_id}</span>
                                  <span className="z-compact-title z-muted">{shortDate(r.date, true)}</span>
                                  <StatusPill status={r.status} />
                                </div>
                              ))}
                            </div>
                          ) : (
                            <EmptyState
                              compact
                              icon={<Sparkles size={18} />}
                              title="No recent submissions"
                              hint="Your latest logged tasks will show up here."
                            />
                          )}
                        </article>
                      </div>
                    )}
                    {k === 'Announcements' && <Posts {...props} kind="Announcement" />}
                    {k === 'Resources' && <Posts {...props} compact kind="Resources" />}
                  </div>
                ))}
              </div>

              <aside className="z-rail">
                {requiredCard}
                {railHomeWidgets.map((k) => (
                  <div key={k} className="z-stack-item">
                    {k === 'Calendar' && <Agenda d={d} compact />}
                    {k === 'Company' && (
                      <article className="z-card">
                        <div className="z-card-head">
                          <div className="z-head-inline">
                            <Building2 size={17} className="z-accent-icon" />
                            <h2>Company overview</h2>
                          </div>
                        </div>
                        {['mission', 'values', 'structure'].map(
                          (key) =>
                            c[key] && (
                              <section key={key} className="z-company-sec">
                                <h3>{key}</h3>
                                <Rich text={c[key]} />
                              </section>
                            ),
                        )}
                        <div className="z-quick-links">
                          <a href={jump('Directory')}>
                            <Users size={15} />
                            <span>Department directory</span>
                            <ArrowUpRight size={14} />
                          </a>
                          <a href={jump('Resources')}>
                            <BookOpen size={15} />
                            <span>Handbook &amp; policies</span>
                            <ArrowUpRight size={14} />
                          </a>
                        </div>
                      </article>
                    )}
                  </div>
                ))}
              </aside>
            </div>

            {visible.includes('Projects') && (
              <div className="z-block">
                <Projects projects={projects} data={data} renderProjectActions={renderProjectActions} compact />
              </div>
            )}
          </>
        )}

        {page === 'Projects' && !p && (
          <>
            <div className="z-page-head">
              <div>
                <div className="z-head-inline">
                  <h1>Projects</h1>
                  <span className="z-count-pill">{projects.length}</span>
                </div>
                <p className="z-sub">All active and archived work across ACES Intelligence.</p>
              </div>
              <div className="z-toolbar-controls">
                <button type="button" onClick={() => go('Project management')}>
                  {d.admin ? 'Manage projects' : 'Work accounts'}
                </button>
                {d.admin && (
                  <button type="button" className="z-primary" onClick={() => open('project')}>
                    <Plus size={15} />
                    Create project
                  </button>
                )}
              </div>
            </div>
            <Projects projects={projects} data={data} renderProjectActions={renderProjectActions} />
          </>
        )}

        {current && (
          <>
            <div
              ref={stickyBarRef}
              className="z-proj-sticky-bar"
            >
              <div className="z-proj-sticky-left">
                <span
                  className="z-proj-sticky-icon"
                  style={{ backgroundImage: projectGradient(current) }}
                  aria-hidden="true"
                >
                  {projectGlyph(current)}
                </span>
                <div className="z-proj-sticky-copy">
                  <div className="z-head-inline z-wrap">
                    <span className="z-proj-sticky-name">{current.name}</span>
                    <StatusPill status={normalizeProjectStatus(current.status, current.phase)} />
                    {current.my_role && <span className="z-role-tag">{current.my_role}</span>}
                  </div>
                  {(() => {
                    const dl = formatDeadlinePht(current.due);
                    return dl.exact ? (
                      <span className={`z-proj-sticky-due${dl.urgency === 'overdue' ? ' is-overdue' : dl.urgency === 'soon' ? ' is-soon' : ''}`}>
                        <CalendarDays size={12} aria-hidden="true" />
                        <span>{dl.exact}{dl.remaining ? ` · ${dl.remaining}` : ''}</span>
                      </span>
                    ) : (
                      <span className="z-proj-sticky-due">
                        <CalendarDays size={12} aria-hidden="true" />
                        <span>No deadline</span>
                      </span>
                    );
                  })()}
                </div>
              </div>
              <div className="z-proj-sticky-right">
                {projects.length > 1 && (
                  <select
                    className="z-proj-switcher"
                    aria-label="Switch project"
                    value={p}
                    onChange={(e) => {
                      if (e.target.value) go('Projects', e.target.value, tab);
                    }}
                  >
                    {projects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className={`z-card-fav-btn${favorites.includes(String(p)) ? ' is-active' : ''}`}
                  aria-pressed={favorites.includes(String(p))}
                  aria-label={
                    favorites.includes(String(p))
                      ? `Remove ${current.name} from favorites`
                      : `Add ${current.name} to favorites`
                  }
                  onClick={() => toggleFavoriteProject(String(p))}
                >
                  <Star
                    size={15}
                    fill={favorites.includes(String(p)) ? 'currentColor' : 'none'}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            <header className="z-proj-header">
              <div
                className="z-proj-header-strip"
                style={
                  current.cover
                    ? {
                        backgroundImage: `linear-gradient(90deg, rgba(8,25,64,.55), rgba(8,25,64,.18)), url(${JSON.stringify(current.cover)})`,
                      }
                    : { backgroundImage: projectGradient(current) }
                }
                aria-hidden="true"
              />
              <div className="z-proj-header-body">
                <div className="z-proj-header-left">
                  <span
                    className="z-proj-header-icon"
                    style={{ backgroundImage: projectGradient(current) }}
                  >
                    {projectGlyph(current)}
                  </span>
                  <div className="z-proj-header-copy">
                    <div className="z-head-inline z-wrap">
                      <h1>{current.name}</h1>
                      <StatusPill status={normalizeProjectStatus(current.status, current.phase)} />
                    </div>
                    {current.description && <p className="z-greeting-sub">{current.description}</p>}
                    <div className="z-proj-meta-strip">
                      <span>{current.size} {current.size === 1 ? 'member' : 'members'}</span>
                      <span aria-hidden="true">·</span>
                      {(() => {
                        const dl = formatDeadlinePht(current.due);
                        return (
                          <span className={dl.urgency === 'overdue' ? 'z-error-text' : dl.urgency === 'soon' ? 'z-amber-text' : undefined}>
                            {dl.exact ? `Due ${dl.exact}${dl.remaining ? ` (${dl.remaining})` : ''}` : 'No deadline'}
                          </span>
                        );
                      })()}
                      {(() => {
                        const prog = computeProjectProgress(current);
                        return (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="z-inline-progress">
                              {prog.percent !== null && (
                                <div
                                  className="z-progress-bar z-progress-bar--inline"
                                  role="progressbar"
                                  aria-label={prog.ariaLabel}
                                  aria-valuemin={0}
                                  aria-valuemax={prog.barMax}
                                  aria-valuenow={prog.barValue}
                                >
                                  <span style={{ width: `${prog.percent}%` }} />
                                </div>
                              )}
                              <b className="z-tabular">
                                {prog.label}
                                {prog.percent !== null ? ` (${prog.shortPct})` : ''}
                              </b>
                            </span>
                          </>
                        );
                      })()}
                      {projectMembersList.length > 0 && (
                        <AvatarStack people={projectMembersList} total={current.size} max={4} />
                      )}
                    </div>
                  </div>
                </div>
                <div className="z-proj-header-actions">
                  {manageAccounts && view !== 'accounts' && <a className="button row-action" href={path(p,'accounts')}>Assign work account</a>}
                  {manageAccounts && !current.is_leads_linked && <ProjectInvites key={p} projectId={p} name={current.name}/>}
                  {d.admin ? (
                    <>
                      {quick}
                      {(!!current.work_enabled || !!current.assistant_enabled) && (
                        <div className="z-quick-secondary">
                          {!!current.work_enabled && !!platformUrl(current.work_url) && (
                            <a
                              className="z-link-pill"
                              href={platformUrl(current.work_url)}
                              rel="noreferrer"
                              target="_blank"
                            >
                              Start working <ArrowUpRight size={13} />
                            </a>
                          )}
                          {!!current.assistant_enabled && (
                            <a
                              className="z-link-pill"
                              href={current.assistant_url}
                              rel="noreferrer"
                              target="_blank"
                            >
                              AI assistant <ArrowUpRight size={13} />
                            </a>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    renderProjectActions(p)
                  )}
                </div>
              </div>
            </header>

            <div
              className="z-tabs-wrap"
              style={{ '--project-bar-height': `${projectBarHeight}px` } as React.CSSProperties}
            >
              <nav ref={tabBar} className="z-tabs" aria-label="Project sections">
                {tabs.map((k) => {
                  const group = ['accounts', 'team', 'settings'].includes(k) ? 'Manage'
                    : ['tasks', 'quality', 'reports'].includes(k) ? 'Work' : 'Project';
                  const isSecondary = !PRIMARY_TABS.has(k);
                  const count =
                    k === 'tasks' && (view === 'tasks' || view === 'quality')
                      ? d.queue?.length
                      : k === 'quality'
                        ? current.pending
                        : undefined;
                  return (
                    <a
                      key={k}
                      data-group={group}
                      className={isSecondary ? 'z-tab-secondary' : undefined}
                      aria-current={view === k ? 'page' : undefined}
                      href={path(p, k)}
                    >
                      <span>{TAB_LABELS[k] || k}</span>
                      {typeof count === 'number' && count > 0 && (
                        <b className="z-tab-badge">{count}</b>
                      )}
                    </a>
                  );
                })}
              </nav>
              {tabs.some((k) => !PRIMARY_TABS.has(k)) && (
                <div className="z-tabs-more" ref={moreTabsRef}>
                  <button
                    type="button"
                    className={`z-tabs-more-btn${!PRIMARY_TABS.has(view) ? ' is-active' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={moreTabsOpen}
                    onClick={() => setMoreTabsOpen((prev) => !prev)}
                  >
                    <span>{!PRIMARY_TABS.has(view) ? (TAB_LABELS[view] || view) : 'More'}</span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                  {moreTabsOpen && (
                    <div className="z-tabs-more-menu" role="menu" aria-label="More project sections">
                      {tabs
                        .filter((k) => !PRIMARY_TABS.has(k))
                        .map((k) => (
                          <a
                            key={k}
                            role="menuitem"
                            aria-current={view === k ? 'page' : undefined}
                            href={path(p, k)}
                            onClick={() => setMoreTabsOpen(false)}
                          >
                            <span>{TAB_LABELS[k] || k}</span>
                            {k === 'quality' && Number(current.pending) > 0 && (
                              <b className="z-tab-badge">{current.pending}</b>
                            )}
                          </a>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {!tabs.includes(view) && (
              <div className="z-card">
                <EmptyState
                  title="Section unavailable"
                  hint="This tab is hidden or restricted for your current project role."
                />
              </div>
            )}

            {view === 'overview' && (
              <>
                <QAResults key={p+view+data.user.id} p={p} view={view} user={data.user.id} owner={d.owner} preview={!!data.employee_preview} />
                {contributorAccounts && (
                  <ProjectAccounts projectId={p} admin={false} reload={reload} expanded />
                )}

                <Stats
                  className="z-kpi-grid--3"
                  items={[
                    {
                      label: 'Team members',
                      value: current.size,
                      tone: 'blue',
                      icon: <Users size={16} />,
                    },
                    {
                      label: 'Approved',
                      value: current.approved,
                      tone: 'green',
                      icon: <CheckCircle2 size={16} />,
                    },
                    {
                      label: 'Pending QA',
                      value: current.pending,
                      hint: current.pending > 0 ? 'Ready for review' : 'Queue clear',
                      tone: 'amber',
                      icon: <Clock size={16} />,
                    },
                    {
                      label: 'Daily target',
                      value: c.daily || '—',
                      hint: !c.daily && d.manage ? 'Set in Settings' : undefined,
                      tone: 'neutral',
                      icon: <ClipboardList size={16} />,
                    },
                    {
                      label: 'Weekly target',
                      value: c.weekly || '—',
                      hint: !c.weekly && d.manage ? 'Set in Settings' : undefined,
                      tone: 'neutral',
                      icon: <CalendarDays size={16} />,
                    },
                    {
                      label: 'Progress',
                      value: (() => {
                        const prog = computeProjectProgress(current);
                        return prog.percent === null ? prog.label : `${prog.shortPct}`;
                      })(),
                      hint: (() => {
                        const prog = computeProjectProgress(current);
                        return prog.percent !== null ? prog.label : 'No target set';
                      })(),
                      tone: 'blue',
                      icon: <Sparkles size={16} />,
                    },
                  ]}
                />

                <article className="z-card">
                  <div className="z-card-head z-card-head--row">
                    <div>
                      <h2>{current.managers ? `Managed by ${current.managers}` : 'Project overview'}</h2>
                      <p className="z-sub">
                        {current.start ? shortDate(current.start, true) : 'Open start'} →{' '}
                        {current.due ? formatDeadlinePht(current.due).exact : 'No deadline'}
                      </p>
                    </div>
                    {d.manage && (
                      <a className="z-btn-subtle z-link-btn" href={path(p, 'settings')}>
                        <SlidersHorizontal size={14} /> Edit details
                      </a>
                    )}
                  </div>
                  {overviewHasDetails ? (
                    <div className="z-overview-grid">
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
                            <section key={k} className="z-overview-sec">
                              <h3>{k}</h3>
                              <Rich text={c[k]} />
                            </section>
                          ),
                      )}
                      {d.guideline && (
                        <section className="z-overview-sec z-overview-sec--full">
                          <h3>Guideline PDF</h3>
                          <GuidelinePdfViewer projectId={p} guideline={d.guideline} compact />
                        </section>
                      )}
                    </div>
                  ) : (
                    <EmptyState
                      compact
                      icon={<FileText size={18} />}
                      title="No project brief added yet"
                      hint={
                        d.manage
                          ? 'Add objectives, guidelines, workflow stages, and targets in Settings.'
                          : 'Project leads can add objectives, milestones, and workflow notes here.'
                      }
                      action={
                        d.manage ? (
                          <a className="z-btn-subtle z-link-btn" href={path(p, 'settings')}>
                            Configure in Settings
                          </a>
                        ) : undefined
                      }
                    />
                  )}
                </article>

                <article className="z-card z-recent-activity">
                  <div className="z-card-head z-card-head--row">
                    <div>
                      <h2>Recent activity</h2>
                      <p className="z-sub">Your latest task updates on this project.</p>
                    </div>
                    <a className="z-text-link" href={path(p, 'tasks')}>
                      View tasks <ArrowUpRight size={14} />
                    </a>
                  </div>
                  {Array.isArray(d.recent) && d.recent.length > 0 ? (
                    <ul className="z-recent-list">
                      {d.recent.map((item: Row) => (
                        <li key={item.id}>
                          <div className="z-recent-list__main">
                            <strong>{item.video_id}</strong>
                            <span className="z-muted">
                              {item.date ? shortDate(item.date, true) : format(item.updated_at)}
                            </span>
                          </div>
                          <StatusPill status={item.status} />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyState
                      compact
                      icon={<Clock size={18} />}
                      title="No recent activity yet"
                      hint="Your logged tasks and review updates on this project will appear here."
                    />
                  )}
                </article>

                {visible.includes('announcements') && (
                  <Posts {...props} kind="Announcement" compact />
                )}
              </>
            )}

            {tabs.includes(view) && (
              <>
                {view === 'accounts' && manageAccounts && (
                  <ProjectAccounts
                    key={JSON.stringify(data.accounts.filter((a: Row) => a.project_id === p)
                      .map((a: Row) => [a.id, a.name, a.active, a.deleted_at]))}
                    projectId={p}
                    admin
                    reload={reload}
                    editAccount={(id) => open('account', id)}
                  />
                )}
                {view === 'accounts' && contributorAccounts && (
                  <ProjectAccounts projectId={p} admin={false} reload={reload} expanded />
                )}
                {view === 'settings' && <QAResults key={p+view+data.user.id} p={p} view={view} user={data.user.id} owner={d.owner} preview={!!data.employee_preview} />}
                {view === 'settings' && <Settings key={d.version} {...props} project={current} />}
                {view === 'team' && <FoundationPanel key={p} {...props} now={now} />}
                {view === 'team' && <Directory {...props} />}
                {view === 'announcements' && <Posts {...props} kind="Announcement" />}
                {view === 'resources' && (
                  <>
                    {(c.guidelines || d.guideline) && (
                      <article className="z-card">
                        <div className="z-card-head">
                          <h2>Guidelines</h2>
                        </div>
                        {c.guidelines && <Rich text={c.guidelines} />}
                        {d.guideline && (
                          <div className={c.guidelines ? 'z-pdf-section-gap' : undefined}>
                            <GuidelinePdfViewer projectId={p} guideline={d.guideline} />
                          </div>
                        )}
                      </article>
                    )}
                    <Posts {...props} kind="Resources" />
                  </>
                )}
                {['tasks', 'quality'].includes(view) && (
                  <QAResults key={p+view+data.user.id} p={p} view={view} user={data.user.id} owner={d.owner} preview={!!data.employee_preview}>
                    {view === 'tasks' &&
                      mutate &&
                      (current.claiming_enabled === 1 ||
                        (data.task_pool ?? []).some((item: Row) => item.project_id === p)) && (
                        <TaskClaims
                          pool={((data.task_pool ?? []) as ClaimRow[]).filter((item) => item.project_id === p)}
                          projects={[current]}
                          accounts={(data.accounts ?? []).filter((a: Row) => a.project_id === p)}
                          users={data.users ?? []}
                          userId={data.user.id}
                          isAdmin={d.admin}
                          now={now}
                          mutate={mutate}
                          reload={async () => {
                            zoneCache.clear();
                            refresh();
                            await reload();
                          }}
                          onDelegate={onDelegate || (() => open('task'))}
                        />
                      )}
                    <Production
                      {...props}
                      open={open}
                      quality={view === 'quality'}
                      hideSubmissions={view === 'tasks'}
                      user={data.user.id}
                      current={current}
                      now={now}
                      onEditReturnedTask={onEditTask}
                    />
                    {view === 'tasks' && (
                      <ProjectTaskManager
                        projectId={p}
                        data={data}
                        isAdmin={d.admin}
                        now={now}
                        onLogTask={() => open('task')}
                        onMassUpload={() => open('bulk-task')}
                        onExport={() => onExportProject(p)}
                        onEditTask={onEditTask}
                        onChanged={async () => {
                          zoneCache.clear();
                          refresh();
                          await reload();
                        }}
                      />
                    )}
                    {view === 'quality' && (
                      <div className="z-table-foot">
                        <span className="z-table-count">Batch page {index + 1}</span>
                        <div className="z-pager">
                          <button
                            type="button"
                            disabled={!index}
                            onClick={() => setIndex(index - 1)}
                          >
                            Previous
                          </button>
                          <button
                            type="button"
                            disabled={d.jobs.length <= 100 && d.queue?.length <= 100}
                            onClick={() => setIndex(index + 1)}
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </QAResults>
                )}
                {view === 'reports' && reports}
              </>
            )}
          </>
        )}

        {page === 'Directory' && <FoundationPanel {...props} now={now} />}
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
          <NotificationsCenter
            d={d}
            userId={String(data.user.id)}
            now={now}
            save={save}
            onUnreadChange={onUnread}
            jump={jump}
          />
        )}
      </fieldset>
    </div>
  );
}
