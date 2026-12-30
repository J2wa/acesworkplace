export const NAV_PREFS_EVENT = 'aces-nav-prefs';

const SIDEBAR_OPEN_KEY = 'aces-sidebar-open';
const LEGACY_SIDEBAR_KEY = 'aces-show-sidebar';
const NAV_GROUPS_KEY = 'aces-nav-groups';
const FAVORITE_PROJECTS_KEY = 'aces-favorite-projects';
const RECENT_PROJECTS_KEY = 'aces-recent-projects';
const MAX_RECENT_PROJECTS = 5;

function emitPrefsChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(NAV_PREFS_EVENT));
  }
}

export function getSidebarOpen(): boolean {
  try {
    const saved = localStorage.getItem(SIDEBAR_OPEN_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
    const legacy = localStorage.getItem(LEGACY_SIDEBAR_KEY);
    if (legacy === 'true') return true;
    // Default expanded on desktop so the unified sidebar is visible on first load.
    return true;
  } catch {
    return true;
  }
}

export function setSidebarOpen(open: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_OPEN_KEY, String(open));
    localStorage.setItem(LEGACY_SIDEBAR_KEY, String(open));
  } catch {
    // Ignore storage errors in private browsing or restricted contexts.
  }
}

export function getCollapsedGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(NAV_GROUPS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') clean[key] = value;
    }
    return clean;
  } catch {
    return {};
  }
}

export function setCollapsedGroups(map: Record<string, boolean>): void {
  try {
    localStorage.setItem(NAV_GROUPS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

export function getFavoriteProjects(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITE_PROJECTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  } catch {
    return [];
  }
}

export function toggleFavoriteProject(id: string): string[] {
  const current = getFavoriteProjects();
  const next = current.includes(id) ? current.filter((item) => item !== id) : [id, ...current];
  try {
    localStorage.setItem(FAVORITE_PROJECTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return next;
}

export function getRecentProjects(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_PROJECTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, MAX_RECENT_PROJECTS)
      : [];
  } catch {
    return [];
  }
}

export function recordRecentProject(id: string): string[] {
  if (!id) return getRecentProjects();
  const current = getRecentProjects();
  const next = [id, ...current.filter((item) => item !== id)].slice(0, MAX_RECENT_PROJECTS);
  try {
    localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return next;
}

const SELECTED_ACCOUNTS_KEY = 'aces-selected-accounts';
const DASHBOARD_WIDGETS_KEY = 'aces-dashboard-widgets';
const PROJECT_VIEW_KEY = 'aces-project-view';

function readSelectedAccountMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SELECTED_ACCOUNTS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.length > 0) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function getSelectedAccount(projectId: string): string {
  if (!projectId) return '';
  return readSelectedAccountMap()[projectId] ?? '';
}

export function setSelectedAccount(projectId: string, accountId: string): void {
  if (!projectId) return;
  const map = readSelectedAccountMap();
  if (accountId) map[projectId] = accountId;
  else delete map[projectId];
  try {
    localStorage.setItem(SELECTED_ACCOUNTS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

export const DASHBOARD_WIDGET_IDS = [
  'current-work',
  'assigned-projects',
  'work-queue',
  'weekly-summary',
  'recent-activity',
] as const;

export type DashboardWidgetId = (typeof DASHBOARD_WIDGET_IDS)[number];

export type DashboardWidgetsPrefs = {
  order: DashboardWidgetId[];
  hidden: DashboardWidgetId[];
};

const DEFAULT_WIDGET_PREFS: DashboardWidgetsPrefs = {
  order: [...DASHBOARD_WIDGET_IDS],
  hidden: [],
};

function isDashboardWidgetId(value: unknown): value is DashboardWidgetId {
  return typeof value === 'string' && (DASHBOARD_WIDGET_IDS as readonly string[]).includes(value);
}

export function getDashboardWidgets(): DashboardWidgetsPrefs {
  try {
    const raw = localStorage.getItem(DASHBOARD_WIDGETS_KEY);
    if (!raw) return { order: [...DEFAULT_WIDGET_PREFS.order], hidden: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { order: [...DEFAULT_WIDGET_PREFS.order], hidden: [] };
    }
    const obj = parsed as { order?: unknown; hidden?: unknown };
    const rawOrder = Array.isArray(obj.order) ? obj.order.filter(isDashboardWidgetId) : [];
    const seen = new Set<DashboardWidgetId>();
    const order: DashboardWidgetId[] = [];
    for (const id of rawOrder) {
      if (!seen.has(id)) {
        seen.add(id);
        order.push(id);
      }
    }
    for (const id of DASHBOARD_WIDGET_IDS) {
      if (!seen.has(id)) order.push(id);
    }
    const hidden = Array.isArray(obj.hidden)
      ? Array.from(new Set(obj.hidden.filter(isDashboardWidgetId)))
      : [];
    return { order, hidden };
  } catch {
    return { order: [...DEFAULT_WIDGET_PREFS.order], hidden: [] };
  }
}

export function setDashboardWidgets(prefs: DashboardWidgetsPrefs): void {
  try {
    localStorage.setItem(DASHBOARD_WIDGETS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

export function resetDashboardWidgets(): DashboardWidgetsPrefs {
  const next: DashboardWidgetsPrefs = { order: [...DEFAULT_WIDGET_PREFS.order], hidden: [] };
  try {
    localStorage.removeItem(DASHBOARD_WIDGETS_KEY);
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return next;
}

export type ProjectViewMode = 'grid' | 'list';

export function getProjectViewMode(): ProjectViewMode {
  try {
    const saved = localStorage.getItem(PROJECT_VIEW_KEY);
    return saved === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function setProjectViewMode(mode: ProjectViewMode): void {
  try {
    localStorage.setItem(PROJECT_VIEW_KEY, mode);
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

const SAVED_MGMT_FILTERS_KEY = 'aces-saved-mgmt-filters';
const MAX_SAVED_MGMT_FILTERS = 20;

export type SavedManagementFilter = {
  id: string;
  name: string;
  period?: string;
  from?: string;
  to?: string;
  project?: string;
  employee?: string;
  status?: string;
  projectQuery?: string;
  projectFilter?: string;
  memberFilter?: string;
  createdAt: number;
};

export function getSavedManagementFilters(): SavedManagementFilter[] {
  try {
    const raw = localStorage.getItem(SAVED_MGMT_FILTERS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedManagementFilter =>
          !!item &&
          typeof item === 'object' &&
          typeof (item as SavedManagementFilter).id === 'string' &&
          typeof (item as SavedManagementFilter).name === 'string' &&
          typeof (item as SavedManagementFilter).createdAt === 'number',
      )
      .slice(0, MAX_SAVED_MGMT_FILTERS);
  } catch {
    return [];
  }
}

export function saveManagementFilter(
  preset: Omit<SavedManagementFilter, 'id' | 'createdAt'>,
): SavedManagementFilter[] {
  const cleanName = preset.name.trim().slice(0, 60);
  if (!cleanName) return getSavedManagementFilters();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `mgmt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const entry: SavedManagementFilter = {
    ...preset,
    id,
    name: cleanName,
    createdAt: Date.now(),
  };
  const next = [entry, ...getSavedManagementFilters().filter((p) => p.name.toLowerCase() !== cleanName.toLowerCase())].slice(
    0,
    MAX_SAVED_MGMT_FILTERS,
  );
  try {
    localStorage.setItem(SAVED_MGMT_FILTERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return next;
}

export function deleteManagementFilter(id: string): SavedManagementFilter[] {
  const next = getSavedManagementFilters().filter((p) => p.id !== id);
  try {
    localStorage.setItem(SAVED_MGMT_FILTERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return next;
}

const LAST_LOGGED_PROJECT_KEY = 'aces-last-logged-project';
const SAVED_TASK_FILTERS_KEY = 'aces-saved-task-filters';
const MAX_SAVED_TASK_FILTERS = 20;
const TASK_TABLE_PREFS_KEY = 'aces-task-table-prefs';
const TASK_DRAFT_PREFIX = 'aces-task-draft:';
const TIMER_EXPANDED_KEY = 'aces-timer-expanded';

export function getLastLoggedProject(): string {
  try {
    return localStorage.getItem(LAST_LOGGED_PROJECT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setLastLoggedProject(projectId: string): void {
  if (!projectId) return;
  try {
    localStorage.setItem(LAST_LOGGED_PROJECT_KEY, projectId);
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

export type SavedTaskFilter = {
  id: string;
  name: string;
  period?: string;
  from?: string;
  to?: string;
  project?: string;
  employee?: string;
  account?: string;
  status?: string;
  search?: string;
  sort?: string;
  reverse?: boolean;
  createdAt: number;
};

export function getSavedTaskFilters(): SavedTaskFilter[] {
  try {
    const raw = localStorage.getItem(SAVED_TASK_FILTERS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedTaskFilter =>
          !!item &&
          typeof item === 'object' &&
          typeof (item as SavedTaskFilter).id === 'string' &&
          typeof (item as SavedTaskFilter).name === 'string' &&
          typeof (item as SavedTaskFilter).createdAt === 'number',
      )
      .slice(0, MAX_SAVED_TASK_FILTERS);
  } catch {
    return [];
  }
}

export function saveTaskFilter(
  preset: Omit<SavedTaskFilter, 'id' | 'createdAt'>,
): SavedTaskFilter[] {
  const cleanName = preset.name.trim().slice(0, 60);
  if (!cleanName) return getSavedTaskFilters();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `task-filter-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const entry: SavedTaskFilter = {
    ...preset,
    id,
    name: cleanName,
    createdAt: Date.now(),
  };
  const next = [
    entry,
    ...getSavedTaskFilters().filter((p) => p.name.toLowerCase() !== cleanName.toLowerCase()),
  ].slice(0, MAX_SAVED_TASK_FILTERS);
  try {
    localStorage.setItem(SAVED_TASK_FILTERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return next;
}

export function deleteTaskFilter(id: string): SavedTaskFilter[] {
  const next = getSavedTaskFilters().filter((p) => p.id !== id);
  try {
    localStorage.setItem(SAVED_TASK_FILTERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return next;
}

export type TaskTableColumnKey =
  | 'assignee'
  | 'time'
  | 'qaStatus'
  | 'paymentStatus'
  | 'hoursApproval'
  | 'actions';

export type TaskTableDensity = 'comfortable' | 'compact';

export type TaskTablePrefs = {
  density: TaskTableDensity;
  columns: Record<TaskTableColumnKey, boolean>;
};

export const DEFAULT_TASK_TABLE_PREFS: TaskTablePrefs = {
  density: 'comfortable',
  columns: {
    assignee: true,
    time: true,
    qaStatus: true,
    paymentStatus: true,
    hoursApproval: true,
    actions: true,
  },
};

export function getTaskTablePrefs(): TaskTablePrefs {
  try {
    const raw = localStorage.getItem(TASK_TABLE_PREFS_KEY);
    if (!raw) {
      return {
        density: DEFAULT_TASK_TABLE_PREFS.density,
        columns: { ...DEFAULT_TASK_TABLE_PREFS.columns },
      };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        density: DEFAULT_TASK_TABLE_PREFS.density,
        columns: { ...DEFAULT_TASK_TABLE_PREFS.columns },
      };
    }
    const obj = parsed as { density?: unknown; columns?: Record<string, unknown> };
    const density: TaskTableDensity = obj.density === 'compact' ? 'compact' : 'comfortable';
    const rawCols = obj.columns && typeof obj.columns === 'object' ? obj.columns : {};
    const columns: Record<TaskTableColumnKey, boolean> = {
      assignee: typeof rawCols.assignee === 'boolean' ? rawCols.assignee : true,
      time: typeof rawCols.time === 'boolean' ? rawCols.time : true,
      qaStatus: typeof rawCols.qaStatus === 'boolean' ? rawCols.qaStatus : true,
      paymentStatus: typeof rawCols.paymentStatus === 'boolean' ? rawCols.paymentStatus : true,
      hoursApproval: typeof rawCols.hoursApproval === 'boolean' ? rawCols.hoursApproval : true,
      actions: typeof rawCols.actions === 'boolean' ? rawCols.actions : true,
    };
    return { density, columns };
  } catch {
    return {
      density: DEFAULT_TASK_TABLE_PREFS.density,
      columns: { ...DEFAULT_TASK_TABLE_PREFS.columns },
    };
  }
}

export function setTaskTablePrefs(prefs: TaskTablePrefs): void {
  try {
    localStorage.setItem(TASK_TABLE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

export type TaskDraft = {
  project_id: string;
  account_id: string;
  user_id?: string;
  date: string;
  video_id: string;
  duration: string;
  status: string;
  minutes: number;
  notes: string;
  customFields: Record<string, string>;
  savedAt: number;
};

export function getTaskDraft(userId: string): TaskDraft | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(TASK_DRAFT_PREFIX + userId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const d = parsed as Partial<TaskDraft>;
    if (typeof d.project_id !== 'string' || typeof d.savedAt !== 'number') return null;
    const customFields: Record<string, string> = {};
    if (d.customFields && typeof d.customFields === 'object' && !Array.isArray(d.customFields)) {
      for (const [k, v] of Object.entries(d.customFields)) {
        if (typeof v === 'string') customFields[k] = v;
      }
    }
    return {
      project_id: d.project_id,
      account_id: typeof d.account_id === 'string' ? d.account_id : '',
      user_id: typeof d.user_id === 'string' ? d.user_id : undefined,
      date: typeof d.date === 'string' ? d.date : '',
      video_id: typeof d.video_id === 'string' ? d.video_id : '',
      duration: typeof d.duration === 'string' ? d.duration : '0:00:00',
      status: typeof d.status === 'string' ? d.status : 'PENDING',
      minutes: Number.isFinite(d.minutes) ? Number(d.minutes) : 0,
      notes: typeof d.notes === 'string' ? d.notes : '',
      customFields,
      savedAt: d.savedAt,
    };
  } catch {
    return null;
  }
}

export function setTaskDraft(userId: string, draft: TaskDraft): void {
  if (!userId) return;
  try {
    localStorage.setItem(TASK_DRAFT_PREFIX + userId, JSON.stringify(draft));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

export function clearTaskDraft(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(TASK_DRAFT_PREFIX + userId);
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

export function getTimerExpanded(): boolean {
  try {
    return localStorage.getItem(TIMER_EXPANDED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setTimerExpanded(expanded: boolean): void {
  try {
    localStorage.setItem(TIMER_EXPANDED_KEY, String(expanded));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

const HIDE_FINANCIALS_KEY = 'aces-hide-financials';

export function getHideFinancialAmounts(): boolean {
  try {
    return localStorage.getItem(HIDE_FINANCIALS_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setHideFinancialAmounts(hidden: boolean): void {
  try {
    localStorage.setItem(HIDE_FINANCIALS_KEY, String(hidden));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
}

export function toggleHideFinancialAmounts(): boolean {
  const next = !getHideFinancialAmounts();
  setHideFinancialAmounts(next);
  return next;
}

const ONBOARDING_DRAFT_PREFIX = 'aces-onboarding-draft:';

export type OnboardingDraft = {
  address: string;
  method: 'typed' | 'drawn' | 'uploaded';
  lastPhase: 'address' | 'review' | 'signature';
  savedAt: number;
};

export function getOnboardingDraft(userId: string): OnboardingDraft | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(ONBOARDING_DRAFT_PREFIX + userId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const d = parsed as Partial<OnboardingDraft>;
    if (typeof d.address !== 'string') return null;
    const method =
      d.method === 'drawn' || d.method === 'uploaded' ? d.method : 'typed';
    const lastPhase =
      d.lastPhase === 'review' || d.lastPhase === 'signature' ? d.lastPhase : 'address';
    return {
      address: d.address.slice(0, 180),
      method,
      lastPhase,
      savedAt: typeof d.savedAt === 'number' && Number.isFinite(d.savedAt) ? d.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function setOnboardingDraft(userId: string, draft: OnboardingDraft): void {
  if (!userId) return;
  try {
    const safe: OnboardingDraft = {
      address: String(draft.address ?? '').slice(0, 180),
      method: draft.method === 'drawn' || draft.method === 'uploaded' ? draft.method : 'typed',
      lastPhase:
        draft.lastPhase === 'review' || draft.lastPhase === 'signature' ? draft.lastPhase : 'address',
      savedAt: Number.isFinite(draft.savedAt) ? draft.savedAt : 0,
    };
    localStorage.setItem(ONBOARDING_DRAFT_PREFIX + userId, JSON.stringify(safe));
  } catch {
    // Ignore storage errors.
  }
}

export function clearOnboardingDraft(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(ONBOARDING_DRAFT_PREFIX + userId);
  } catch {
    // Ignore storage errors.
  }
}

const NOTIF_STATE_PREFIX = 'aces-notif-state:';
const MAX_NOTIF_IDS = 500;

export type NotificationReadState = {
  readIds: string[];
  unreadIds: string[];
};

export function getNotificationReadState(userId: string): NotificationReadState {
  if (!userId) return { readIds: [], unreadIds: [] };
  try {
    const raw = localStorage.getItem(NOTIF_STATE_PREFIX + userId);
    if (!raw) return { readIds: [], unreadIds: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { readIds: [], unreadIds: [] };
    }
    const obj = parsed as Partial<NotificationReadState>;
    const readIds = Array.isArray(obj.readIds)
      ? Array.from(new Set(obj.readIds.filter((id): id is string => typeof id === 'string' && id.length > 0))).slice(-MAX_NOTIF_IDS)
      : [];
    const unreadIds = Array.isArray(obj.unreadIds)
      ? Array.from(new Set(obj.unreadIds.filter((id): id is string => typeof id === 'string' && id.length > 0))).slice(-MAX_NOTIF_IDS)
      : [];
    return { readIds, unreadIds };
  } catch {
    return { readIds: [], unreadIds: [] };
  }
}

function saveNotificationReadState(userId: string, state: NotificationReadState): NotificationReadState {
  const clean: NotificationReadState = {
    readIds: Array.from(new Set(state.readIds.filter(Boolean))).slice(-MAX_NOTIF_IDS),
    unreadIds: Array.from(new Set(state.unreadIds.filter(Boolean))).slice(-MAX_NOTIF_IDS),
  };
  try {
    localStorage.setItem(NOTIF_STATE_PREFIX + userId, JSON.stringify(clean));
  } catch {
    // Ignore storage errors.
  }
  emitPrefsChange();
  return clean;
}

export function markNotificationRead(userId: string, nid: string): NotificationReadState {
  const current = getNotificationReadState(userId);
  if (!nid) return current;
  return saveNotificationReadState(userId, {
    readIds: [...current.readIds, nid],
    unreadIds: current.unreadIds.filter((id) => id !== nid),
  });
}

export function markNotificationUnread(userId: string, nid: string): NotificationReadState {
  const current = getNotificationReadState(userId);
  if (!nid) return current;
  return saveNotificationReadState(userId, {
    readIds: current.readIds.filter((id) => id !== nid),
    unreadIds: [...current.unreadIds, nid],
  });
}

export function markAllNotificationsReadLocal(userId: string, nids: string[]): NotificationReadState {
  const current = getNotificationReadState(userId);
  return saveNotificationReadState(userId, {
    readIds: [...current.readIds, ...nids.filter(Boolean)],
    unreadIds: [],
  });
}

export function isNoticeUnread(
  notice: { nid?: unknown; created?: unknown },
  seen: number,
  state: NotificationReadState,
): boolean {
  const nid = typeof notice.nid === 'string' ? notice.nid : '';
  if (nid && state.unreadIds.includes(nid)) return true;
  if (nid && state.readIds.includes(nid)) return false;
  return Number(notice.created ?? 0) > Number(seen ?? 0);
}

const LIST_VIEW_PREFIX = 'aces-list-view:';

export function getListViewState<T = Record<string, unknown>>(
  key: string,
): { filters?: T; scrollY?: number } | null {
  if (!key || typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(LIST_VIEW_PREFIX + key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as { filters?: T; scrollY?: number };
  } catch {
    return null;
  }
}

export function setListViewState<T = Record<string, unknown>>(
  key: string,
  state: { filters?: T; scrollY?: number },
): void {
  if (!key || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(LIST_VIEW_PREFIX + key, JSON.stringify(state));
  } catch {
    // Ignore storage errors (private browsing / quota exceeded).
  }
}


