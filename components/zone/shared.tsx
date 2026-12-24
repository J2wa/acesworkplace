import { useMemo, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Inbox,
  CheckCircle2,
  Clock,
  AlertCircle,
  ClipboardList,
  Bell,
  Users,
  Layers,
  CalendarDays,
  Sparkles,
  TrendingUp,
  Wallet,
  Award,
  Activity,
  FileCheck2,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
} from 'lucide-react';
import { csv, day, addDays } from '@/lib/core.mjs';
import type { Row } from '@/lib/workspace-row';
export type { Row };
export type Props = {
  d: Row;
  p: string;
  save: (action: string, payload: Row, scope?: string) => Promise<boolean>;
  refresh: () => void;
};
export type Tone = 'blue' | 'amber' | 'red' | 'green' | 'violet' | 'neutral';
export type KpiItem = {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  icon?: ReactNode;
};

export async function api(p: string, action: string, data: unknown) {
  const response = await fetch('/api/zone?' + new URLSearchParams({ project: p, action }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Unable to save');
  return result;
}

export function download(name: string, body: BlobPart) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const HUMAN_HEADERS: Record<string, string> = {
  video_id: 'Task ID',
  owner_name: 'Assignee',
  sheet_tab: 'Sheets tab',
  change_note: 'Change note',
  name: 'Name',
  label: 'Task ID',
  current: 'Stage',
  created: 'Date',
  ack: 'Acknowledged',
  seen: 'Read',
  revision: 'Rev',
  size: 'Members',
  managers: 'Manager',
  latest: 'Latest update',
  approval: 'Approval rate',
  rejection: 'Rejection rate',
  revision_rate: 'Revision rate',
  quality: 'Quality',
  pending: 'Pending QA',
  unsigned: 'Contract',
  code: 'Employee ID',
  start: 'Start date',
  due: 'Due date',
  fields: 'Details',
  review: 'Action',
  action: 'Action',
  select: '',
  photo: '',
};

export function humanHeader(key: string) {
  if (key in HUMAN_HEADERS) return HUMAN_HEADERS[key];
  return key.replaceAll('_', ' ');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function shortDate(iso?: string | null, withYear = false) {
  if (!iso || typeof iso !== 'string') return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const mon = MONTHS[Number(m[2]) - 1] || m[2];
  const d = Number(m[3]);
  return withYear ? `${mon} ${d}, ${m[1]}` : `${mon} ${d}`;
}

export function greeting() {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    hour12: false,
  }).format(new Date());
  const h = Number(hourStr);
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function manilaLongDate() {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
    .format(new Date())
    .toUpperCase();
  return `${formatted} · MANILA`;
}

export function format(ms: number) {
  return ms
    ? new Date(ms).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';
}

export function formatRange(from: string, to: string) {
  if (!from || !to) return '';
  if (from === to) return shortDate(from, true);
  if (from.slice(0, 4) === to.slice(0, 4)) {
    return `${shortDate(from)} – ${shortDate(to, true)}`;
  }
  return `${shortDate(from, true)} – ${shortDate(to, true)}`;
}

export function statusTone(raw?: string | null): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return 'neutral';
  if (['active', 'approved', 'completed', 'up to date', 'paid', 'approve'].includes(s)) return 'success';
  if (
    [
      'pending',
      'pending qa',
      'qa review',
      'awaiting review',
      'on hold',
      'paused',
      'onboarding',
      'training',
      'under review',
    ].includes(s)
  )
    return 'warning';
  if (
    [
      'returned',
      'revision required',
      'revision',
      'failed',
      'overdue',
      'past deadline',
      'urgent',
      'inactive',
      'escalate',
    ].includes(s)
  )
    return 'danger';
  if (['in progress', 'submitted', 'assigned', 'high', 'feedback'].includes(s)) return 'info';
  return 'neutral';
}

export function prettyStatus(raw?: string | null) {
  const s = String(raw ?? '').trim();
  if (!s) return '—';
  const upper = s.toUpperCase();
  if (upper === 'SKIPPED (NO CHANGES)') return 'Skipped';
  if (upper === 'PENDING') return 'Pending';
  if (upper === 'APPROVED') return 'Approved';
  if (upper === 'RETURNED') return 'Returned';
  if (upper === 'FAILED') return 'Failed';
  if (upper === 'PAID') return 'Paid';
  if (upper === 'ACTIVE') return 'Active';
  if (upper === 'INACTIVE') return 'Inactive';
  if (upper === 'ARCHIVED') return 'Archived';
  return s;
}

export function StatusPill({ status, className = '' }: { status?: string | null; className?: string }) {
  if (!status) return <span className="z-muted">—</span>;
  const tone = statusTone(status);
  return (
    <span className={`z-pill z-pill--${tone}${className ? ' ' + className : ''}`}>
      <i aria-hidden="true" />
      {prettyStatus(status)}
    </span>
  );
}

const AVATAR_TONES = [
  ['#dbeafe', '#1d4ed8'],
  ['#e0e7ff', '#4338ca'],
  ['#ccfbf1', '#0f766e'],
  ['#fef3c7', '#b45309'],
  ['#fce7f3', '#be185d'],
  ['#dcfce7', '#15803d'],
  ['#f3e8ff', '#7e22ce'],
];

function hashString(input: string) {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function initials(name?: string | null) {
  const parts = String(name || '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({
  name,
  photo,
  size = 'sm',
}: {
  name?: string | null;
  photo?: string | null;
  size?: 'xs' | 'sm' | 'md';
}) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const label = String(name || '?');
  const [bg, fg] = AVATAR_TONES[hashString(label) % AVATAR_TONES.length];
  if (photo && failedPhoto !== photo) {
    return (
      <span
        className={`z-avatar z-avatar--${size}`}
        title={label}
        aria-label={label}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="z-avatar-img"
          src={photo}
          alt={label}
          onError={() => setFailedPhoto(photo)}
        />
      </span>
    );
  }
  return (
    <span
      className={`z-avatar z-avatar--${size}`}
      title={label}
      aria-label={label}
      style={{ background: bg, color: fg }}
    >
      {initials(label)}
    </span>
  );
}

export function AvatarStack({
  people,
  total,
  max = 4,
}: {
  people: Array<{ id?: string; name: string; photo?: string | null }>;
  total?: number;
  max?: number;
}) {
  const shown = people.slice(0, max);
  const count = total ?? people.length;
  const extra = Math.max(0, count - shown.length);
  if (!shown.length && !count) return null;
  return (
    <div className="z-avatar-stack" aria-label={`${count} members`}>
      {shown.map((person, i) => (
        <Avatar key={person.id || person.name + i} name={person.name} photo={person.photo} size="xs" />
      ))}
      {extra > 0 && <span className="z-avatar-more">+{extra}</span>}
    </div>
  );
}

export function DateTile({
  date,
  tone = 'blue',
}: {
  date?: string | null;
  tone?: 'red' | 'blue' | 'amber' | 'neutral';
}) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  const mon = m ? (MONTHS[Number(m[2]) - 1] || m[2]).toUpperCase() : '—';
  const d = m ? String(Number(m[3])) : '—';
  return (
    <span className={`z-date-tile z-date-tile--${tone}`} aria-hidden="true">
      <small>{mon}</small>
      <strong>{d}</strong>
    </span>
  );
}

export function FilterChips({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: string; label: string; count?: number; tone?: string }>;
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <div className="z-chips" role="group" aria-label={label}>
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value || '__all'}
            type="button"
            aria-pressed={active}
            className={`z-chip${active ? ' z-chip--active' : ''}${opt.tone ? ' z-chip--' + opt.tone : ''}`}
            onClick={() => onChange(opt.value)}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && <b>{opt.count}</b>}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
  compact = false,
}: {
  icon?: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`z-empty${compact ? ' z-empty--compact' : ''}`}>
      <div className="z-empty-icon">{icon || <Inbox size={20} />}</div>
      <h3>{title}</h3>
      {hint && <p>{hint}</p>}
      {action && <div className="z-empty-action">{action}</div>}
    </div>
  );
}

export function KpiCard({ label, value, hint, tone = 'blue', icon }: KpiItem) {
  return (
    <div className="z-kpi-card">
      <div className="z-kpi-top">
        <span className="z-kpi-label">{label}</span>
        {icon && (
          <span className={`z-kpi-icon z-kpi-icon--${tone}`} aria-hidden="true">
            {icon}
          </span>
        )}
      </div>
      <strong className="z-kpi-val">{value}</strong>
      {hint !== undefined && hint !== null && hint !== '' && <span className="z-kpi-hint">{hint}</span>}
    </div>
  );
}

function inferKpiMeta(label: string): { tone: Tone; icon: ReactNode } {
  const k = label.toLowerCase();
  if (k.includes('pending') || k.includes('awaiting')) return { tone: 'amber', icon: <Clock size={16} /> };
  if (k.includes('revision') || k.includes('overdue') || k.includes('no active'))
    return { tone: 'red', icon: <AlertCircle size={16} /> };
  if (k.includes('approved') || k.includes('paid') || k.includes('profit'))
    return { tone: 'green', icon: <CheckCircle2 size={16} /> };
  if (k.includes('unread') || k.includes('notice')) return { tone: 'violet', icon: <Bell size={16} /> };
  if (k.includes('staff') || k.includes('member')) return { tone: 'blue', icon: <Users size={16} /> };
  if (k.includes('project') || k.includes('upcoming')) return { tone: 'violet', icon: <Layers size={16} /> };
  if (k.includes('target') || k.includes('progress') || k.includes('utilization'))
    return { tone: 'blue', icon: <TrendingUp size={16} /> };
  if (k.includes('payable') || k.includes('revenue')) return { tone: 'green', icon: <Wallet size={16} /> };
  if (k.includes('qa') || k.includes('quality')) return { tone: 'amber', icon: <Award size={16} /> };
  if (k.includes('submitted')) return { tone: 'blue', icon: <FileCheck2 size={16} /> };
  if (k.includes('assignment')) return { tone: 'blue', icon: <ClipboardList size={16} /> };
  return { tone: 'neutral', icon: <Activity size={16} /> };
}

export function Stats({ values, items, className = '' }: { values?: Row; items?: KpiItem[]; className?: string }) {
  const list: KpiItem[] = items
    ? items
    : Object.entries(values || {}).map(([label, value]) => {
        const meta = inferKpiMeta(label);
        return { label, value, ...meta };
      });
  return (
    <div className={`z-kpi-grid${className ? ' ' + className : ''}`}>
      {list.map((item) => (
        <KpiCard key={item.label} {...item} />
      ))}
    </div>
  );
}

const COVER_PALETTES = [
  'linear-gradient(125deg, #0a3594 0%, #2563eb 58%, #60a5fa 100%)',
  'linear-gradient(125deg, #0f766e 0%, #14b8a6 62%, #5eead4 100%)',
  'linear-gradient(125deg, #4c1d95 0%, #7c3aed 60%, #a78bfa 100%)',
  'linear-gradient(125deg, #b45309 0%, #f59e0b 65%, #fcd34d 100%)',
  'linear-gradient(125deg, #9f1239 0%, #e11d48 60%, #fb7185 100%)',
  'linear-gradient(125deg, #312e81 0%, #4f46e5 60%, #818cf8 100%)',
];

export function projectGradient(x: { id?: string; color?: string | null }) {
  if (x.color && /^#[0-9a-f]{3,8}$/i.test(x.color)) {
    return `radial-gradient(circle at 88% 15%, rgba(255,255,255,.28), transparent 52%), linear-gradient(125deg, ${x.color} 0%, ${x.color}cc 100%)`;
  }
  return COVER_PALETTES[hashString(String(x.id || 'project')) % COVER_PALETTES.length];
}

export function ProgressRing({
  percent,
  size = 48,
  tone = 'blue',
}: {
  percent: number | null;
  size?: number;
  tone?: 'blue' | 'green' | 'amber' | 'red';
}) {
  const stroke = 5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const val = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const offset = c - (val / 100) * c;
  return (
    <div
      className={`z-ring z-ring--${tone}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={percent === null ? 'No target set' : `${percent}% complete`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle className="z-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle
          className="z-ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span>{percent === null ? '—' : `${percent}%`}</span>
    </div>
  );
}

export function MiniMonth({
  events,
  selectedDate,
  onSelectDate,
  month: controlledMonth,
  onMonthChange,
}: {
  events: Array<{ date: string; kind: string }>;
  selectedDate?: string;
  onSelectDate?: (date: string) => void;
  month?: string;
  onMonthChange?: (month: string) => void;
}) {
  const today = day();
  const initialMonth = (selectedDate || today).slice(0, 7);
  const [localMonth, setLocalMonth] = useState(initialMonth);
  const month = controlledMonth ?? localMonth;
  const [yearNum, monthNum] = month.split('-').map(Number);

  const eventMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const ev of events) {
      if (!ev.date) continue;
      const key = ev.date.slice(0, 10);
      const set = map.get(key) || new Set<string>();
      const k = ev.kind.toLowerCase();
      set.add(k.includes('holiday') ? 'red' : k.includes('deadline') || k.includes('due') ? 'amber' : 'blue');
      map.set(key, set);
    }
    return map;
  }, [events]);

  function shiftMonth(delta: number) {
    const d = new Date(Date.UTC(yearNum, monthNum - 1 + delta, 1));
    const next = d.toISOString().slice(0, 7);
    if (onMonthChange) onMonthChange(next);
    if (controlledMonth === undefined) setLocalMonth(next);
  }

  const firstDay = `${month}-01`;
  const firstDow = (new Date(firstDay + 'T00:00:00Z').getUTCDay() + 6) % 7; // Mon=0..Sun=6
  const daysInMonth = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
  const cells: Array<string | null> = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);

  const monthTitle = `${MONTHS[monthNum - 1] || month} ${yearNum}`;

  return (
    <div className="z-cal" aria-label={`Calendar for ${monthTitle}`}>
      <div className="z-cal-head">
        <button type="button" className="z-cal-nav" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
          <ChevronLeft size={15} />
        </button>
        <strong>{monthTitle}</strong>
        <button type="button" className="z-cal-nav" aria-label="Next month" onClick={() => shiftMonth(1)}>
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="z-cal-grid z-cal-dow" aria-hidden="true">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="z-cal-grid">
        {cells.map((iso, idx) => {
          if (!iso) return <span key={'empty-' + idx} className="z-cal-empty" />;
          const dots = eventMap.get(iso);
          const isToday = iso === today;
          const isSelected = selectedDate === iso;
          const num = Number(iso.slice(8, 10));
          return (
            <button
              key={iso}
              type="button"
              className={`z-cal-cell${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`}
              aria-label={`${shortDate(iso, true)}${dots ? ` (${dots.size} event type${dots.size > 1 ? 's' : ''})` : ''}`}
              aria-pressed={isSelected}
              onClick={() => onSelectDate?.(iso)}
            >
              <span>{num}</span>
              {dots && (
                <i className="z-cal-dots" aria-hidden="true">
                  {Array.from(dots)
                    .slice(0, 3)
                    .map((tone) => (
                      <em key={tone} className={`z-cal-dot z-cal-dot--${tone}`} />
                    ))}
                </i>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export type ChartPoint = {
  date: string;
  label: string;
  submitted: number;
  approved: number;
  pending: number;
  revised: number;
  failed: number;
};

export function BarChart({
  series,
  onSelect,
}: {
  series: ChartPoint[];
  onSelect: (date: string) => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!series.length) {
    return (
      <EmptyState
        compact
        icon={<CalendarDays size={20} />}
        title="No production activity in this range"
        hint="Try widening the date range or clearing filters."
      />
    );
  }

  const maxTotal = Math.max(
    ...series.map((p) => Math.max(p.submitted, p.approved + p.pending + p.revised + p.failed)),
    1,
  );
  const niceMax = Math.max(4, Math.ceil(maxTotal / 4) * 4);
  const W = 720;
  const H = 220;
  const padL = 34;
  const padR = 14;
  const padT = 14;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const step = plotW / series.length;
  const barW = Math.max(6, Math.min(34, step * 0.66));
  const labelStep = Math.max(1, Math.ceil(series.length / 8));
  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="z-svg-chart-wrap" onMouseLeave={() => setHoverIdx(null)}>
      <div className="z-chart-legend" aria-label="Chart legend">
        <span>
          <i className="is-approved" />
          Approved
        </span>
        <span>
          <i className="is-pending" />
          Pending
        </span>
        <span>
          <i className="is-revised" />
          Revised / Failed
        </span>
        <span>
          <i className="is-other" />
          Other
        </span>
      </div>
      <div className="z-svg-chart-stage">
        <svg
          className="z-svg-chart"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Stacked bar chart of submissions over time"
        >
          {ticks.map((t) => {
            const y = padT + plotH * (1 - t);
            const val = Math.round(niceMax * t);
            return (
              <g key={t}>
                <line className="z-chart-grid" x1={padL} y1={y} x2={W - padR} y2={y} />
                <text className="z-chart-axis" x={padL - 8} y={y + 4} textAnchor="end">
                  {val}
                </text>
              </g>
            );
          })}
          {series.map((pt, i) => {
            const cx = padL + step * i + step / 2;
            const x = cx - barW / 2;
            const approved = Math.max(0, pt.approved);
            const pending = Math.max(0, pt.pending);
            const issues = Math.max(0, pt.revised + pt.failed);
            const other = Math.max(0, pt.submitted - approved - pending - issues);
            const segs = [
              { key: 'approved', val: approved, cls: 'is-approved' },
              { key: 'pending', val: pending, cls: 'is-pending' },
              { key: 'issues', val: issues, cls: 'is-revised' },
              { key: 'other', val: other, cls: 'is-other' },
            ].filter((s) => s.val > 0);
            let cursor = padT + plotH;
            const showLabel = i % labelStep === 0 || i === series.length - 1;
            return (
              <g
                key={pt.date}
                className={`z-chart-col${hoverIdx === i ? ' is-active' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={`${pt.label}: ${pt.submitted} submitted, ${pt.approved} approved, ${pt.pending} pending`}
                onMouseEnter={() => setHoverIdx(i)}
                onFocus={() => setHoverIdx(i)}
                onClick={() => onSelect(pt.date)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(pt.date);
                  }
                }}
              >
                <rect
                  className="z-chart-hit"
                  x={padL + step * i}
                  y={padT}
                  width={step}
                  height={plotH}
                />
                {segs.map((s) => {
                  const h = Math.max(2, (s.val / niceMax) * plotH);
                  cursor -= h;
                  return (
                    <rect
                      key={s.key}
                      className={`z-chart-bar ${s.cls}`}
                      x={x}
                      y={cursor}
                      width={barW}
                      height={h}
                      rx={2}
                    />
                  );
                })}
                {showLabel && (
                  <text className="z-chart-axis" x={cx} y={H - 8} textAnchor="middle">
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {hovered && (
          <div className="z-chart-tooltip" role="tooltip">
            <strong>{hovered.label}</strong>
            <div>
              <i className="is-other" />
              Submitted <b>{hovered.submitted}</b>
            </div>
            <div>
              <i className="is-approved" />
              Approved <b>{hovered.approved}</b>
            </div>
            <div>
              <i className="is-pending" />
              Pending <b>{hovered.pending}</b>
            </div>
            <div>
              <i className="is-revised" />
              Revised/Failed <b>{hovered.revised + hovered.failed}</b>
            </div>
            <small>Click bar to zoom</small>
          </div>
        )}
      </div>
    </div>
  );
}

const AUTO_PILL_COLS = new Set(['status', 'current', 'health', 'decision', 'contract', 'priority']);

function primitiveVal(row: Row, key: string): string {
  const raw = row['_' + key] !== undefined ? row['_' + key] : row[key];
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return '';
}

export function Table({
  rows,
  columns,
  exportName,
  render,
  emptyTitle = 'No matching records',
  emptyHint = 'Adjust your filters or add a new entry to see records here.',
  emptyAction,
  rowKey,
  selectedIds,
  onToggleRow,
  onToggleAll,
  canSelect,
  pageSize = 25,
  compact = false,
}: {
  rows: Row[];
  columns: string[];
  exportName?: string;
  render?: Record<string, (row: Row) => ReactNode>;
  emptyTitle?: string;
  emptyHint?: string;
  emptyAction?: ReactNode;
  rowKey?: (row: Row, idx: number) => string;
  selectedIds?: string[];
  onToggleRow?: (id: string) => void;
  onToggleAll?: (ids: string[]) => void;
  canSelect?: (row: Row) => boolean;
  pageSize?: number;
  compact?: boolean;
}) {
  const [sort, setSort] = useState(''),
    [dir, setDir] = useState(1),
    [offset, setOffset] = useState(0);

  const ordered = sort
    ? [...rows].sort((a, b) =>
        dir *
        primitiveVal(a, sort).localeCompare(primitiveVal(b, sort), undefined, {
          numeric: true,
        }),
      )
    : rows;

  const start = offset < rows.length ? offset : 0;
  const pageRows = ordered.slice(start, start + pageSize);
  const selectable = !!onToggleRow && !!rowKey && !!selectedIds;
  const pageSelectableIds = selectable
    ? pageRows
        .filter((r) => !canSelect || canSelect(r))
        .map((r, i) => rowKey(r, start + i))
    : [];
  const allPageSelected =
    selectable && pageSelectableIds.length > 0 && pageSelectableIds.every((id) => selectedIds.includes(id));

  if (!rows.length) {
    return (
      <EmptyState
        compact={compact}
        title={emptyTitle}
        hint={emptyHint}
        action={emptyAction}
      />
    );
  }

  return (
    <>
      <div className="z-scroll z-table-wrap">
        <table className={`z-table${compact ? ' z-table--compact' : ''}`}>
          <thead>
            <tr>
              {selectable && (
                <th className="z-col-check">
                  <input
                    type="checkbox"
                    aria-label="Select all eligible rows on this page"
                    disabled={!pageSelectableIds.length}
                    checked={allPageSelected}
                    onChange={() =>
                      onToggleAll?.(
                        allPageSelected
                          ? selectedIds.filter((id) => !pageSelectableIds.includes(id))
                          : Array.from(new Set([...selectedIds, ...pageSelectableIds])),
                      )
                    }
                  />
                </th>
              )}
              {columns.map((k) => {
                const label = humanHeader(k);
                const nonSortable = k === 'select' || k === 'photo' || k === 'action' || k === 'review';
                return (
                  <th key={k} className={k === 'select' || k === 'photo' ? 'z-col-icon' : undefined}>
                    {nonSortable || !label ? (
                      <span className="sr-only">{label || k}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDir(sort === k ? -dir : 1);
                          setSort(k);
                        }}
                      >
                        <span>{label}</span>
                        {sort === k ? (
                          dir > 0 ? (
                            <ArrowUp size={12} />
                          ) : (
                            <ArrowDown size={12} />
                          )
                        ) : (
                          <ArrowUpDown size={11} className="z-sort-idle" />
                        )}
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((r, i) => {
              const id = rowKey ? rowKey(r, start + i) : String(start + i);
              const isSelected = selectable && selectedIds.includes(id);
              const eligible = !canSelect || canSelect(r);
              return (
                <tr key={id} className={isSelected ? 'is-selected' : undefined}>
                  {selectable && (
                    <td className="z-col-check">
                      <input
                        type="checkbox"
                        aria-label={`Select row ${primitiveVal(r, 'video_id') || primitiveVal(r, 'name') || id}`}
                        disabled={!eligible && !isSelected}
                        checked={isSelected}
                        onChange={() => onToggleRow(id)}
                      />
                    </td>
                  )}
                  {columns.map((k) => {
                    const custom = render?.[k];
                    const val = r[k];
                    let content: ReactNode;
                    if (custom) {
                      content = custom(r);
                    } else if (AUTO_PILL_COLS.has(k) && typeof val === 'string' && val.trim()) {
                      content = <StatusPill status={val} />;
                    } else {
                      content = val ?? '—';
                    }
                    return (
                      <td key={k} className={k === 'select' || k === 'photo' ? 'z-col-icon' : undefined}>
                        {content}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(rows.length > pageSize || exportName) && (
        <div className="z-table-foot">
          <span className="z-table-count">
            Showing {start + 1}–{Math.min(start + pageSize, rows.length)} of {rows.length}
          </span>
          <div className="z-table-foot-actions">
            {rows.length > pageSize && (
              <div className="z-pager">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={!start}
                  onClick={() => setOffset(Math.max(0, start - pageSize))}
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={start + pageSize >= rows.length}
                  onClick={() => setOffset(start + pageSize)}
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            )}
            {exportName && (
              <button
                type="button"
                className="z-btn-subtle"
                onClick={() =>
                  download(
                    exportName + '.csv',
                    csv([
                      columns.map((k) => humanHeader(k) || k),
                      ...ordered.map((r) => columns.map((k) => primitiveVal(r, k))),
                    ]),
                  )
                }
              >
                <Download size={14} />
                Export CSV
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function Fields({
  keys,
  value = {},
  areas = [],
}: {
  keys: string[];
  value?: Row;
  areas?: string[];
}) {
  return (
    <div className="z-grid">
      {keys.map((k) => (
        <label key={k}>
          {k.replaceAll('_', ' ')}
          {areas.includes(k) ? (
            <textarea rows={4} name={k} defaultValue={value[k] || ''} />
          ) : (
            <input
              type={
                ['start', 'due'].includes(k)
                  ? 'date'
                  : ['target', 'weekly', 'daily', 'threshold', 'sample', 'score'].includes(k)
                    ? 'number'
                    : ['cover', 'photo', 'work', 'assistant', 'link'].includes(k)
                      ? 'url'
                      : 'text'
              }
              min={0}
              max={['sample', 'score', 'threshold'].includes(k) ? 100 : undefined}
              name={k}
              defaultValue={value[k] ?? ''}
            />
          )}
        </label>
      ))}
    </div>
  );
}

export const fields = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form)) as Record<string, string>;

export function toggle(list: string[], key: string) {
  return list.includes(key) ? list.filter((x) => x !== key) : [...list, key];
}

export function Select({
  people,
  name = 'owner',
  label = 'Assign to',
}: {
  people: Row[];
  name?: string;
  label?: string;
}) {
  return (
    <label>
      {label}
      <select name={name}>
        <option value="">Unassigned</option>
        {people.map((x: Row) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export const path = (p: string, tab = 'overview') =>
  '/projects/' + encodeURIComponent(p) + (tab === 'overview' ? '' : '/' + tab);

export function jump(page: string) {
  return page === 'Overview'
    ? '/'
    : page === 'Projects'
      ? '/projects'
      : '/work/' + encodeURIComponent(page);
}

export const phase = (x: Row) =>
  x.status === 'archived' ? 'Archived' : x.phase === 'Archived' ? 'Active' : x.phase || 'Active';

export function progress(x: Row) {
  const target = x.target || x.hourly_target;
  const units = x.target ? x.approved : x.hours;
  return { target, units, percent: target ? Math.min(100, Math.floor((100 * units) / target)) : null };
}

export { Sparkles, addDays };
