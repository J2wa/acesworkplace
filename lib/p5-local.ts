// Temporary loopback transport, independent of the pending Batch 1 Careers contract.
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';

import { isHosted, parsePeerOrigin } from './service-origins';

const self = 'workzone';
const peer = 'careers';
export function pilot() {
  const url = (process.env.TURSO_DATABASE_URL || '').trim();
  if (!isHosted()) {
    return (
      process.env.P5_LOCAL === '1' &&
      process.env.WZ_FOUNDATION_LOCAL === '1' &&
      /^file:\/[^?#]+\.p2\.db$/.test(url)
    );
  }
  return (
    process.env.VERCEL_ENV !== 'preview' &&
    process.env.P5_WORKFORCE_ENABLED === '1' &&
    process.env.WZ_FOUNDATION_ENABLED === '1' &&
    Boolean(url)
  );
}
export function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
export function check(ok: unknown, status = 403): asserts ok {
  if (!ok) throw Object.assign(new Error('Request denied'), { status });
}
export function denied(e: unknown) {
  const status =
    e instanceof Error &&
    'status' in e &&
    typeof e.status === 'number' &&
    [400, 401, 403, 404, 409, 503].includes(e.status)
      ? e.status
      : e instanceof Error && e.name === 'ZodError'
        ? 400
        : 503;
  return reply(
    {
      error:
        status === 503
          ? 'Owner unavailable. Retry later.'
          : 'Request denied. Refresh and check access.',
    },
    status,
  );
}
function mac(sender: string, body: string) {
  const key = process.env['P5_KEY_' + sender.toUpperCase()];
  check(key && key.length >= 48, 503);
  return createHmac('sha256', key)
    .update(sender + '\n' + body)
    .digest();
}
export function hasCareersPeer(): boolean {
  return Boolean(parsePeerOrigin(process.env.P5_CAREERS));
}
export async function callOwner(payload: unknown) {
  check(pilot(), 404);
  const base = parsePeerOrigin(process.env.P5_CAREERS);
  check(base, 503);
  const body = JSON.stringify({ audience: peer, at: Date.now(), nonce: randomUUID(), payload });
  const r = await fetch(base + '/api/p5-owner', {
    method: 'POST',
    body,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json', 'x-local-mac': mac(self, body).toString('hex') },
  });
  check(r.ok, r.status);
  return r.json();
}
export async function receive(
  req: Request,
  consume: (nonce: string, at: number) => Promise<boolean>,
) {
  check(pilot(), 404);
  const raw = await req.text();
  const sig = req.headers.get('x-local-mac') || '';
  check(
    raw.length < 30000 &&
      /^[a-f0-9]{64}$/.test(sig) &&
      timingSafeEqual(mac(peer, raw), Buffer.from(sig, 'hex')),
  );
  const { audience, at, nonce, payload } = JSON.parse(raw);
  check(
    audience === self &&
      Number.isSafeInteger(at) &&
      Math.abs(at - Date.now()) < 15000 &&
      typeof nonce === 'string' &&
      (await consume(nonce, at)),
  );
  return payload;
}
