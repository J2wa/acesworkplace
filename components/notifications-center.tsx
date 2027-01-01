'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  BookOpen,
  CalendarDays,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  MailOpen,
  Pin,
  SlidersHorizontal,
} from 'lucide-react';
import { addDays, day } from '@/lib/core.mjs';
import { topics } from '@/lib/wz-common';
import { formatDeadlinePht } from '@/lib/project-display';
import { formatManilaDateTime } from '@/lib/status-labels';
import {
  NAV_PREFS_EVENT,
  getNotificationReadState,
  isNoticeUnread,
  markAllNotificationsReadLocal,
  markNotificationRead,
  markNotificationUnread,
  type NotificationReadState,
} from '@/lib/nav-preferences';
import { path, toggle, EmptyState, FilterChips, type Row } from './zone/shared';

export type NotificationCenterProps = {
  d: Row;
  userId: string;
  now: number;
  save: (action: string, payload: Row, scope?: string) => Promise<boolean>;
  onUnreadChange: (count: number) => void;
  jump: (page: string) => string;
  initialTab?: 'action' | 'all';
};

type UrgencyFilter = '' | 'unread' | 'urgent' | 'actionable' | 'informational';

function noticeHref(n: Row, jump: (page: string) => string): string {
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

function urgencyLabel(u: string): string {
  if (u === 'urgent') return 'Urgent';
  if (u === 'actionable') return 'Action required';
  return 'Info';
}

export default function NotificationsCenter({
  d,
  userId,
  now,
  save,
  onUnreadChange,
  jump,
  initialTab = 'action',
}: NotificationCenterProps) {
  const [tab, setTab] = useState<'action' | 'all'>(initialTab);
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>('');
  const [projectFilter, setProjectFilter] = useState('');
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [readState, setReadState] = useState<NotificationReadState>({ readIds: [], unreadIds: [] });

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

  const notices = useMemo(() => (d.notices ?? []) as Row[], [d.notices]);
  const seen = Number(d.seen ?? 0);
  const muted = useMemo(() => (d.muted ?? []) as string[], [d.muted]);
  const projects = useMemo(() => (d.projects ?? []) as Row[], [d.projects]);
  const posts = useMemo(() => (d.posts ?? []) as Row[], [d.posts]);
  const jobs = useMemo(() => (d.jobs ?? []) as Row[], [d.jobs]);
  const returnedTasks = useMemo(() => (d.returned_tasks ?? []) as Row[], [d.returned_tasks]);

  const enrichedNotices = useMemo(
    () =>
      notices.map((n): Row & { nid: string; unread: boolean; urgency: string } => {
        const nid = String(n.nid ?? `${String(n.kind)}:${String(n.title)}:${String(n.created)}`);
        const unread = isNoticeUnread({ nid, created: n.created }, seen, readState);
        const urgency = String(n.urgency || 'informational');
        return { ...n, nid, unread, urgency };
      }),
    [notices, seen, readState],
  );

  const unreadCount = useMemo(
    () => enrichedNotices.filter((n) => n.unread).length,
    [enrichedNotices],
  );

  useEffect(() => {
    onUnreadChange(unreadCount);
  }, [unreadCount, onUnreadChange]);

  const requiredPosts = useMemo(
    () => posts.filter((item) => Boolean(item.required) && !item.ack),
    [posts],
  );

  const todayStr = day(now);
  const soonStr = addDays(todayStr, 3);
  const upcomingDeadlines = useMemo(() => {
    const list: Array<{
      key: string;
      title: string;
      projectName: string;
      scope: string;
      due: string;
      href: string;
      deadline: ReturnType<typeof formatDeadlinePht>;
      kind: string;
    }> = [];
    for (const proj of projects) {
      if (proj.status === 'active' && proj.due && String(proj.due) <= soonStr) {
        list.push({
          key: `proj:${proj.id}`,
          title: `${proj.name} project deadline`,
          projectName: String(proj.name),
          scope: String(proj.id),
          due: String(proj.due),
          href: path(String(proj.id), 'overview'),
          deadline: formatDeadlinePht(String(proj.due), now),
          kind: 'Project',
        });
      }
    }
    for (const j of jobs) {
      if (
        String(j.owner) === String(userId) &&
        j.due &&
        String(j.due) <= soonStr &&
        !['Approved', 'Completed', 'Failed'].includes(String(j.current))
      ) {
        const proj = projects.find((x) => String(x.id) === String(j.project_id));
        list.push({
          key: `job:${j.id}`,
          title: String(j.label),
          projectName: String(proj?.name ?? 'Project'),
          scope: String(j.project_id),
          due: String(j.due),
          href: path(String(j.project_id), 'tasks'),
          deadline: formatDeadlinePht(String(j.due), now),
          kind: 'Assigned task',
        });
      }
    }
    return list.sort((a, b) => a.due.localeCompare(b.due));
  }, [projects, jobs, userId, soonStr, now]);

  const actionTotal = returnedTasks.length + requiredPosts.length + upcomingDeadlines.length;

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [String(p.id), String(p.name)])),
    [projects],
  );

  const filteredNotices = useMemo(() => {
    return enrichedNotices.filter((n) => {
      if (projectFilter === '__company' && n.scope) return false;
      if (projectFilter && projectFilter !== '__company' && String(n.scope) !== projectFilter) return false;
      if (urgencyFilter === 'unread' && !n.unread) return false;
      if (['urgent', 'actionable', 'informational'].includes(urgencyFilter) && n.urgency !== urgencyFilter) {
        return false;
      }
      return true;
    });
  }, [enrichedNotices, projectFilter, urgencyFilter]);

  const groupedNotices = useMemo(() => {
    const map = new Map<string, { id: string; name: string; items: Row[]; unread: number }>();
    for (const n of filteredNotices) {
      const id = String(n.scope || '__company');
      const name = n.scope ? (String(n.project_name || projectMap.get(String(n.scope)) || 'Project')) : 'Company & General';
      const grp = map.get(id) ?? { id, name, items: [], unread: 0 };
      grp.items.push(n);
      if (n.unread) grp.unread += 1;
      map.set(id, grp);
    }
    return [...map.values()].sort((a, b) => {
      if (a.unread !== b.unread) return b.unread - a.unread;
      return a.name.localeCompare(b.name);
    });
  }, [filteredNotices, projectMap]);

  async function handleMarkAllRead() {
    const allIds = enrichedNotices.map((n) => String(n.nid));
    const nextState = markAllNotificationsReadLocal(userId, allIds);
    setReadState(nextState);
    await save('preferences', { read: true, muted });
  }

  function handleToggleSingle(nid: string, currentlyUnread: boolean) {
    const next = currentlyUnread
      ? markNotificationRead(userId, nid)
      : markNotificationUnread(userId, nid);
    setReadState(next);
  }

  return (
    <article className="z-card notif-center">
      <div className="z-card-head z-card-head--row notif-center-head">
        <div className="z-head-inline z-wrap">
          <Bell size={18} className="z-accent-icon" aria-hidden="true" />
          <h1>Notifications</h1>
          <span className="z-count-pill tabular">{unreadCount} unread</span>
        </div>
        <div className="notif-center-actions">
          <button
            type="button"
            className="button row-action"
            aria-expanded={prefsOpen}
            onClick={() => setPrefsOpen((v) => !v)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            Preferences
          </button>
          <button
            type="button"
            className="button primary row-action"
            disabled={!unreadCount}
            onClick={() => void handleMarkAllRead()}
          >
            <CheckCheck size={14} aria-hidden="true" />
            Mark all read
          </button>
        </div>
      </div>

      {prefsOpen && (
        <section className="notif-prefs-panel" aria-label="Notification category preferences">
          <div className="notif-prefs-head">
            <strong>Category preferences</strong>
            <small>Muted categories stay hidden from your notifications feed. Preferences are saved to your account.</small>
          </div>
          <div className="z-pref-grid">
            {topics.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={!muted.includes(k)}
                  onChange={() => void save('preferences', { read: false, muted: toggle(muted, k) })}
                />
                {k}
              </label>
            ))}
          </div>
        </section>
      )}

      <div
        className="notif-tabs"
        role="tablist"
        aria-label="Notification views"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const next = tab === 'action' ? 'all' : 'action';
            setTab(next);
            const btn = e.currentTarget.querySelector<HTMLButtonElement>(`[data-notif-tab="${next}"]`);
            btn?.focus();
          }
        }}
      >
        <button
          type="button"
          id="notif-tab-action"
          data-notif-tab="action"
          role="tab"
          aria-selected={tab === 'action'}
          aria-controls="notif-panel-action"
          tabIndex={tab === 'action' ? 0 : -1}
          className={tab === 'action' ? 'is-active' : undefined}
          onClick={() => setTab('action')}
        >
          Action required
          <span className={`notif-tab-count${actionTotal > 0 ? ' has-items' : ''}`}>{actionTotal}</span>
        </button>
        <button
          type="button"
          id="notif-tab-all"
          data-notif-tab="all"
          role="tab"
          aria-selected={tab === 'all'}
          aria-controls="notif-panel-all"
          tabIndex={tab === 'all' ? 0 : -1}
          className={tab === 'all' ? 'is-active' : undefined}
          onClick={() => setTab('all')}
        >
          All notifications
          <span className="notif-tab-count">{enrichedNotices.length}</span>
        </button>
      </div>

      {tab === 'action' ? (
        <div id="notif-panel-action" className="notif-action-grid" role="tabpanel" aria-labelledby="notif-tab-action">
          {actionTotal === 0 ? (
            <EmptyState
              compact
              icon={<CheckCircle2 size={20} />}
              title="No actions required right now"
              hint="Returned tasks, required guideline acknowledgments, and upcoming deadlines will appear here."
            />
          ) : (
            <>
              {returnedTasks.length > 0 && (
                <section className="notif-action-section">
                  <h3>
                    <AlertTriangle size={15} aria-hidden="true" />
                    Returned task corrections ({returnedTasks.length})
                  </h3>
                  <ul className="notif-action-list">
                    {returnedTasks.map((t) => (
                      <li key={String(t.id)} className="notif-action-card is-actionable">
                        <div>
                          <div className="z-head-inline z-wrap">
                            <span className="z-id-chip">{t.video_id}</span>
                            <span className="z-mini-tag is-blue">{t.project_name}</span>
                            <span className="z-mini-tag is-danger">Action required</span>
                          </div>
                          <p className="notif-action-copy">
                            {t.feedback || t.notes || 'Reviewer returned this submission for updates.'}
                          </p>
                          <small className="notif-time">
                            Updated {formatManilaDateTime(Number(t.updated_at))}
                          </small>
                        </div>
                        <div className="notif-item-actions">
                          <a className="button primary row-action" href={path(String(t.project_id), 'quality')}>
                            Open task <ArrowUpRight size={14} aria-hidden="true" />
                          </a>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {requiredPosts.length > 0 && (
                <section className="notif-action-section">
                  <h3>
                    <BookOpen size={15} aria-hidden="true" />
                    Required acknowledgments ({requiredPosts.length})
                  </h3>
                  <ul className="notif-action-list">
                    {requiredPosts.map((item) => (
                      <li key={String(item.id)} className="notif-action-card is-actionable">
                        <div>
                          <div className="z-head-inline z-wrap">
                            {Boolean(item.pinned) && (
                              <span className="z-mini-tag is-blue">
                                <Pin size={11} aria-hidden="true" /> Pinned
                              </span>
                            )}
                            {Number(item.revision) > 1 && (
                              <span className="z-mini-tag is-blue">Updated · v{item.revision}</span>
                            )}
                            <span className="z-mini-tag is-neutral">
                              {item.scope ? (projectMap.get(String(item.scope)) ?? 'Project') : 'Company'}
                            </span>
                          </div>
                          <strong>{item.title}</strong>
                          {item.change_note && (
                            <p className="notif-action-copy">
                              Changed in v{item.revision}: {item.change_note}
                            </p>
                          )}
                        </div>
                        <div className="notif-item-actions">
                          <button
                            type="button"
                            className="button primary row-action"
                            onClick={() => void save('read', { id: item.id, ack: true }, String(item.scope || ''))}
                          >
                            <Check size={14} aria-hidden="true" /> Acknowledge
                          </button>
                          <a
                            className="button row-action"
                            href={
                              item.scope
                                ? path(String(item.scope), item.kind === 'Announcement' ? 'announcements' : 'resources')
                                : jump(item.kind === 'Announcement' ? 'Home' : 'Resources')
                            }
                          >
                            Review <ArrowUpRight size={14} aria-hidden="true" />
                          </a>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {upcomingDeadlines.length > 0 && (
                <section className="notif-action-section">
                  <h3>
                    <CalendarDays size={15} aria-hidden="true" />
                    Upcoming &amp; overdue deadlines ({upcomingDeadlines.length})
                  </h3>
                  <ul className="notif-action-list">
                    {upcomingDeadlines.map((dl) => (
                      <li
                        key={dl.key}
                        className={`notif-action-card ${dl.deadline.urgency === 'overdue' ? 'is-urgent' : 'is-actionable'}`}
                      >
                        <div>
                          <div className="z-head-inline z-wrap">
                            <span className={`z-mini-tag ${dl.deadline.urgency === 'overdue' ? 'is-danger' : 'is-blue'}`}>
                              {dl.deadline.urgency === 'overdue' ? 'Overdue' : 'Due soon'}
                            </span>
                            <span className="z-mini-tag is-neutral">{dl.projectName}</span>
                          </div>
                          <strong>{dl.title}</strong>
                          <small className="notif-time">
                            {dl.kind} · {dl.deadline.exact}
                            {dl.deadline.remaining ? ` (${dl.deadline.remaining})` : ''}
                          </small>
                        </div>
                        <div className="notif-item-actions">
                          <a className="button row-action" href={dl.href}>
                            Open <ArrowUpRight size={14} aria-hidden="true" />
                          </a>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      ) : (
        <div id="notif-panel-all" role="tabpanel" aria-labelledby="notif-tab-all">
          <div className="z-toolbar notif-toolbar">
            <FilterChips
              label="Filter notifications by urgency"
              options={[
                { value: '', label: 'All', count: enrichedNotices.length },
                { value: 'unread', label: 'Unread', count: unreadCount },
                { value: 'urgent', label: 'Urgent', tone: 'red' },
                { value: 'actionable', label: 'Action required', tone: 'amber' },
                { value: 'informational', label: 'Info' },
              ]}
              value={urgencyFilter}
              onChange={(v) => setUrgencyFilter(v as UrgencyFilter)}
            />
            <select
              aria-label="Filter notifications by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="">All projects</option>
              <option value="__company">Company &amp; General</option>
              {projects.map((proj) => (
                <option key={String(proj.id)} value={String(proj.id)}>
                  {String(proj.name)}
                </option>
              ))}
            </select>
          </div>

          {!groupedNotices.length ? (
            <EmptyState
              compact
              icon={<ClipboardList size={20} />}
              title="No matching notifications"
              hint={
                urgencyFilter || projectFilter
                  ? 'Clear your filters to view all notifications.'
                  : 'New project updates, deadlines, and announcements will appear here.'
              }
            />
          ) : (
            <div className="notif-groups">
              {groupedNotices.map((grp) => (
                <section key={grp.id} className="notif-group" aria-label={`Notifications for ${grp.name}`}>
                  <header className="notif-group-head">
                    <div>
                      <h2>{grp.name}</h2>
                      <span className="z-count-pill tabular">
                        {grp.items.length} · {grp.unread} unread
                      </span>
                    </div>
                    {grp.id !== '__company' && (
                      <a className="z-text-link" href={path(grp.id, 'overview')}>
                        Open project
                      </a>
                    )}
                  </header>
                  <ul className="notif-group-list">
                    {grp.items.map((n) => {
                      const href = noticeHref(n, jump);
                      const isUnread = Boolean(n.unread);
                      const urgency = String(n.urgency || 'informational');
                      const isTask = Boolean(n.task_id || n.video_id);
                      return (
                        <li
                          key={String(n.nid)}
                          className={`notif-item is-${urgency}${isUnread ? ' is-unread' : ''}`}
                        >
                          <span className="notif-dot" aria-hidden="true" />
                          <div className="notif-item-body">
                            <div className="notif-item-top">
                              <span
                                className={`notif-urgency-pill is-${urgency}`}
                              >
                                {urgencyLabel(urgency)}
                              </span>
                              <span className="z-mini-tag is-neutral">{String(n.kind)}</span>
                              {Boolean(n.pinned) && (
                                <span className="z-mini-tag is-blue">
                                  <Pin size={11} aria-hidden="true" /> Pinned
                                </span>
                              )}
                              {Number(n.revision) > 1 && (
                                <span className="z-mini-tag is-blue">Updated · v{n.revision}</span>
                              )}
                              <time className="notif-time">{formatManilaDateTime(Number(n.created))}</time>
                            </div>
                            <strong className="notif-item-title">{String(n.title)}</strong>
                            {n.change_note && (
                              <p className="notif-change-note">{String(n.change_note)}</p>
                            )}
                          </div>
                          <div className="notif-item-actions">
                            <button
                              type="button"
                              className="button row-action"
                              aria-label={
                                isUnread
                                  ? `Mark read: ${String(n.title)}`
                                  : `Mark unread: ${String(n.title)}`
                              }
                              onClick={() => handleToggleSingle(String(n.nid), isUnread)}
                            >
                              {isUnread ? (
                                <>
                                  <Check size={14} aria-hidden="true" /> Mark read
                                </>
                              ) : (
                                <>
                                  <MailOpen size={14} aria-hidden="true" /> Mark unread
                                </>
                              )}
                            </button>
                            <a
                              className="button row-action"
                              href={href}
                              onClick={() => {
                                if (isUnread) handleToggleSingle(String(n.nid), true);
                              }}
                            >
                              {isTask ? 'Open task' : 'Open'} <ArrowUpRight size={14} aria-hidden="true" />
                            </a>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
