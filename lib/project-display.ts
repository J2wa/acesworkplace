export type ProjectCategoryKind = 'audio' | 'video' | 'image' | 'text' | 'specialist' | 'general';

export function getProjectCategoryKind(
  category?: string | null,
  name?: string | null,
): ProjectCategoryKind {
  const text = `${category || ''} ${name || ''}`.toLowerCase();
  if (/audio|speech|voice|mos|cmos|music|transcri|podcast|acoustic/.test(text)) return 'audio';
  if (/video|egocentric|camera|clip|frame|motion/.test(text)) return 'video';
  if (/image|photo|vision|ocr|bounding|segment|label/.test(text)) return 'image';
  if (/text|llm|rlhf|translat|localiz|prompt|writing|editorial|nlp/.test(text)) return 'text';
  if (/specialist|medical|legal|finance|code|coding|math|qa|audit|security|research/.test(text)) {
    return 'specialist';
  }
  return 'general';
}

export function normalizeProjectStatus(status?: string | null, phase?: string | null): string {
  const raw = String(phase || status || 'Active').trim();
  const lower = raw.toLowerCase();
  if (lower === 'active') return 'Active';
  if (lower === 'paused') return 'Paused';
  if (lower === 'on hold' || lower === 'hold') return 'On Hold';
  if (lower === 'onboarding') return 'Onboarding';
  if (lower === 'training') return 'Training';
  if (lower === 'under review' || lower === 'review') return 'Under Review';
  if (lower === 'completed' || lower === 'done') return 'Completed';
  if (lower === 'archived' || lower === 'closed') return 'Archived';
  if (lower === 'draft') return 'Draft';
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Active';
}

export function projectStatusTone(label: string): 'ok' | 'warn' | 'muted' | 'info' {
  const lower = label.toLowerCase();
  if (lower === 'active') return 'ok';
  if (lower === 'paused' || lower === 'on hold' || lower === 'under review') return 'warn';
  if (lower === 'onboarding' || lower === 'training') return 'info';
  return 'muted';
}

export type ProjectProgressInput = {
  pay_basis?: string | null;
  hourly_target?: number | string | null;
  task_target?: number | string | null;
  target?: number | string | null;
  approved?: number | string | null;
  pending?: number | string | null;
  returned?: number | string | null;
  hours?: number | string | null;
  submitted_total?: number | string | null;
};

export type ProjectProgress = {
  label: string;
  shortPct: string;
  percent: number | null;
  barValue: number;
  barMax: number;
  ariaLabel: string;
};

const formatCount = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ''));

export function computeProjectProgress(p: ProjectProgressInput): ProjectProgress {
  const basis = String(p.pay_basis || '').toUpperCase();
  const hourlyTarget = Number(p.hourly_target ?? 0) || 0;
  const taskTarget = Number(p.task_target ?? p.target ?? 0) || 0;
  const approved = Math.max(0, Number(p.approved ?? 0) || 0);
  const pending = Math.max(0, Number(p.pending ?? 0) || 0);
  const returned = Math.max(0, Number(p.returned ?? 0) || 0);
  const hours = Math.max(0, Number(p.hours ?? 0) || 0);
  const submitted = Math.max(0, Number(p.submitted_total ?? approved + pending + returned) || 0);

  if (basis !== 'TASK' && hourlyTarget > 0) {
    const pct = Math.min(100, Math.round((hours / hourlyTarget) * 100));
    const label = `${formatCount(Number(hours.toFixed(1)))} / ${formatCount(hourlyTarget)} hrs`;
    return {
      label,
      shortPct: `${pct}%`,
      percent: pct,
      barValue: Math.min(hours, hourlyTarget),
      barMax: hourlyTarget,
      ariaLabel: `Hours logged: ${label} (${pct}%)`,
    };
  }

  if (taskTarget > 0) {
    const pct = Math.min(100, Math.round((approved / taskTarget) * 100));
    const label = `${approved} / ${taskTarget} approved`;
    return {
      label,
      shortPct: `${pct}%`,
      percent: pct,
      barValue: Math.min(approved, taskTarget),
      barMax: taskTarget,
      ariaLabel: `Task target progress: ${label} (${pct}%)`,
    };
  }

  if (basis !== 'TASK' && hours > 0) {
    const label = `${formatCount(Number(hours.toFixed(1)))} hrs logged`;
    return {
      label,
      shortPct: 'No target set',
      percent: null,
      barValue: 0,
      barMax: 1,
      ariaLabel: `${label} (no target set)`,
    };
  }

  if (submitted > 0 || approved > 0 || pending > 0 || returned > 0) {
    const label = submitted > 0 ? `${submitted} ${submitted === 1 ? 'task' : 'tasks'} logged` : `${approved} approved`;
    return {
      label,
      shortPct: 'No target set',
      percent: null,
      barValue: approved,
      barMax: Math.max(1, approved + pending + returned),
      ariaLabel: `${approved} approved, ${pending} pending, ${returned} returned (no target set)`,
    };
  }

  return {
    label: '0 submitted',
    shortPct: 'No target set',
    percent: null,
    barValue: 0,
    barMax: 1,
    ariaLabel: '0 tasks submitted (no target set)',
  };
}

export type DeadlineInfo = {
  exact: string;
  remaining: string;
  urgency: 'overdue' | 'soon' | 'normal' | 'none';
  timestamp: number | null;
};

const PHT_DATE_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const PHT_DATE_ONLY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export function formatDeadlinePht(due?: string | number | null, now = Date.now()): DeadlineInfo {
  if (due == null || due === '') {
    return { exact: '', remaining: '', urgency: 'none', timestamp: null };
  }
  let ms: number | null = null;
  let isDateOnly = false;
  if (typeof due === 'number' && Number.isFinite(due)) {
    ms = due;
  } else {
    const text = String(due).trim();
    if (!text) return { exact: '', remaining: '', urgency: 'none', timestamp: null };
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      isDateOnly = true;
      ms = Date.parse(`${text}T23:59:59+08:00`);
    } else if (/^\d+$/.test(text)) {
      ms = Number(text);
    } else {
      const parsed = Date.parse(text);
      ms = Number.isFinite(parsed) ? parsed : null;
    }
  }
  if (ms == null || !Number.isFinite(ms)) {
    return { exact: String(due), remaining: '', urgency: 'none', timestamp: null };
  }
  const exact = isDateOnly
    ? `${PHT_DATE_ONLY.format(new Date(ms))} (PHT)`
    : `${PHT_DATE_TIME.format(new Date(ms))} PHT`;
  const diff = ms - now;
  const absMin = Math.round(Math.abs(diff) / 60000);
  const days = Math.floor(absMin / 1440);
  const hours = Math.floor((absMin % 1440) / 60);
  const mins = absMin % 60;
  const span =
    days >= 1
      ? `${days}d ${hours > 0 ? `${hours}h` : ''}`.trim()
      : hours >= 1
        ? `${hours}h ${mins > 0 ? `${mins}m` : ''}`.trim()
        : `${Math.max(1, mins)}m`;
  if (diff < 0) {
    return { exact, remaining: `Overdue by ${span}`, urgency: 'overdue', timestamp: ms };
  }
  const urgency = diff <= 48 * 3600000 ? 'soon' : 'normal';
  return { exact, remaining: `${span} left`, urgency, timestamp: ms };
}

export function getBlockedActionMessage(reason?: string | null): string {
  switch (reason) {
    case 'all_assigned':
      return 'All work accounts are currently assigned. Contact your project manager to request access.';
    case 'rotation_required':
      return 'Your work account password requires admin rotation before you can resume.';
    case 'account_disabled':
      return 'Your assigned work account is disabled. Contact your project manager.';
    case 'claiming_disabled':
      return 'Account claiming is paused for this project. Contact your project manager.';
    case 'no_work_url':
      return 'No working site URL is configured yet. Open the project page for instructions.';
    default:
      return '';
  }
}
