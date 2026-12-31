'use client';
import {useQA} from './qa';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Upload,
  Columns3,
  Table2,
  Search,
  Download,
  ChevronDown,
  ChevronRight,
  Users,
  Layers,
  Activity,
  CheckCircle2,
  Clock,
  Wallet,
  TrendingUp,
  AlertCircle,
  Award,
  FileCheck2,
  Banknote,
  CalendarDays,
  X,
  FolderKanban,
  SlidersHorizontal,
} from 'lucide-react';
import { day, weekStart, midnight, addDays } from '@/lib/core.mjs';
import { stages, fieldNames } from '@/lib/wz-common';
import {
  api,
  download,
  Table,
  Select,
  Stats,
  fields,
  Fields,
  type Props,
  type Row,
  type KpiItem,
  formatRange,
  shortDate,
  phase,
  progress,
  path,
  toggle,
  Avatar,
  StatusPill,
  FilterChips,
  EmptyState,
  BarChart,
  ProgressRing,
  type ChartPoint,
} from './shared';
import { csv } from '@/lib/core.mjs';
import { getListViewState, setListViewState } from '@/lib/nav-preferences';
import { formatManilaDateTime } from '@/lib/status-labels';
import StatusBadge from '../status-badge';
import QaPerformancePanel from '../qa-performance-panel';

type QueueFilterState = {
  statusFilter: string;
  search: string;
  reviewerFilter: string;
  categoryFilter: string;
  sample: boolean;
  board: boolean;
  historyDecision: string;
  historySearch: string;
};

export function Production({
  d,
  p,
  save,
  refresh,
  open,
  quality,
  hideSubmissions = false,
  user,
  current,
  now = 0,
  onEditReturnedTask,
}: Props & {
  open: (kind: string, label?: string) => void;
  quality: boolean;
  hideSubmissions?: boolean;
  user: string;
  current?: Row;
  now?: number;
  onEditReturnedTask?: (task: Row) => void;
}) {
  const qa = useQA();
  const queueStateKey = `qa-queue:${p}:${quality ? 'qa' : 'tasks'}`;
  const hydratedRef = useRef(false);
  const [board, setBoard] = useState(true),
    [selected, setSelected] = useState<string[]>([]),
    [item, setItem] = useState<Row | null>(null),
    [sample, setSample] = useState(false),
    [statusFilter, setStatusFilter] = useState(''),
    [search, setSearch] = useState(''),
    [reviewerFilter, setReviewerFilter] = useState(''),
    [categoryFilter, setCategoryFilter] = useState(''),
    [selectedQueue, setSelectedQueue] = useState<string[]>([]),
    [bulkReviewer, setBulkReviewer] = useState(''),
    [bulkReviewOpen, setBulkReviewOpen] = useState(false),
    [bulkScore, setBulkScore] = useState(''),
    [bulkCategory, setBulkCategory] = useState(''),
    [bulkDecision, setBulkDecision] = useState<'Feedback' | 'Revision' | 'Approve' | 'Escalate'>('Feedback'),
    [bulkFeedback, setBulkFeedback] = useState(''),
    [bulkBusy, setBulkBusy] = useState(false),
    [bulkMsg, setBulkMsg] = useState(''),
    [historyDecision, setHistoryDecision] = useState(''),
    [historySearch, setHistorySearch] = useState(''),
    [showAllocate, setShowAllocate] = useState(false);

  useEffect(() => {
    hydratedRef.current = false;
    const raf = requestAnimationFrame(() => {
      const saved = getListViewState<QueueFilterState>(queueStateKey);
      const f = saved?.filters;
      if (f) {
        if (typeof f.statusFilter === 'string') setStatusFilter(f.statusFilter);
        if (typeof f.search === 'string') setSearch(f.search);
        if (typeof f.reviewerFilter === 'string') setReviewerFilter(f.reviewerFilter);
        if (typeof f.categoryFilter === 'string') setCategoryFilter(f.categoryFilter);
        if (typeof f.sample === 'boolean') setSample(f.sample);
        if (typeof f.board === 'boolean') setBoard(f.board);
        if (typeof f.historyDecision === 'string') setHistoryDecision(f.historyDecision);
        if (typeof f.historySearch === 'string') setHistorySearch(f.historySearch);
      }
      if (typeof saved?.scrollY === 'number' && saved.scrollY > 0) {
        window.scrollTo(0, saved.scrollY);
      }
      hydratedRef.current = true;
    });
    return () => cancelAnimationFrame(raf);
  }, [queueStateKey]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const saved = getListViewState<QueueFilterState>(queueStateKey);
    setListViewState<QueueFilterState>(queueStateKey, {
      filters: {
        statusFilter,
        search,
        reviewerFilter,
        categoryFilter,
        sample,
        board,
        historyDecision,
        historySearch,
      },
      scrollY: saved?.scrollY ?? 0,
    });
  }, [
    queueStateKey,
    statusFilter,
    search,
    reviewerFilter,
    categoryFilter,
    sample,
    board,
    historyDecision,
    historySearch,
  ]);

  useEffect(() => {
    let timer = 0;
    const onScroll = () => {
      if (!hydratedRef.current) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const saved = getListViewState<QueueFilterState>(queueStateKey);
        setListViewState<QueueFilterState>(queueStateKey, {
          filters: saved?.filters,
          scrollY: window.scrollY,
        });
      }, 150);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, [queueStateKey]);

  const jobs: Row[] = d.jobs.slice(0, 100);
  const queue: Row[] = useMemo(() => d.queue || [], [d.queue]);
  const reviewers: Row[] = d.team.filter((x: Row) => x.role === 'QA');

  const move = async (list: Row[], stage: string, owner = '') => {
    if (await save('move', { items: list.map(({ id, version }) => ({ id, version })), stage, owner }))
      setSelected([]);
  };

  function actions(j: Row) {
    return (
      <div className="z-line z-card-actions">
        {!j.owner && (
          <button type="button" className="z-btn-ghost" onClick={() => move([j], 'In Progress')}>
            Claim
          </button>
        )}
        {j.owner === user &&
          !j.task &&
          (j.current === 'Assigned' ? (
            <button type="button" className="z-btn-ghost" onClick={() => move([j], 'In Progress')}>
              Start
            </button>
          ) : (
            <button type="button" className="z-primary" onClick={() => open('task', j.label)}>
              Submit task
            </button>
          ))}
        {d.review && j.current === 'Submitted' && (
          <button type="button" className="z-btn-ghost" onClick={() => move([j], 'QA Review')}>
            Start QA
          </button>
        )}
        {d.lead && j.current === 'Approved' && (
          <button type="button" className="z-btn-ghost" onClick={() => move([j], 'Completed')}>
            Complete
          </button>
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

  const configured = String(d.config.workflow || '')
    .split(/[,→\n]/)
    .map((v) => v.trim().toLowerCase());
  const sequence = [...stages, 'Failed'].sort(
    (a, b) =>
      (configured.indexOf(a.toLowerCase()) < 0 ? 99 : configured.indexOf(a.toLowerCase())) -
      (configured.indexOf(b.toLowerCase()) < 0 ? 99 : configured.indexOf(b.toLowerCase())),
  );
  const details = (t: Row) =>
    (JSON.parse(t.details || '[]') as Row[]).map((v) => v.name + ' · ' + v.value).join(' / ');

  const sampledQueue = useMemo(
    () =>
      queue
        .slice(0, 100)
        .filter((t) => !sample || parseInt(t.id.slice(0, 6), 16) % 100 < (d.config.sample ?? 100)),
    [queue, sample, d.config.sample],
  );

  const counts = useMemo(() => {
    const c = { all: sampledQueue.length, pending: 0, returned: 0, skipped: 0, approved: 0, failed: 0 };
    for (const t of sampledQueue) {
      if (t.status === 'PENDING') c.pending++;
      else if (t.status === 'RETURNED') c.returned++;
      else if (t.status === 'APPROVED') c.approved++;
      else if (t.status === 'FAILED') c.failed++;
      else c.skipped++;
    }
    return c;
  }, [sampledQueue]);

  const statusChips = [
    { value: '', label: 'All', count: counts.all },
    { value: 'PENDING', label: 'Pending', count: counts.pending, tone: 'amber' },
    { value: 'RETURNED', label: 'Returned', count: counts.returned, tone: 'red' },
    { value: 'SKIPPED (NO CHANGES)', label: 'Skipped', count: counts.skipped },
    { value: 'APPROVED', label: 'Approved', count: counts.approved, tone: 'green' },
    ...(counts.failed > 0 ? [{ value: 'FAILED', label: 'Failed', count: counts.failed, tone: 'red' }] : []),
  ];

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sampledQueue.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (categoryFilter && String(t.category ?? '').trim() !== categoryFilter) return false;
      if (reviewerFilter === '__unassigned' && t.assigned_qa) return false;
      if (reviewerFilter && reviewerFilter !== '__unassigned' && t.assigned_qa !== reviewerFilter)
        return false;
      if (q) {
        const hay = [t.video_id, t.name, t.account, t.category, t.feedback].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sampledQueue, statusFilter, categoryFilter, reviewerFilter, search]);

  const hasExtraFields = filteredQueue.some((t) => details(t));
  const hasReviewMeta = filteredQueue.some((t) => t.score != null || t.category || t.feedback);

  const tableColumns = [
    'video_id',
    'name',
    'account',
    ...(hasExtraFields ? ['fields'] : []),
    'reviewer',
    'date',
    'status',
    ...(d.metrics ? ['decision'] : []),
    ...(hasReviewMeta ? ['score', 'category', 'feedback'] : []),
    ...(qa.enabled ? ['qa_result'] : []),
    'review',
  ];

  async function assignSelectedReviewers() {
    const targets = queue.filter((t) => selectedQueue.includes(t.id) && t.status === 'PENDING');
    if (!targets.length) return;
    setBulkBusy(true);
    setBulkMsg('');
    let ok = 0,
      skipped = 0,
      failed = 0;
    for (const t of targets) {
      if (bulkReviewer && bulkReviewer === t.user_id) {
        skipped++;
        continue;
      }
      try {
        await api(p, 'route', { task: t.id, reviewer: bulkReviewer, version: t.version });
        ok++;
      } catch {
        failed++;
      }
    }
    setSelectedQueue([]);
    setBulkBusy(false);
    refresh();
    const parts = [`Assigned ${ok} submission${ok === 1 ? '' : 's'}`];
    if (skipped) parts.push(`${skipped} skipped (self-review)`);
    if (failed) parts.push(`${failed} failed`);
    setBulkMsg(parts.join(' · ') + '.');
  }

  async function applyBulkReview(e: React.FormEvent) {
    e.preventDefault();
    const targets = queue.filter((t) => selectedQueue.includes(t.id) && t.status === 'PENDING');
    if (!targets.length) return;
    const score = Number(bulkScore);
    if (!Number.isInteger(score) || score < 0 || score > 100) {
      setBulkMsg('Enter a whole-number score between 0 and 100.');
      return;
    }
    const threshold = Number(d.config?.threshold ?? 0);
    if (bulkDecision === 'Approve' && score < threshold) {
      setBulkMsg(`Score ${score}% is below the project approval threshold (${threshold}%).`);
      return;
    }
    if (!bulkFeedback.trim()) {
      setBulkMsg('Enter feedback before applying a bulk review.');
      return;
    }
    setBulkBusy(true);
    setBulkMsg('');
    let ok = 0,
      skipped = 0,
      failed = 0;
    for (const t of targets) {
      if (String(t.user_id) === String(user)) {
        skipped++;
        continue;
      }
      try {
        await api(p, 'review', {
          task: t.id,
          version: t.version,
          score,
          category: bulkCategory.trim(),
          feedback: bulkFeedback.trim(),
          decision: bulkDecision,
        });
        ok++;
      } catch {
        failed++;
      }
    }
    setSelectedQueue([]);
    setBulkBusy(false);
    setBulkReviewOpen(false);
    setBulkScore('');
    setBulkCategory('');
    setBulkFeedback('');
    refresh();
    const parts = [`Reviewed ${ok} submission${ok === 1 ? '' : 's'} (${bulkDecision})`];
    if (skipped) parts.push(`${skipped} skipped (own task)`);
    if (failed) parts.push(`${failed} failed`);
    setBulkMsg(parts.join(' · ') + '.');
  }

  const filteredReviews = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return ((d.reviews ?? []) as Row[]).filter((r) => {
      if (historyDecision && String(r.decision) !== historyDecision) return false;
      if (q) {
        const hay = [r.video_id, r.name, r.category, r.feedback, r.decision].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [d.reviews, historyDecision, historySearch]);

  return (
    <>
      {!quality && (
        <article className="z-card">
          <div className="z-card-head z-card-head--row">
            <div className="z-head-inline">
              <h2>Production</h2>
              <span className="z-count-pill">{jobs.length}</span>
            </div>
            <div className="z-toolbar-controls">
              <button type="button" className="z-primary" onClick={() => open('task')}>
                <Plus size={14} /> Log task
              </button>
              <button type="button" className="z-btn-subtle" onClick={() => open('bulk-task')}>
                <Upload size={14} /> Mass upload
              </button>
              {d.lead && (
                <button
                  type="button"
                  className={showAllocate ? 'z-btn-active' : 'z-btn-subtle'}
                  aria-expanded={showAllocate}
                  onClick={() => setShowAllocate((v) => !v)}
                >
                  <FolderKanban size={14} /> Allocate batch
                </button>
              )}
              <div className="z-seg" role="group" aria-label="Production view">
                <button
                  type="button"
                  aria-pressed={board}
                  onClick={() => setBoard(true)}
                  title="Kanban board"
                >
                  <Columns3 size={14} /> Kanban
                </button>
                <button
                  type="button"
                  aria-pressed={!board}
                  onClick={() => setBoard(false)}
                  title="Table view"
                >
                  <Table2 size={14} /> Table
                </button>
              </div>
            </div>
          </div>

          {d.lead && showAllocate && (
            <form
              className="z-panel-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  v = fields(form);
                if (await save('jobs', { ...v, labels: v.labels.split(/\r?\n/).filter(Boolean) })) {
                  form.reset();
                  setShowAllocate(false);
                }
              }}
            >
              <div className="z-card-head z-card-head--row">
                <h3>Allocate batch of task IDs</h3>
                <button type="button" className="z-btn-icon" aria-label="Close" onClick={() => setShowAllocate(false)}>
                  <X size={15} />
                </button>
              </div>
              <textarea
                name="labels"
                rows={3}
                placeholder="One unique task ID per line, up to 100"
                required
              />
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
          )}

          {d.lead && jobs.length > 0 && selected.length > 0 && (
            <form
              className="z-bulk-bar"
              onSubmit={(e) => {
                e.preventDefault();
                void move(
                  jobs.filter((j) => selected.includes(j.id)),
                  'Assigned',
                  fields(e.currentTarget).owner,
                );
              }}
            >
              <span className="z-bulk-count">
                <CheckCircle2 size={15} /> {selected.length} selected
              </span>
              <Select people={d.team} label="Reassign to" />
              <button className="z-primary">Reassign</button>
              <button type="button" className="z-btn-ghost" onClick={() => setSelected([])}>
                Clear
              </button>
            </form>
          )}

          {!jobs.length ? (
            <div className="z-inline-empty">
              <FolderKanban size={18} />
              <span>No allocated batches yet. Existing submissions appear below.</span>
            </div>
          ) : board ? (
            <div className="z-board">
              {sequence.map((stage) => {
                const list = jobs.filter((j) => j.current === stage);
                return (
                  <section key={stage} className="z-board-col">
                    <div className="z-board-head">
                      <strong>{stage}</strong>
                      <span className="z-count-pill">{list.length}</span>
                    </div>
                    {list.map((j) => (
                      <div key={j.id} className="z-board-card">
                        <div className="z-board-card-top">
                          <span className="z-board-card-id">
                            {d.lead && pick(j)}
                            <span className="z-id-chip">{j.label}</span>
                          </span>
                          <StatusPill status={j.priority || 'Normal'} />
                        </div>
                        <div className="z-board-card-meta">
                          <span>{j.owner_name || 'Open'}</span>
                          {j.due && <span className="z-due-chip">{shortDate(j.due)}</span>}
                        </div>
                        {j.batch && <small className="z-cell-sub">{j.batch}</small>}
                        {actions(j)}
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          ) : (
            <Table
              rowKey={(j) => j.id}
              rows={jobs.map((j) => ({
                ...j,
                _label: j.label,
                _due: j.due || '',
                select: d.lead && pick(j),
                action: actions(j),
              }))}
              columns={[
                ...(d.lead ? ['select'] : []),
                'label',
                'batch',
                'priority',
                'owner_name',
                'due',
                'current',
                'action',
              ]}
              render={{
                label: (j) => <span className="z-id-chip">{j.label}</span>,
                owner_name: (j) =>
                  j.owner_name ? (
                    <div className="z-person-cell">
                      <Avatar name={j.owner_name} size="xs" />
                      <span>{j.owner_name}</span>
                    </div>
                  ) : (
                    <span className="z-muted">Open</span>
                  ),
                due: (j) => (j.due ? <span className="z-nowrap">{shortDate(j.due)}</span> : '—'),
              }}
            />
          )}
        </article>
      )}

      {quality && (
        <QaPerformancePanel
          d={d}
          p={p}
          current={current}
          userId={user}
          now={now}
          save={save}
          onFilterCategory={setCategoryFilter}
          activeCategory={categoryFilter}
          onEditReturnedTask={onEditReturnedTask}
        />
      )}

      {(!hideSubmissions || quality) && (
      <article className="z-card">
        <div className="z-card-head z-card-head--row">
          <div className="z-head-inline">
            <h2>{quality ? 'Quality reviews' : 'Submissions'}</h2>
            <span className="z-count-pill">{filteredQueue.length}</span>
          </div>
          {quality && (
            <div className="z-qa-meta">
              <span>Threshold {d.config.threshold ?? 0}%</span>
              <span>Sample {d.config.sample ?? 100}%</span>
              <label className="z-inline-check">
                <input type="checkbox" checked={sample} onChange={() => setSample(!sample)} />
                Sampled only
              </label>
            </div>
          )}
        </div>

        {quality && d.metrics && (
          <div className="z-block">
            <strong>Planned volume · {d.metrics.volume} {d.metrics.unit}</strong>
            <p>QA-approved submissions · {d.metrics.qaApproved}</p>
            <p>Accepted audio · {d.metrics.audioSeconds == null ? 'Unset' : d.metrics.audioSeconds + ' s'}</p>
            <p className="z-sub">QA approval leaves task payment status, worked hours and payroll unchanged.</p>
          </div>
        )}
        {quality && (d.config.quality || d.config.calibration) && (
          <div className="z-qa-info">
            {d.config.quality && <p>{d.config.quality}</p>}
            {d.config.calibration && (
              <p>
                <strong>Calibration:</strong> {d.config.calibration}
              </p>
            )}
          </div>
        )}

        <div className="z-toolbar">
          <FilterChips
            label="Filter submissions by status"
            options={statusChips}
            value={statusFilter}
            onChange={setStatusFilter}
          />
          <div className="z-toolbar-controls">
            {categoryFilter && (
              <button
                type="button"
                className="qa-active-filter-chip"
                onClick={() => setCategoryFilter('')}
              >
                Category: {categoryFilter} <X size={13} aria-hidden="true" />
              </button>
            )}
            {(statusFilter || search || reviewerFilter || categoryFilter || sample) && (
              <button
                type="button"
                className="z-btn-ghost"
                onClick={() => {
                  setStatusFilter('');
                  setSearch('');
                  setReviewerFilter('');
                  setCategoryFilter('');
                  setSample(false);
                }}
              >
                Clear filters
              </button>
            )}
            <label className="z-search-field">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search submissions"
                placeholder="Search task ID or person"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select
              aria-label="Filter by reviewer"
              value={reviewerFilter}
              onChange={(e) => setReviewerFilter(e.target.value)}
            >
              <option value="">Reviewer: All</option>
              <option value="__unassigned">Project queue</option>
              {reviewers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {bulkMsg && (
          <div className="z-inline-notice" role="status">
            <span>{bulkMsg}</span>
            <button type="button" className="z-btn-icon" aria-label="Dismiss" onClick={() => setBulkMsg('')}>
              <X size={14} />
            </button>
          </div>
        )}

        {(d.manage || d.review || d.lead) && selectedQueue.length > 0 && (
          <div className="qa-bulk-wrap" role="region" aria-label="Bulk QA controls">
            <div className="z-bulk-bar">
              <span className="z-bulk-count">
                <CheckCircle2 size={15} /> {selectedQueue.length} selected
              </span>
              {d.manage && (
                <>
                  <select
                    aria-label="Select reviewer for selected tasks"
                    value={bulkReviewer}
                    onChange={(e) => setBulkReviewer(e.target.value)}
                  >
                    <option value="">Project queue</option>
                    {reviewers.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="z-primary"
                    disabled={bulkBusy}
                    onClick={() => void assignSelectedReviewers()}
                  >
                    {bulkBusy ? 'Assigning…' : 'Assign reviewer'}
                  </button>
                </>
              )}
              {(d.review || d.lead) && quality && (
                <button
                  type="button"
                  className={bulkReviewOpen ? 'z-btn-active' : 'z-btn-subtle'}
                  aria-expanded={bulkReviewOpen}
                  onClick={() => setBulkReviewOpen((v) => !v)}
                >
                  Bulk review
                </button>
              )}
              <button
                type="button"
                className="z-btn-ghost"
                onClick={() => {
                  setSelectedQueue([]);
                  setBulkReviewOpen(false);
                }}
              >
                Clear
              </button>
            </div>
            {bulkReviewOpen && (d.review || d.lead) && quality && (
              <form className="z-panel-form qa-bulk-review-form" onSubmit={applyBulkReview}>
                <div className="form-grid">
                  <label className="field">
                    Score (0–100)
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      required
                      value={bulkScore}
                      onChange={(e) => setBulkScore(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Category
                    <input
                      maxLength={150}
                      placeholder="e.g. Labeling accuracy"
                      value={bulkCategory}
                      onChange={(e) => setBulkCategory(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Decision
                    <select
                      value={bulkDecision}
                      onChange={(e) =>
                        setBulkDecision(e.target.value as 'Feedback' | 'Revision' | 'Approve' | 'Escalate')
                      }
                    >
                      <option value="Feedback">Feedback</option>
                      <option value="Escalate">Escalate</option>
                      {d.review && <option value="Revision">Revision</option>}
                      {d.approve && <option value="Approve">Approve</option>}
                    </select>
                  </label>
                </div>
                <label className="field">
                  Feedback
                  <textarea
                    rows={2}
                    required
                    maxLength={2000}
                    placeholder="Shared feedback for the selected pending submissions…"
                    value={bulkFeedback}
                    onChange={(e) => setBulkFeedback(e.target.value)}
                  />
                </label>
                <div className="heading-actions">
                  <button type="submit" className="z-primary" disabled={bulkBusy}>
                    {bulkBusy ? 'Applying…' : `Apply bulk ${bulkDecision.toLowerCase()}`}
                  </button>
                  <button
                    type="button"
                    className="z-btn-ghost"
                    disabled={bulkBusy}
                    onClick={() => setBulkReviewOpen(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {item && (
          <form
            className="z-panel-form z-review-panel"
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
            <div className="z-card-head z-card-head--row">
              <div className="z-head-inline">
                <span className="z-id-chip">{item.video_id}</span>
                <h3>{item.name}</h3>
                <StatusPill status={item.status} />
              </div>
              <button type="button" className="z-btn-icon" aria-label="Cancel review" onClick={() => setItem(null)}>
                <X size={16} />
              </button>
            </div>
            {item.notes && <p className="z-review-note">{item.notes}</p>}
            {details(item) && <p className="z-cell-sub">{details(item)}</p>}
            <Fields keys={['category', 'feedback']} areas={['feedback']} />
            <div className="z-line">
              <label>
                Score (0–100)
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
          rowKey={(t) => t.id}
          selectedIds={d.manage || (quality && (d.review || d.lead)) ? selectedQueue : undefined}
          onToggleRow={
            d.manage || (quality && (d.review || d.lead))
              ? (id) => setSelectedQueue((prev) => toggle(prev, id))
              : undefined
          }
          onToggleAll={
            d.manage || (quality && (d.review || d.lead))
              ? (next) => setSelectedQueue(next)
              : undefined
          }
          canSelect={
            d.manage
              ? (t) => t.status === 'PENDING'
              : quality && (d.review || d.lead)
                ? (t) => t.status === 'PENDING' && String(t.user_id) !== String(user)
                : undefined
          }
          columns={tableColumns}
          rows={filteredQueue.map((t) => ({
            ...t,
            _video_id: t.video_id,
            _name: t.name,
            _date: t.date,
            _status: t.status,
            _reviewer: reviewers.find((x) => x.id === t.assigned_qa)?.name || 'Project queue',
            fields: details(t) || '—',
          }))}
          render={{
            video_id: (t) => <span className="z-id-chip">{t.video_id}</span>,
            name: (t) => (
              <div className="z-person-cell">
                <Avatar name={t.name} size="xs" />
                <span className="z-nowrap">{t.name}</span>
              </div>
            ),
            account: (t) => <span className="z-nowrap">{t.account}</span>,
            date: (t) => <span className="z-nowrap z-muted">{shortDate(t.date)}</span>,
            reviewer: (t) =>
              d.manage && t.status === 'PENDING' ? (
                <select
                  className="z-inline-select"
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
                <span className="z-muted">
                  {reviewers.find((x) => x.id === t.assigned_qa)?.name || '—'}
                </span>
              ),
            qa_result: (t) => qa.button(t.id),
            review: (t) =>
              (d.review || d.lead) && user !== t.user_id && t.status === 'PENDING' ? (
                <button type="button" className="z-btn-ghost" onClick={() => setItem(t)}>
                  Review
                </button>
              ) : (
                <span className="z-muted">—</span>
              ),
            score: (t) => (t.score != null ? <span className="z-tabular">{t.score}%</span> : '—'),
          }}
          emptyTitle="No submissions match"
          emptyHint={
            statusFilter || search || reviewerFilter || categoryFilter
              ? 'Try clearing your search, category, or status filter.'
              : 'Submissions logged in this project will appear here.'
          }
          emptyAction={
            statusFilter || search || reviewerFilter || categoryFilter ? (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('');
                  setSearch('');
                  setReviewerFilter('');
                  setCategoryFilter('');
                }}
              >
                Clear filters
              </button>
            ) : undefined
          }
        />

      </article>
      )}

      {quality && (
        <article className="z-card qa-history-card" aria-label="Previous corrections and audit history">
          <div className="z-card-head z-card-head--row">
            <div className="z-head-inline">
              <h2>Previous corrections &amp; audit history</h2>
              <span className="z-count-pill">{filteredReviews.length}</span>
            </div>
            <label className="z-search-field">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search review history"
                placeholder="Search task, reviewer, or feedback"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
              />
            </label>
          </div>
          <div className="z-toolbar">
            <FilterChips
              label="Filter history by decision"
              options={[
                { value: '', label: 'All', count: (d.reviews ?? []).length },
                { value: 'Approve', label: 'Approve', tone: 'green' },
                { value: 'Revision', label: 'Revision', tone: 'amber' },
                { value: 'Escalate', label: 'Escalate', tone: 'red' },
                { value: 'Feedback', label: 'Feedback' },
              ]}
              value={historyDecision}
              onChange={setHistoryDecision}
            />
          </div>
          <Table
            compact
            rows={filteredReviews.map((r: Row) => ({
              ...r,
              _created: String(r.created || ''),
              created: formatManilaDateTime(Number(r.created)),
            }))}
            columns={['video_id', 'name', 'created', 'score', 'category', 'feedback', 'decision']}
            render={{
              video_id: (r) => <span className="z-id-chip">{r.video_id}</span>,
              score: (r) => {
                const target = Number(d.config?.threshold ?? 0);
                const val = Number(r.score);
                if (r.score == null || !Number.isFinite(val)) return '—';
                return (
                  <span className={`tabular${target > 0 ? (val >= target ? ' qa-good' : ' qa-warn') : ''}`}>
                    {val}%{target > 0 ? ` / ${target}%` : ''}
                  </span>
                );
              },
              decision: (r) => {
                const dec = String(r.decision || 'Feedback');
                const tone =
                  dec === 'Approve'
                    ? 'approved'
                    : dec === 'Revision'
                      ? 'returned'
                      : dec === 'Escalate'
                        ? 'failed'
                        : 'claimed';
                return <StatusBadge label={dec} tone={tone} />;
              },
            }}
            emptyTitle="No reviews match"
            emptyHint={
              historyDecision || historySearch
                ? 'Try clearing your history search or decision filter.'
                : 'Completed QA reviews and corrections will appear in this log.'
            }
          />
        </article>
      )}
    </>
  );
}

const money = (n: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(n / 100);
const ratio = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—');
const pctNum = (a: number, b: number) => (b ? (100 * a) / b : null);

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
    [period, setPeriod] = useState('Daily'),
    [full, setFull] = useState(false),
    [grouped, setGrouped] = useState(!p),
    [collapsed, setCollapsed] = useState<string[]>([]);

  const people: Row[] = d.people || d.team || [],
    projects: Row[] = d.projects.filter((r: Row) => !project || project === r.id);
  const staff = people.filter((e) => (!dept || e.department === dept) && (!person || person === e.id));
  const ids = new Set(staff.map((r) => r.id));
  const matches = (r: Row) =>
    (!project || r.project_id === project) && ((!person && !dept) || ids.has(r.user_id));
  const list: Row[] = (d.production || []).filter(matches);

  const totals: Row = {},
    groups = new Map<string, Row>(),
    chartMap = new Map<string, ChartPoint>();

  for (const row of list) {
    const date =
      period === 'Daily' ? row.date : period === 'Weekly' ? weekStart(row.date) : row.date.slice(0, 7);
    const key = [date, row.user_id, row.project_id].join('|');
    const projName = d.projects.find((x: Row) => x.id === row.project_id)?.name || 'Unknown project';
    const group = groups.get(key) || {
      date,
      project_id: row.project_id,
      employee: row.name || 'Unassigned',
      project: projName,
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
    const label = period === 'Monthly' ? date : shortDate(date);
    const pt = chartMap.get(date) || {
      date,
      label,
      submitted: 0,
      approved: 0,
      pending: 0,
      revised: 0,
      failed: 0,
    };
    pt.submitted += Number(row.submitted || 0);
    pt.approved += Number(row.approved || 0);
    pt.pending += Number(row.pending || 0);
    pt.revised += Number(row.revised || 0);
    pt.failed += Number(row.failed || 0);
    chartMap.set(date, pt);
    groups.set(key, group);
  }

  const series = Array.from(chartMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const output: Row[] = Array.from(groups.values()).map((r) => ({
    ...r,
    _hours: r.hours,
    hours: r.hours.toFixed(2),
    _approval: pctNum(r.approved, r.submitted) ?? -1,
    approval: ratio(r.approved, r.submitted),
    rejection: ratio(r.failed, r.submitted),
    revision: ratio(r.revised, r.submitted),
    _quality: pctNum(r.points, r.scored * 100) ?? -1,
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

  const breakdownCols = [
    'date',
    ...(!grouped || p ? ['project'] : []),
    'employee',
    ...new Set(
      chosen.length && !full
        ? [...chosen, 'submitted', 'approved', 'paid']
        : ['submitted', 'approved', 'pending', 'hours', 'approval', 'quality', ...(full ? ['assigned', 'paid', 'failed', 'revised', 'rejection', 'revision', 'overdue'] : [])],
    ),
  ];

  const exportCols = [
    'date',
    'project',
    'employee',
    ...new Set(chosen.length && !full ? [...chosen, 'submitted', 'approved', 'paid'] : allMetrics),
  ];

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
  const unassignedCount = workforce.length - assigned.length;
  const activeProjCount = projects.filter((x) => phase(x) === 'Active').length;
  const upcomingCount = projects.filter((x) => ['Draft', 'Onboarding', 'Training'].includes(phase(x))).length;
  const payable = approved.filter((x) => !x.paid_invoice_id).reduce((n, x) => n + x.cents, 0);

  const execKpis: KpiItem[] = [
    {
      label: 'Active staff',
      value: workforce.length,
      hint: unassignedCount > 0 ? `${unassignedCount} unassigned` : 'All assigned',
      tone: 'blue',
      icon: <Users size={16} />,
    },
    {
      label: 'Utilization',
      value: ratio(assigned.length, workforce.length),
      hint: `${assigned.length} of ${workforce.length} on active work`,
      tone: 'violet',
      icon: <Activity size={16} />,
    },
    {
      label: 'Active projects',
      value: activeProjCount,
      hint: upcomingCount > 0 ? `${upcomingCount} upcoming` : 'No upcoming drafts',
      tone: 'blue',
      icon: <Layers size={16} />,
    },
    {
      label: 'Submitted',
      value: totals.submitted || 0,
      hint: `${period} view`,
      tone: 'blue',
      icon: <FileCheck2 size={16} />,
    },
    {
      label: 'Approved',
      value: totals.approved || 0,
      hint: totals.submitted ? `${ratio(totals.approved || 0, totals.submitted)} approval rate` : 'No submissions',
      tone: 'green',
      icon: <CheckCircle2 size={16} />,
    },
    {
      label: 'Pending QA',
      value: totals.pending || 0,
      hint: (totals.overdue || 0) > 0 ? `${totals.overdue} overdue` : 'Awaiting review',
      tone: 'amber',
      icon: <Clock size={16} />,
    },
    {
      label: 'Estimated payable',
      value: money(payable),
      hint: `${totals.paid || 0} paid tasks`,
      tone: 'green',
      icon: <Wallet size={16} />,
    },
    {
      label: 'Earned revenue',
      value: priced ? money(sum('revenue_cents')) : '—',
      hint: priced ? `Profit ${money(sum('profit_cents'))}` : 'Add client rates',
      tone: priced ? 'green' : 'neutral',
      icon: <TrendingUp size={16} />,
    },
  ];

  const reportKpis: KpiItem[] = [
    {
      label: 'Submitted',
      value: totals.submitted || 0,
      tone: 'blue',
      icon: <FileCheck2 size={16} />,
    },
    {
      label: 'Approved',
      value: totals.approved || 0,
      hint: totals.submitted ? `${ratio(totals.approved || 0, totals.submitted)} rate` : undefined,
      tone: 'green',
      icon: <CheckCircle2 size={16} />,
    },
    {
      label: 'Pending QA',
      value: totals.pending || 0,
      tone: 'amber',
      icon: <Clock size={16} />,
    },
    {
      label: 'Paid tasks',
      value: totals.paid || 0,
      tone: 'green',
      icon: <Banknote size={16} />,
    },
    {
      label: 'Overdue',
      value: totals.overdue || 0,
      tone: (totals.overdue || 0) > 0 ? 'red' : 'neutral',
      icon: <AlertCircle size={16} />,
    },
    {
      label: 'Mean QA',
      value: ratio(totals.points, totals.scored * 100),
      hint: totals.scored ? `${totals.scored} scored` : 'Scored work only',
      tone: 'amber',
      icon: <Award size={16} />,
    },
  ];

  const groupMap = new Map<
    string,
    { id: string; name: string; rows: Row[]; submitted: number; approved: number; hours: number }
  >();
  for (const r of output) {
    const id = String(r.project_id || r.project);
    const entry = groupMap.get(id) || {
      id,
      name: String(r.project || 'Project'),
      rows: [],
      submitted: 0,
      approved: 0,
      hours: 0,
    };
    entry.rows.push(r);
    entry.submitted += Number(r.submitted || 0);
    entry.approved += Number(r.approved || 0);
    entry.hours += Number(r._hours || 0);
    groupMap.set(id, entry);
  }
  const groupedByProject = Array.from(groupMap.values()).sort((a, b) => a.name.localeCompare(b.name));

  const breakdownRender = {
    date: (r: Row) => <span className="z-nowrap z-muted">{period === 'Monthly' ? r.date : shortDate(r.date)}</span>,
    project: (r: Row) => (
      <a className="z-proj-link" href={path(r.project_id)}>
        {r.project}
      </a>
    ),
    employee: (r: Row) => (
      <div className="z-person-cell">
        <Avatar name={r.employee} size="xs" />
        <span className="z-nowrap">{r.employee}</span>
      </div>
    ),
    approval: (r: Row) => {
      const v = Number(r._approval);
      if (v < 0) return <span className="z-muted">—</span>;
      return (
        <div className="z-rate-bar">
          <div className="z-rate-track">
            <span style={{ width: `${Math.min(100, v)}%` }} />
          </div>
          <span className="z-tabular">{Math.round(v)}%</span>
        </div>
      );
    },
    quality: (r: Row) => {
      const v = Number(r._quality);
      if (v < 0) return <span className="z-muted">—</span>;
      const cls = v >= 95 ? 'is-high' : v >= 85 ? 'is-med' : 'is-low';
      return (
        <span className={`z-qa-badge ${cls}`}>
          {v.toFixed(1)}%
        </span>
      );
    },
  };

  function handleExport() {
    download(
      'production.csv',
      csv([exportCols, ...output.map((r) => exportCols.map((k) => r[k]))]),
    );
  }

  return (
    <div className="z-reports">
      <div className="z-page-head">
        <div>
          <h1>{p ? 'Production report' : 'Executive dashboard'}</h1>
          <p className="z-sub">
            <CalendarDays size={13} /> {formatRange(from, to)} · Asia/Manila
          </p>
        </div>
        <button type="button" className="z-primary" onClick={handleExport} disabled={!output.length}>
          <Download size={15} /> Export CSV
        </button>
      </div>

      <form
        key={from + to}
        className="z-filter-bar"
        onSubmit={(e) => {
          e.preventDefault();
          const v = fields(e.currentTarget);
          range(v.from, v.to);
        }}
      >
        <div className="z-date-pair">
          <input name="from" type="date" aria-label="From date" required defaultValue={from} />
          <span aria-hidden="true">–</span>
          <input name="to" type="date" aria-label="To date" required defaultValue={to} />
          <button type="submit" className="z-btn-subtle">
            Apply
          </button>
        </div>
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
        <div className="z-seg" role="group" aria-label="Grouping period">
          {['Daily', 'Weekly', 'Monthly'].map((opt) => (
            <button
              key={opt}
              type="button"
              aria-pressed={period === opt}
              onClick={() => setPeriod(opt)}
            >
              {opt}
            </button>
          ))}
        </div>
      </form>

      <Stats items={p ? reportKpis : execKpis} className={!p ? 'z-kpi-grid--4' : ''} />

      {!p && (
        <div className="z-sub-metrics">
          <span>
            Paid tasks <strong>{totals.paid || 0}</strong>
          </span>
          <span>
            Overdue <strong>{totals.overdue || 0}</strong>
          </span>
          <span>
            Mean QA <strong>{ratio(totals.points, totals.scored * 100)}</strong>
          </span>
          <span>
            Gross profit{' '}
            <strong>{priced ? money(sum('profit_cents')) : 'Needs client rates'}</strong>
          </span>
        </div>
      )}

      <div className="z-analytics-grid">
        <article className="z-card z-analytics-card">
          <div className="z-card-head">
            <h2>Production over time</h2>
            <p className="z-sub">
              {period} submissions and review outcomes · Click a bar to filter date range.
            </p>
          </div>
          <BarChart
            series={series}
            onSelect={(date) =>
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
          <p className="z-footnote">
            Hours use the Manila start date. Paid tasks have a linked payment. Assignments use creation
            date. QA averages use scored work only.
          </p>
        </article>

        <article className="z-card z-analytics-card">
          <div className="z-card-head z-card-head--row">
            <h2>Project health</h2>
            <span className="z-count-pill">{projects.length}</span>
          </div>
          {!projects.length ? (
            <EmptyState compact title="No projects in view" hint="Clear the project filter to see health." />
          ) : (
            <div className="z-health-list">
              {projects.map((x) => {
                const { target, units, percent } = progress(x);
                const days = (midnight(to) - midnight(from)) / 86400000 + 1,
                  rate =
                    list
                      .filter((r) => r.project_id === x.id)
                      .reduce((n, r) => n + (x.target ? r.approved : r.hours), 0) / days,
                  remaining = target ? Math.max(0, target - units) : null;
                const healthLabel =
                  x.due && x.due < day() && percent !== 100
                    ? 'Past deadline'
                    : x.pending
                      ? 'Awaiting review'
                      : phase(x);
                const forecast =
                  remaining && rate && !person && !dept && remaining / rate < 36500
                    ? shortDate(addDays(day(), Math.ceil(remaining / rate)), true)
                    : '—';
                const ringTone =
                  healthLabel === 'Past deadline'
                    ? 'red'
                    : percent === 100
                      ? 'green'
                      : x.pending
                        ? 'amber'
                        : 'blue';
                return (
                  <a key={x.id} href={path(x.id)} className="z-health-item">
                    <ProgressRing percent={percent} size={50} tone={ringTone} />
                    <div className="z-health-body">
                      <strong>{x.name}</strong>
                      <div className="z-health-meta">
                        <StatusPill status={healthLabel} />
                        <span className="z-nowrap">Forecast: {forecast}</span>
                      </div>
                      <small>
                        {units.toFixed(x.target ? 0 : 1)}
                        {target ? ` / ${target}` : ''} {x.target ? 'tasks' : 'hrs'} · {x.pending || 0}{' '}
                        pending QA
                      </small>
                    </div>
                  </a>
                );
              })}
            </div>
          )}
          <p className="z-footnote">
            Forecast uses the selected period’s average daily production. Revenue and profit require
            captured client rates for every approved line.
          </p>
        </article>
      </div>

      <article className="z-card">
        <div className="z-card-head z-card-head--row">
          <div>
            <h2>Breakdown</h2>
            <p className="z-sub">Task and quality breakdown across the selected date range.</p>
          </div>
          <div className="z-toolbar-controls">
            {chosen.length > 0 && (
              <label className="z-inline-check">
                <input type="checkbox" checked={full} onChange={() => setFull(!full)} />
                <SlidersHorizontal size={13} /> All metrics
              </label>
            )}
            {!p && (
              <div className="z-seg" role="group" aria-label="Breakdown layout">
                <button
                  type="button"
                  aria-pressed={grouped}
                  onClick={() => setGrouped(true)}
                >
                  By project
                </button>
                <button
                  type="button"
                  aria-pressed={!grouped}
                  onClick={() => setGrouped(false)}
                >
                  Flat table
                </button>
              </div>
            )}
          </div>
        </div>

        {!grouped || p ? (
          <Table
            rows={output}
            columns={breakdownCols}
            render={breakdownRender}
            exportName="production"
          />
        ) : !groupedByProject.length ? (
          <EmptyState
            compact
            title="No production records"
            hint="Try adjusting the date range or filters above."
          />
        ) : (
          <div className="z-grouped-tables">
            {groupedByProject.map((grp) => {
              const isOpen = !collapsed.includes(grp.id);
              return (
                <section key={grp.id} className="z-group-block">
                  <button
                    type="button"
                    className="z-group-head"
                    aria-expanded={isOpen}
                    onClick={() => setCollapsed((prev) => toggle(prev, grp.id))}
                  >
                    {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    <strong>{grp.name}</strong>
                    <span className="z-group-stats">
                      {grp.submitted} submitted · {grp.approved} approved · {grp.hours.toFixed(1)} hrs
                    </span>
                  </button>
                  {isOpen && (
                    <Table
                      compact
                      rows={grp.rows}
                      columns={breakdownCols}
                      render={breakdownRender}
                      pageSize={15}
                    />
                  )}
                </section>
              );
            })}
          </div>
        )}
      </article>
    </div>
  );
}
