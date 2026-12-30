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
