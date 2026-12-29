import { z } from 'zod';
import { getClient } from './database';
import { audit, fail, stmt, one } from './auth';
import { reserved } from './wz-owner.mjs';
import type { Transaction } from '@libsql/client';
export type Actor = { id: string; role: string; email: string };
export const uid = z.string().trim().min(1).max(100);
export const short = z.string().trim().max(150);
export const date = z.string().date().or(z.literal(''));
export const link = z
  .string()
  .max(2048)
  .refine((s) => {
    if (!s) return true;
    try {
      const url = new URL(s);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Use a complete HTTPS link without credentials.');
export const webLink = z
  .string()
  .trim()
  .max(2048)
  .refine((s) => {
    if (!s) return true;
    try {
      const url = new URL(s);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Use a complete HTTP or HTTPS link without credentials.');
export function guard(ok: unknown, message = 'Access denied.', status = 403): asserts ok {
  if (!ok) fail(message, status);
}
export async function superAdmin(u: Actor, tx?: Transaction) {
  return (
    u.role === 'ADMIN' &&
    !!reserved(u.email) &&
    (tx
      ? !!(await tx.execute(stmt('SELECT 1 FROM wz_owner WHERE user_id=?', u.id))).rows.length
      : !!(await one('SELECT 1 FROM wz_owner WHERE user_id=?', u.id)))
  );
}
export async function transaction<T>(write: boolean, fn: (tx: Transaction) => Promise<T>) {
  const tx = await getClient().transaction(write ? 'write' : 'read');
  try {
    const result = await fn(tx);
    await tx.commit();
    return result;
  } finally {
    tx.close();
  }
}
export async function context(tx: Transaction, u: Actor, p: string) {
  const rows = async (sql: string, ...args: unknown[]) => (await tx.execute(stmt(sql, ...args))).rows;
  const first = async (sql: string, ...args: unknown[]) => (await rows(sql, ...args))[0];
  const admin = u.role === 'ADMIN';
  const batch = await tx.batch([
    stmt('SELECT 1 FROM users WHERE active=1 AND id=? AND role=?', u.id, u.role),
    ...(p
      ? [
          stmt(
            `SELECT a.user_id,r.role,r.can_approve FROM project_assignments a LEFT JOIN wz_roles r USING(project_id,user_id) WHERE a.user_id=? AND a.project_id=?`,
            u.id,
            p,
          ),
          stmt(
            "SELECT 1 FROM projects WHERE id=? AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=?)",
            p,
            p,
          ),
        ]
      : []),
  ]);
  guard(batch[0].rows[0]);
  const member = p ? batch[1].rows[0] : null;
  if (p) guard((admin || member) && batch[2].rows[0]);
  const manage = admin || member?.role === 'Manager';
  const lead = manage || member?.role === 'Lead';
  const review = manage || member?.role === 'QA';
  const approve = admin || !!(review && member?.can_approve);
  const record = async (action: string, key: string, detail: unknown) =>
    tx.execute(audit(u, 'workzone', key, action, null, detail));
  return { tx, u, p, admin, manage, lead, review, approve, rows, first, record };
}
export type Context = Awaited<ReturnType<typeof context>>;
