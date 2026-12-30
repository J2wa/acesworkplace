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
