import type {Row} from '@/lib/workspace-row';
import { database } from './database';
export const DB = () => database;
export const config = (key: string) => process.env.VERCEL_ENV==='preview' && !['ADMIN_EMAIL','ADMIN_NAME','ADMIN_PASSWORD_HASH','VERCEL_ENV','CRON_SECRET'].includes(key) ? '' : process.env[key] ?? '';
export const stmt = (sql: string, ...args: unknown[]) => DB().prepare(sql).bind(...args);
export const one = async (sql: string, ...args: unknown[]) => await stmt(sql, ...args).first<Row>();
export const all = async (sql: string, ...args: unknown[]) => (await stmt(sql, ...args).all<Row>()).results;
export const id = () => crypto.randomUUID();
export const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map(x => x.toString(16).padStart(2, '0')).join('');
export const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x => x.toString(16).padStart(2, '0')).join('');
export {hashPassword, checkPassword} from './passwords.mjs';
export function constantEqual(a: string, b: string) { if (a.length !== b.length)
    return false; let diff = 0; for (let i = 0; i < a.length; i++)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i); return diff === 0; }
export function cookie(req: Request, name: string) { return (req.headers.get('cookie') ?? '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1) ?? ''; }
export function setCookie(req: Request, name: string, value: string, maxAge = 43200) { return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`; }
export async function session(req: Request, touch = true) { const raw = cookie(req, 'aces_session'); if (!raw)
    return null; const hash = await sha(raw), now = Date.now(); const u = await one('SELECT u.id,u.name,u.email,u.role,u.active,s.last_seen FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND s.last_seen>? AND u.active=1', hash, now, now - 1800000); if (!u) return null; if (touch && now - Number(u.last_seen) >= 30_000)
    await stmt('UPDATE sessions SET last_seen=? WHERE token_hash=?', now, hash).run(); return { id: u.id, name: u.name, email: u.email, role: u.role, active: u.active } as (Row & {id:string;role:string;email:string;name:string}); }
export async function loginResponse(req: Request, user: Row) { const raw = token(), now = Date.now(); await stmt('INSERT INTO sessions(token_hash,user_id,last_seen,expires_at) VALUES(?,?,?,?)', await sha(raw), user.id, now, now + 43200000).run(); return new Response(JSON.stringify({ user: { id: user.id, name: user.name, email: user.email, role: user.role } }), { headers: { 'Content-Type': 'application/json', 'Set-Cookie': setCookie(req, 'aces_session', raw), 'Cache-Control': 'no-store' } }); }
export function fail(message: string, status = 400, extra = {}): never { throw Object.assign(new Error(message), { status, ...extra }); }
export function originCheck(req: Request) { const origin = req.headers.get('origin'); let expected = new URL(req.url).origin; if (!process.env.VERCEL && !process.env.VERCEL_ENV && process.env.APP_URL) { try { const appOrigin = new URL(process.env.APP_URL).origin; if (/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(appOrigin)) expected = appOrigin; } catch { /* keep request origin */ } } if (!origin || origin !== expected)
    fail('Request origin rejected.', 403); }
export const audit = (user: Row, entity: string, entityId: string, action: string, before: unknown, after: unknown) => stmt('INSERT INTO audit_log(id,actor_id,entity,entity_id,action,before_json,after_json,created_at) VALUES(?,?,?,?,?,?,?,?)', id(), user.id, entity, entityId, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, Date.now());
