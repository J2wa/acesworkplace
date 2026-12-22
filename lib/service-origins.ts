export function isHosted(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
}

function isAllowedHttpsHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'acesintelligence.xyz' ||
    lower.endsWith('.acesintelligence.xyz') ||
    lower.endsWith('.vercel.app')
  );
}

function allowedExplicitOrigins(): Set<string> {
  const raw = (process.env.ACES_ALLOWED_PEER_ORIGINS || '').trim();
  const out = new Set<string>();
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password &&
        !parsed.search &&
        !parsed.hash &&
        parsed.pathname === '/'
      ) {
        out.add(parsed.origin);
      }
    } catch {
      // Ignore malformed entries; fail closed.
    }
  }
  return out;
}

/**
 * Validates cross-app service origins for ACES Workzone.
 * - Never allows http:// or 127.0.0.1 when VERCEL or VERCEL_ENV is set.
 * - Allows http://127.0.0.1:<port> only in non-hosted local dev/tests.
 * - In hosted mode, requires https:// on *.acesintelligence.xyz, *.vercel.app,
 *   or an exact origin listed in ACES_ALLOWED_PEER_ORIGINS.
 */
export function parsePeerOrigin(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== '/'
  ) {
    return null;
  }
  if (!isHosted() && parsed.protocol === 'http:') {
    const portNum = Number(parsed.port);
    if (
      parsed.hostname === '127.0.0.1' &&
      Number.isInteger(portNum) &&
      portNum >= 1 &&
      portNum <= 65535
    ) {
      return parsed.origin;
    }
    return null;
  }
  if (parsed.protocol === 'https:') {
    if (
      isAllowedHttpsHost(parsed.hostname) ||
      allowedExplicitOrigins().has(parsed.origin)
    ) {
      return parsed.origin;
    }
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves an optional Leads team_members.id -> Workzone users.id mapping from
 * WZ_LEADS_STAFF_BINDINGS_JSON. Returns leadsActorId unchanged when unset or
 * unmapped so existing direct-ID environments and tests keep working.
 */
export function resolveLeadsWorkzoneActorId(leadsActorId: string): string {
  const raw = (process.env.WZ_LEADS_STAFF_BINDINGS_JSON || '').trim();
  if (!raw) return leadsActorId;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return leadsActorId;
    }
    const target = (parsed as Record<string, unknown>)[leadsActorId];
    if (typeof target === 'string' && UUID_RE.test(target.trim())) {
      return target.trim();
    }
  } catch {
    // Ignore malformed mapping JSON; keep original actor ID fail-safe.
  }
  return leadsActorId;
}
