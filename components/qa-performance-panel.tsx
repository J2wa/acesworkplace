'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { addDays, day } from '@/lib/core.mjs';
import { formatDeadlinePht } from '@/lib/project-display';
import { formatManilaDate, formatManilaDateTime, formatTaskQaStatus } from '@/lib/status-labels';
import StatusBadge from './status-badge';
import HelpTip from './help-tip';
import type { Row } from '@/lib/workspace-row';

type PeriodKey = '7d' | '30d' | 'all';

type Props = {
  d: Row;
  p: string;
  current?: Row;
  userId: string;
  now: number;
  save: (action: string, payload: Row, scope?: string) => Promise<boolean>;
  onFilterCategory: (category: string) => void;
  activeCategory: string;
  onEditReturnedTask?: (task: Row) => void;
};

function isInDateRange(dateStr: string | null | undefined, from: string, to: string): boolean {
  if (!from) return true;
  const s = String(dateStr ?? '').slice(0, 10);
  if (!s) return true;
  return s >= from && s <= to;
}

function isInTimestampRange(ms: number | string | null | undefined, from: string, to: string): boolean {
  if (!from) return true;
  const n = Number(ms ?? 0);
  if (!Number.isFinite(n) || n <= 0) return true;
  return isInDateRange(day(n), from, to);
}

function fmtPct(numerator: number, denominator: number): string {
  if (!denominator) return '—';
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function decisionTone(decision?: string): 'approved' | 'returned' | 'failed' | 'claimed' | 'available' {
  const k = String(decision ?? '').toLowerCase();
  if (k === 'approve') return 'approved';
  if (k === 'revision') return 'returned';
  if (k === 'escalate') return 'failed';
  if (k === 'feedback') return 'claimed';
  return 'available';
}

export default function QaPerformancePanel({
  d,
  p,
  current,
  userId,
  now,
  save,
  onFilterCategory,
  activeCategory,
  onEditReturnedTask,
}: Props) {
  const canReview = Boolean(d.review || d.lead || d.admin);
  const [viewMode, setViewMode] = useState<'reviewer' | 'contributor'>(canReview ? 'reviewer' : 'contributor');
  const [period, setPeriod] = useState<PeriodKey>('30d');
  const [editingThresholds, setEditingThresholds] = useState(false);
  const [thresholdInput, setThresholdInput] = useState('');
  const [sampleInput, setSampleInput] = useState('');
  const [qualityInput, setQualityInput] = useState('');
  const [thresholdError, setThresholdError] = useState('');
  const [savingThresholds, setSavingThresholds] = useState(false);

  const effectiveView = canReview ? viewMode : 'contributor';

  const thresholdPct = Number(d.config?.threshold ?? 0);
  const samplePct = Number(d.config?.sample ?? 100);
  const qualityText = String(d.config?.quality ?? '');

  const today = day(now);
  const periodMeta = useMemo(() => {
    if (period === '7d') {
      const from = addDays(today, -6);
      return {
        key: period,
        from,
        to: today,
        label: `Last 7 days · ${formatManilaDate(from, false)} – ${formatManilaDate(today, true)} (PHT)`,
      };
    }
    if (period === '30d') {
      const from = addDays(today, -29);
      return {
        key: period,
        from,
        to: today,
        label: `Last 30 days · ${formatManilaDate(from, false)} – ${formatManilaDate(today, true)} (PHT)`,
      };
    }
    return {
      key: period,
      from: '',
      to: '',
      label: 'All time (PHT)',
    };
  }, [period, today]);

  const queue = useMemo(() => (d.queue ?? []) as Row[], [d.queue]);
  const reviews = useMemo(() => (d.reviews ?? []) as Row[], [d.reviews]);
  const jobs = useMemo(() => (d.jobs ?? []) as Row[], [d.jobs]);

  // --- Contributor scoped analytics ---
  const myQueue = useMemo(
    () => queue.filter((t) => String(t.user_id) === String(userId) && isInDateRange(t.date, periodMeta.from, periodMeta.to)),
    [queue, userId, periodMeta.from, periodMeta.to],
  );
  const myReviews = useMemo(
    () =>
      reviews.filter((r) => {
        const isMine =
          r.contributor_id != null
            ? String(r.contributor_id) === String(userId)
            : myQueue.some((t) => String(t.video_id) === String(r.video_id));
        return isMine && isInTimestampRange(r.created, periodMeta.from, periodMeta.to);
      }),
    [reviews, userId, myQueue, periodMeta.from, periodMeta.to],
  );

  const myStats = useMemo(() => {
    const scored = myReviews.filter((r) => r.score != null && Number.isFinite(Number(r.score)));
    const avgScore = scored.length
      ? scored.reduce((s, r) => s + Number(r.score), 0) / scored.length
      : null;

    const submitted = myQueue.length;
    const approved = myQueue.filter((t) => t.status === 'APPROVED').length;
    const decided = myQueue.filter((t) => ['APPROVED', 'RETURNED', 'FAILED'].includes(String(t.status)));
    const revisionTaskIds = new Set(
      reviews
        .filter((r) => String(r.decision) === 'Revision')
        .map((r) => String(r.task_id ?? r.video_id)),
    );
    const firstPassApproved = decided.filter(
      (t) =>
        t.status === 'APPROVED' &&
        !revisionTaskIds.has(String(t.id)) &&
        !revisionTaskIds.has(String(t.video_id)),
    ).length;

    const returnedList = queue
      .filter((t) => String(t.user_id) === String(userId) && t.status === 'RETURNED')
      .map((t): Row & { reworkDue: string; deadline: ReturnType<typeof formatDeadlinePht> } => {
        const matchJob = jobs.find((j) => String(j.label) === String(t.video_id) && j.due);
        const due = String(matchJob?.due || current?.due || '');
        const deadline = formatDeadlinePht(due, now);
        return { ...t, reworkDue: due, deadline };
      });

    // Common error categories from contributor's reviews
    const catMap = new Map<string, number>();
    for (const r of myReviews) {
      const cat = String(r.category ?? '').trim();
      if (!cat) continue;
      catMap.set(cat, (catMap.get(cat) ?? 0) + 1);
    }
    const categorizedTotal = [...catMap.values()].reduce((s, n) => s + n, 0);
    const categories = [...catMap.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    // Performance trends by date bucket (last 6 active dates)
    const bucketMap = new Map<
      string,
      { date: string; submitted: number; approved: number; scoreSum: number; scoreCount: number }
    >();
    for (const t of myQueue) {
      const key = String(t.date ?? '').slice(0, 10);
      if (!key) continue;
      const b = bucketMap.get(key) ?? { date: key, submitted: 0, approved: 0, scoreSum: 0, scoreCount: 0 };
      b.submitted += 1;
      if (t.status === 'APPROVED') b.approved += 1;
      bucketMap.set(key, b);
    }
    for (const r of myReviews) {
      const key = day(Number(r.created));
      const b = bucketMap.get(key) ?? { date: key, submitted: 0, approved: 0, scoreSum: 0, scoreCount: 0 };
      if (r.score != null && Number.isFinite(Number(r.score))) {
        b.scoreSum += Number(r.score);
        b.scoreCount += 1;
      }
      bucketMap.set(key, b);
    }
    const trends = [...bucketMap.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-6);

    return {
      scoredCount: scored.length,
      avgScore,
      submitted,
      approved,
      decidedCount: decided.length,
      firstPassApproved,
      returnedList,
      categories,
      categorizedTotal,
      trends,
    };
  }, [myQueue, myReviews, reviews, queue, userId, jobs, current?.due, now]);

  // --- Reviewer / Lead analytics ---
  const periodQueue = useMemo(
    () => queue.filter((t) => isInDateRange(t.date, periodMeta.from, periodMeta.to)),
    [queue, periodMeta.from, periodMeta.to],
  );
  const periodReviews = useMemo(
    () => reviews.filter((r) => isInTimestampRange(r.created, periodMeta.from, periodMeta.to)),
    [reviews, periodMeta.from, periodMeta.to],
  );

  const reviewerStats = useMemo(() => {
    const pendingTotal = queue.filter((t) => t.status === 'PENDING').length;
    const pendingUnassigned = queue.filter((t) => t.status === 'PENDING' && !t.assigned_qa).length;

    const scoredAll = periodReviews.filter((r) => r.score != null && Number.isFinite(Number(r.score)));
    const avgScore = scoredAll.length
      ? scoredAll.reduce((s, r) => s + Number(r.score), 0) / scoredAll.length
      : null;

    const revisionCount = periodReviews.filter((r) => r.decision === 'Revision').length;
    const escalateCount = periodReviews.filter((r) => r.decision === 'Escalate').length;

    const requiredSample = Math.ceil((periodQueue.length * samplePct) / 100);
    const reviewedTasksInPeriod = periodQueue.filter(
      (t) => t.score != null || t.decision || ['APPROVED', 'RETURNED', 'FAILED'].includes(String(t.status)),
    ).length;

    // Evaluator performance
    const evalMap = new Map<
      string,
      { id: string; name: string; total: number; scoreSum: number; scored: number; approved: number; revisions: number; escalations: number }
    >();
    for (const r of periodReviews) {
      const id = String(r.reviewer ?? r.name ?? 'unknown');
      const name = String(r.name ?? 'Reviewer');
      const entry = evalMap.get(id) ?? {
        id,
        name,
        total: 0,
        scoreSum: 0,
        scored: 0,
        approved: 0,
        revisions: 0,
        escalations: 0,
      };
      entry.total += 1;
      if (r.score != null && Number.isFinite(Number(r.score))) {
        entry.scoreSum += Number(r.score);
        entry.scored += 1;
      }
      if (r.decision === 'Approve') entry.approved += 1;
      else if (r.decision === 'Revision') entry.revisions += 1;
      else if (r.decision === 'Escalate') entry.escalations += 1;
      evalMap.set(id, entry);
    }
    const evaluators = [...evalMap.values()].sort((a, b) => b.total - a.total);

    // Batch quality & sampling progress
    const batchByLabel = new Map<string, string>();
    for (const j of jobs) {
      if (j.label) batchByLabel.set(String(j.label), String(j.batch || '').trim() || 'Unbatched');
    }
    const batchMap = new Map<
      string,
      { name: string; total: number; reviewed: number; approved: number; scoreSum: number; scored: number }
    >();
    for (const t of periodQueue) {
      const name = batchByLabel.get(String(t.video_id)) ?? 'Unbatched';
      const entry = batchMap.get(name) ?? {
        name,
        total: 0,
        reviewed: 0,
        approved: 0,
        scoreSum: 0,
        scored: 0,
      };
      entry.total += 1;
      const isReviewed =
        t.score != null || Boolean(t.decision) || ['APPROVED', 'RETURNED', 'FAILED'].includes(String(t.status));
      if (isReviewed) entry.reviewed += 1;
      if (t.status === 'APPROVED') entry.approved += 1;
      if (t.score != null && Number.isFinite(Number(t.score))) {
        entry.scoreSum += Number(t.score);
        entry.scored += 1;
      }
      batchMap.set(name, entry);
    }
    const batches = [...batchMap.values()]
      .map((b) => ({
        ...b,
        requiredSample: Math.ceil((b.total * samplePct) / 100),
        avgScore: b.scored ? b.scoreSum / b.scored : null,
      }))
      .sort((a, b) => b.total - a.total);

    // Error distribution across project reviews
    const errMap = new Map<string, number>();
    for (const r of periodReviews) {
      const cat = String(r.category ?? '').trim();
      if (!cat) continue;
      errMap.set(cat, (errMap.get(cat) ?? 0) + 1);
    }
    const errTotal = [...errMap.values()].reduce((s, n) => s + n, 0);
    const errorDistribution = [...errMap.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    return {
      pendingTotal,
      pendingUnassigned,
      avgScore,
      scoredCount: scoredAll.length,
      revisionCount,
      escalateCount,
      requiredSample,
      reviewedTasksInPeriod,
      totalTasksInPeriod: periodQueue.length,
      evaluators,
      batches,
      errorDistribution,
      errTotal,
    };
  }, [queue, periodQueue, periodReviews, jobs, samplePct]);

  function openThresholdEditor() {
    setThresholdInput(String(thresholdPct));
    setSampleInput(String(samplePct));
    setQualityInput(qualityText);
    setThresholdError('');
    setEditingThresholds(true);
  }

  async function submitThresholds(e: React.FormEvent) {
    e.preventDefault();
    const thr = Number(thresholdInput);
    const smp = Number(sampleInput);
    if (!Number.isInteger(thr) || thr < 0 || thr > 100) {
      setThresholdError('Approval threshold must be a whole number between 0 and 100.');
      return;
    }
    if (!Number.isInteger(smp) || smp < 0 || smp > 100) {
      setThresholdError('Sampling target must be a whole number between 0 and 100.');
      return;
    }
    setSavingThresholds(true);
    setThresholdError('');
    const ok = await save(
      'qa_thresholds',
      {
        version: Number(d.version ?? 0),
        threshold: thr,
        sample: smp,
        quality: qualityInput.trim(),
      },
      p,
    );
    setSavingThresholds(false);
    if (ok) {
      setEditingThresholds(false);
    } else {
      setThresholdError('Unable to save thresholds. Refresh and try again.');
    }
  }

  return (
    <section className="qa-panel" aria-label="QA and performance dashboard">
      <div className="qa-panel-header">
        <div>
          <h2>QA &amp; performance</h2>
          <p className="qa-period-meta">{periodMeta.label}</p>
        </div>
        <div className="qa-header-controls">
          {canReview && (
            <div className="z-seg" role="group" aria-label="QA view mode">
              <button
                type="button"
                aria-pressed={effectiveView === 'reviewer'}
                onClick={() => setViewMode('reviewer')}
              >
                Reviewer view
              </button>
              <button
                type="button"
                aria-pressed={effectiveView === 'contributor'}
                onClick={() => setViewMode('contributor')}
              >
                Contributor view
              </button>
            </div>
          )}
          <div className="z-seg" role="group" aria-label="Reporting period">
            {([
              ['7d', '7d'],
              ['30d', '30d'],
              ['all', 'All'],
            ] as const).map(([key, lbl]) => (
              <button
                key={key}
                type="button"
                aria-pressed={period === key}
                onClick={() => setPeriod(key)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {effectiveView === 'contributor' ? (
        <div className="qa-view-grid">
          <div className="qa-kpi-grid">
            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span>Personal QA score</span>
                <Award size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">
                {myStats.avgScore != null ? `${myStats.avgScore.toFixed(1)}%` : '—'}
              </strong>
              <small>
                {myStats.avgScore != null && thresholdPct > 0 && (
                  <span className={myStats.avgScore >= thresholdPct ? 'qa-good' : 'qa-warn'}>
                    {myStats.avgScore >= thresholdPct ? 'Meets' : 'Below'} ≥{thresholdPct}% target ·{' '}
                  </span>
                )}
                n = {myStats.scoredCount} scored {myStats.scoredCount === 1 ? 'review' : 'reviews'}
              </small>
              <span className="qa-basis">Basis: Mean of recorded QA scores (0–100)</span>
            </article>

            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span className="label-with-tip">
                  Approval rate
                  <HelpTip
                    label="Approval rate"
                    text="Percentage of your submitted tasks in the reporting period that are currently approved."
                  />
                </span>
                <CheckCircle2 size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">{fmtPct(myStats.approved, myStats.submitted)}</strong>
              <small>
                {myStats.approved} / {myStats.submitted} tasks · n = {myStats.submitted} submitted
              </small>
              <span className="qa-basis">Basis: Approved ÷ submitted tasks</span>
            </article>

            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span className="label-with-tip">
                  First-pass acceptance
                  <HelpTip
                    label="First-pass acceptance"
                    text="Share of decided tasks approved without any prior revision request from QA."
                  />
                </span>
                <TrendingUp size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">{fmtPct(myStats.firstPassApproved, myStats.decidedCount)}</strong>
              <small>
                {myStats.firstPassApproved} / {myStats.decidedCount} tasks · n = {myStats.decidedCount} decided
              </small>
              <span className="qa-basis">Basis: Approved with 0 prior revision reviews ÷ decided tasks</span>
            </article>

            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span>Returned tasks</span>
                <AlertTriangle size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">{myStats.returnedList.length}</strong>
              <small>Open rework queue across all dates</small>
              <span className="qa-basis">Basis: Current tasks in Returned status</span>
            </article>
          </div>

          <article className="z-card qa-subcard">
            <div className="z-card-head z-card-head--row">
              <h3>Returned tasks &amp; rework deadlines</h3>
              <span className="z-count-pill">{myStats.returnedList.length}</span>
            </div>
            {myStats.returnedList.length > 0 ? (
              <ul className="qa-returned-list">
                {myStats.returnedList.map((item) => (
                  <li key={item.id} className="qa-returned-item">
                    <div className="qa-returned-item__main">
                      <div className="z-head-inline z-wrap">
                        <span className="z-id-chip">{item.video_id}</span>
                        <StatusBadge {...formatTaskQaStatus('RETURNED')} />
                        {item.category && <span className="qa-cat-chip">{item.category}</span>}
                      </div>
                      <p className="qa-feedback-copy">
                        {item.feedback || item.notes || 'Reviewer requested corrections. Check task notes before resubmitting.'}
                      </p>
                      <small className="qa-deadline-meta">
                        <Clock3 size={13} aria-hidden="true" />
                        {item.deadline.exact ? (
                          <span className={item.deadline.urgency === 'overdue' ? 'qa-warn' : ''}>
                            Rework deadline: {item.deadline.exact}
                            {item.deadline.remaining ? ` (${item.deadline.remaining})` : ''}
                          </span>
                        ) : (
                          <span>No rework deadline set (submit updates promptly)</span>
                        )}
                      </small>
                    </div>
                    {onEditReturnedTask && (
                      <button
                        type="button"
                        className="button primary row-action"
                        onClick={() => onEditReturnedTask(item)}
                      >
                        Open &amp; revise
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="qa-empty-note">No returned tasks waiting for rework right now.</p>
            )}
          </article>

          <div className="qa-two-col">
            <article className="z-card qa-subcard">
              <div className="z-card-head">
                <h3>Common error categories</h3>
                <p className="z-sub">n = {myStats.categorizedTotal} categorized reviews ({periodMeta.label})</p>
              </div>
              {myStats.categories.length > 0 ? (
                <ul className="qa-bar-list">
                  {myStats.categories.map((cat) => {
                    const pct = myStats.categorizedTotal ? (cat.count / myStats.categorizedTotal) * 100 : 0;
                    return (
                      <li key={cat.name}>
                        <div className="qa-bar-row-head">
                          <span>{cat.name}</span>
                          <span className="tabular">{cat.count} ({pct.toFixed(0)}%)</span>
                        </div>
                        <div className="qa-bar-track">
                          <span style={{ width: `${Math.max(4, pct)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="qa-empty-note">No categorized reviewer feedback in this period.</p>
              )}
            </article>

            <article className="z-card qa-subcard">
              <div className="z-card-head">
                <h3>Performance trends</h3>
                <p className="z-sub">Approval rate &amp; mean QA score per day ({periodMeta.label})</p>
              </div>
              {myStats.trends.length > 0 ? (
                <div className="qa-trend-grid">
                  {myStats.trends.map((b) => {
                    const appPct = b.submitted ? (b.approved / b.submitted) * 100 : null;
                    const qaAvg = b.scoreCount ? b.scoreSum / b.scoreCount : null;
                    return (
                      <div key={b.date} className="qa-trend-col">
                        <div className="qa-trend-bars">
                          <span
                            className="qa-trend-bar is-approval"
                            style={{ height: `${Math.max(4, appPct ?? 0)}%` }}
                            title={`Approval: ${appPct != null ? appPct.toFixed(0) + '%' : '—'} (n=${b.submitted})`}
                          />
                          <span
                            className="qa-trend-bar is-score"
                            style={{ height: `${Math.max(4, qaAvg ?? 0)}%` }}
                            title={`QA score: ${qaAvg != null ? qaAvg.toFixed(0) + '%' : '—'} (n=${b.scoreCount})`}
                          />
                        </div>
                        <strong className="tabular">{qaAvg != null ? `${qaAvg.toFixed(0)}%` : appPct != null ? `${appPct.toFixed(0)}%` : '—'}</strong>
                        <small>{formatManilaDate(b.date, false)}</small>
                        <small className="qa-sample-tiny tabular">n={b.submitted + b.scoreCount}</small>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="qa-empty-note">Log or complete tasks to see daily trends.</p>
              )}
            </article>
          </div>

          <article className="z-card qa-subcard">
            <div className="z-card-head z-card-head--row">
              <h3>Recent reviewer comments</h3>
              <span className="z-count-pill">{myReviews.length}</span>
            </div>
            {myReviews.length > 0 ? (
              <ul className="qa-comments-list">
                {myReviews.slice(0, 6).map((r, idx) => (
                  <li key={String(r.id ?? idx)} className="qa-comment-item">
                    <div className="qa-comment-top">
                      <span className="z-id-chip">{r.video_id}</span>
                      <StatusBadge label={String(r.decision || 'Feedback')} tone={decisionTone(r.decision)} />
                      {r.score != null && <strong className="tabular">{r.score}%</strong>}
                      {r.category && <span className="qa-cat-chip">{r.category}</span>}
                      <span className="qa-comment-date">
                        {r.name} · {formatManilaDateTime(Number(r.created))}
                      </span>
                    </div>
                    <p>{r.feedback}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="qa-empty-note">No reviewer comments recorded in this period.</p>
            )}
          </article>
        </div>
      ) : (
        <div className="qa-view-grid">
          <div className="qa-kpi-grid">
            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span>Pending review queue</span>
                <ClipboardCheck size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">{reviewerStats.pendingTotal}</strong>
              <small>{reviewerStats.pendingUnassigned} unassigned in project queue</small>
              <span className="qa-basis">Basis: All current pending submissions</span>
            </article>

            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span>Batch QA average</span>
                <Award size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">
                {reviewerStats.avgScore != null ? `${reviewerStats.avgScore.toFixed(1)}%` : '—'}
              </strong>
              <small>
                {reviewerStats.avgScore != null && thresholdPct > 0 && (
                  <span className={reviewerStats.avgScore >= thresholdPct ? 'qa-good' : 'qa-warn'}>
                    {reviewerStats.avgScore >= thresholdPct ? 'Meets' : 'Below'} ≥{thresholdPct}% ·{' '}
                  </span>
                )}
                n = {reviewerStats.scoredCount} scored reviews
              </small>
              <span className="qa-basis">Basis: Mean score across period reviews (0–100)</span>
            </article>

            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span className="label-with-tip">
                  Sampling progress
                  <HelpTip
                    label="Sampling progress"
                    text="Share of the project's required QA sample reviewed in this period. Leads set both sample % and approval quality threshold in Project Quality Thresholds below."
                  />
                </span>
                <CheckCircle2 size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">
                {fmtPct(
                  Math.min(reviewerStats.reviewedTasksInPeriod, Math.max(1, reviewerStats.requiredSample)),
                  reviewerStats.requiredSample,
                )}
              </strong>
              <small className="tabular">
                {reviewerStats.reviewedTasksInPeriod} / {reviewerStats.requiredSample} sampled ({samplePct}% of n={reviewerStats.totalTasksInPeriod})
              </small>
              <span className="qa-basis">Basis: Reviewed ÷ ceil(submitted × {samplePct}%)</span>
            </article>

            <article className="qa-kpi-card">
              <div className="qa-kpi-top">
                <span>Revisions &amp; escalations</span>
                <AlertTriangle size={16} aria-hidden="true" />
              </div>
              <strong className="tabular">
                {reviewerStats.revisionCount + reviewerStats.escalateCount}
              </strong>
              <small>
                {reviewerStats.revisionCount} revisions · {reviewerStats.escalateCount} escalations
              </small>
              <span className="qa-basis">Basis: Reviews in {periodMeta.label}</span>
            </article>
          </div>

          <article className="z-card qa-subcard qa-thresholds-card">
            <div className="z-card-head z-card-head--row">
              <div>
                <h3>Project quality thresholds</h3>
                <p className="z-sub">
                  {d.lead
                    ? 'Configure minimum approval score, sampling target, and QA criteria for this project.'
                    : 'Managed by project leads and managers.'}
                </p>
              </div>
              {d.lead && !editingThresholds && (
                <button type="button" className="button row-action" onClick={openThresholdEditor}>
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  Configure thresholds
                </button>
              )}
            </div>
            {editingThresholds && d.lead ? (
              <form className="qa-threshold-form" onSubmit={submitThresholds}>
                <div className="form-grid">
                  <label className="field">
                    Approval threshold (%)
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      required
                      value={thresholdInput}
                      onChange={(e) => setThresholdInput(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Sampling target (%)
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      required
                      value={sampleInput}
                      onChange={(e) => setSampleInput(e.target.value)}
                    />
                  </label>
                </div>
                <label className="field">
                  Quality criteria
                  <textarea
                    rows={2}
                    maxLength={12000}
                    value={qualityInput}
                    onChange={(e) => setQualityInput(e.target.value)}
                    placeholder="Summarize what reviewers should verify before approving…"
                  />
                </label>
                {thresholdError && (
                  <p className="field-error" role="alert">
                    {thresholdError}
                  </p>
                )}
                <div className="heading-actions">
                  <button type="submit" className="button primary" disabled={savingThresholds}>
                    {savingThresholds ? 'Saving…' : 'Save thresholds'}
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={savingThresholds}
                    onClick={() => setEditingThresholds(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="qa-threshold-summary">
                <span className="qa-threshold-pill tabular">Approval threshold: <strong>{thresholdPct}%</strong></span>
                <span className="qa-threshold-pill tabular">Sampling target: <strong>{samplePct}%</strong></span>
                {qualityText && <p className="qa-criteria-copy">{qualityText}</p>}
              </div>
            )}
          </article>

          <div className="qa-two-col">
            <article className="z-card qa-subcard">
              <div className="z-card-head">
                <h3>Evaluator performance</h3>
                <p className="z-sub">n = {periodReviews.length} reviews ({periodMeta.label})</p>
              </div>
              {reviewerStats.evaluators.length > 0 ? (
                <div className="table-scroll">
                  <table className="qa-compact-table" aria-label="Evaluator performance">
                    <thead>
                      <tr>
                        <th scope="col">Reviewer</th>
                        <th scope="col">Reviews</th>
                        <th scope="col">Avg score</th>
                        <th scope="col">Approval rate</th>
                        <th scope="col">Rev / Esc</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reviewerStats.evaluators.map((ev) => (
                        <tr key={ev.id}>
                          <td><b>{ev.name}</b></td>
                          <td className="tabular">{ev.total}</td>
                          <td className="tabular">
                            {ev.scored ? `${(ev.scoreSum / ev.scored).toFixed(1)}%` : '—'}
                            <small className="cell-sub">n={ev.scored}</small>
                          </td>
                          <td className="tabular">
                            {fmtPct(ev.approved, ev.total)}
                            <small className="cell-sub">{ev.approved}/{ev.total} approved</small>
                          </td>
                          <td className="tabular">
                            {ev.revisions} / {ev.escalations}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="qa-empty-note">No reviewer activity in this reporting period.</p>
              )}
            </article>

            <article className="z-card qa-subcard">
              <div className="z-card-head z-card-head--row">
                <div>
                  <h3>Error distribution</h3>
                  <p className="z-sub">Click a category to filter submissions (n = {reviewerStats.errTotal} categorized)</p>
                </div>
                {activeCategory && (
                  <button type="button" className="button row-action" onClick={() => onFilterCategory('')}>
                    Clear: {activeCategory}
                  </button>
                )}
              </div>
              {reviewerStats.errorDistribution.length > 0 ? (
                <ul className="qa-bar-list">
                  {reviewerStats.errorDistribution.map((err) => {
                    const pct = reviewerStats.errTotal ? (err.count / reviewerStats.errTotal) * 100 : 0;
                    const isSelected = activeCategory === err.name;
                    return (
                      <li key={err.name}>
                        <button
                          type="button"
                          className={`qa-bar-btn${isSelected ? ' is-selected' : ''}`}
                          aria-pressed={isSelected}
                          onClick={() => onFilterCategory(isSelected ? '' : err.name)}
                        >
                          <div className="qa-bar-row-head">
                            <span>{err.name}</span>
                            <span className="tabular">{err.count} ({pct.toFixed(0)}%)</span>
                          </div>
                          <div className="qa-bar-track">
                            <span style={{ width: `${Math.max(4, pct)}%` }} />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="qa-empty-note">No categorized errors recorded in this period.</p>
              )}
            </article>
          </div>

          <article className="z-card qa-subcard">
            <div className="z-card-head">
              <h3>Batch quality &amp; sampling progress</h3>
              <p className="z-sub">Grouped by allocated batch label · Target sample: {samplePct}%</p>
            </div>
            {reviewerStats.batches.length > 0 ? (
              <div className="table-scroll">
                <table className="qa-compact-table" aria-label="Batch quality and sampling progress">
                  <thead>
                    <tr>
                      <th scope="col">Batch</th>
                      <th scope="col">Submitted</th>
                      <th scope="col">Sampling progress</th>
                      <th scope="col">Approval rate</th>
                      <th scope="col">Avg score vs target</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviewerStats.batches.map((b) => {
                      const sampPctVal = b.requiredSample
                        ? Math.min(100, (b.reviewed / b.requiredSample) * 100)
                        : 100;
                      const meets = b.avgScore != null && b.avgScore >= thresholdPct;
                      return (
                        <tr key={b.name}>
                          <td><b>{b.name}</b></td>
                          <td className="tabular">{b.total}</td>
                          <td>
                            <div className="qa-inline-prog">
                              <div className="qa-bar-track">
                                <span style={{ width: `${sampPctVal}%` }} />
                              </div>
                              <small className="tabular">
                                {b.reviewed} / {b.requiredSample} ({sampPctVal.toFixed(0)}%)
                              </small>
                            </div>
                          </td>
                          <td className="tabular">
                            {fmtPct(b.approved, b.total)}
                            <small className="cell-sub">{b.approved}/{b.total} tasks</small>
                          </td>
                          <td>
                            {b.avgScore != null ? (
                              <StatusBadge
                                label={`${b.avgScore.toFixed(1)}%${thresholdPct > 0 ? (meets ? ' · Pass' : ' · Below') : ''}`}
                                tone={meets || thresholdPct === 0 ? 'approved' : 'returned'}
                              />
                            ) : (
                              <span className="z-muted">No scores (n=0)</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="qa-empty-note">No batch submissions found in this period.</p>
            )}
          </article>
        </div>
      )}
    </section>
  );
}
