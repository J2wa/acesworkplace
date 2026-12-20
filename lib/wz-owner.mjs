import { createHash } from 'node:crypto';
// Pin the designated identity without publishing a personal email address.
export function reserved(email) {
  const address = String(email || '')
    .trim()
    .toLowerCase();
  return (
    createHash('sha256').update(address).digest('hex') ===
      '4d4c236239bf388f1d5ab909ddda48954e76d3879d348f76c40e0471f4f305bc' ||
    (process.env.TURSO_DATABASE_URL?.startsWith('file:') && address === 'owner@example.test')
  );
}
