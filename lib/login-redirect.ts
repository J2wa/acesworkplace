export function sanitizeNextPath(raw?: string | string[] | null): string {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
  if (!value) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  if (value === '/login' || value.startsWith('/login/') || value.startsWith('/login?')) return '/';
  if (value === '/api' || value.startsWith('/api/')) return '/';
  return value;
}

export function buildLoginUrl(currentPath?: string): string {
  const safe = sanitizeNextPath(currentPath);
  if (safe === '/') return '/login';
  return '/login?next=' + encodeURIComponent(safe);
}
