'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Check,
  CheckCheck,
  FolderKanban,
  Home as HomeIcon,
  MailOpen,
  Megaphone,
  Menu,
  Plus,
  Search,
  Wallet,
} from 'lucide-react';
import {
  NAV_PREFS_EVENT,
  getNotificationReadState,
  isNoticeUnread,
  markAllNotificationsReadLocal,
  markNotificationRead,
  markNotificationUnread,
  type NotificationReadState,
} from '@/lib/nav-preferences';
import { formatManilaDateTime } from '@/lib/status-labels';
import { api, jump, path, type Row } from './shared';

export type ZoneNotificationFeed = {
  notices: Row[];
  seen: number;
  muted: string[];
  returnedCount: number;
  requiredCount: number;
  loaded: boolean;
};

export const zoneCache = new Map<string, Row>();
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
  onFeed,
  userId,
}: Pick<Nav, 'go'> & {
  onUnread: (n: number) => void;
  onProjects: (projects: Row[]) => void;
  onPosts?: (posts: Row[]) => void;
  onFeed?: (feed: ZoneNotificationFeed) => void;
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
        const muted: string[] = Array.isArray(result.muted) ? result.muted : [];
        const returnedCount = Array.isArray(result.returned_tasks) ? result.returned_tasks.length : 0;
        const requiredCount = Array.isArray(result.posts)
          ? result.posts.filter((post: Row) => post.required && !post.ack).length
          : 0;
        onFeed?.({ notices, seen, muted, returnedCount, requiredCount, loaded: true });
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
  }, [onUnread, onProjects, onPosts, onFeed, userId]);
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
  initialFeed,
  deferInitialFetch = false,
}: Nav & {
  pages: string[];
  unread: number;
  onUnread?: (n: number) => void;
  labelMap?: (page: string) => string;
  initialFeed?: ZoneNotificationFeed | null;
  deferInitialFetch?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    notifWrapRef = useRef<HTMLDivElement>(null),
    [q, setQ] = useState(''),
    [hits, setHits] = useState<{ term: string; items: Row[] }>({ term: '', items: [] }),
    [notifOpen, setNotifOpen] = useState(false),
    [notifFeed, setNotifFeed] = useState<ZoneNotificationFeed | null>(null),
    [notifBusy, setNotifBusy] = useState(false),
    [readState, setReadState] = useState<NotificationReadState>({ readIds: [], unreadIds: [] });

  const activeFeed = notifFeed ?? initialFeed ?? null;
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
    if (!userId || deferInitialFetch) return;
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
  }, [userId, deferInitialFetch]);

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
    if (!activeFeed) return [];
    return activeFeed.notices.map((n): Row & { nid: string; isUnread: boolean } => {
      const nid = String(n.nid ?? `${String(n.kind)}:${String(n.title)}:${String(n.created)}`);
      const isUnread = isNoticeUnread({ nid, created: n.created }, activeFeed.seen, readState);
      return { ...n, nid, isUnread };
    });
  }, [activeFeed, readState]);

  const effectiveUnread = useMemo(() => {
    if (!activeFeed) return unread;
    return previewItems.filter((n) => n.isUnread).length;
  }, [activeFeed, previewItems, unread]);

  useEffect(() => {
    if (activeFeed) onUnread?.(effectiveUnread);
  }, [activeFeed, effectiveUnread, onUnread]);

  async function markAllPreviewRead() {
    if (!activeFeed || notifBusy) return;
    const nids = previewItems.map((n) => n.nid);
    setReadState(markAllNotificationsReadLocal(userId, nids));
    setNotifBusy(true);
    try {
      await api('', 'preferences', { read: true, muted: activeFeed.muted });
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
  const actionCount = (activeFeed?.returnedCount ?? 0) + (activeFeed?.requiredCount ?? 0);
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
                <span>{activeFeed?.loaded ? 'You’re all caught up.' : 'Loading notifications…'}</span>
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
