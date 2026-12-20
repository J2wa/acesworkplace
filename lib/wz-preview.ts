import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getClient } from './database';

let initialization: Promise<void> | undefined;
// The review branch cannot fall through to an inherited production Turso connection.
export function preparePreview() {
  if (process.env.VERCEL_ENV !== 'preview') return;
  return (initialization ??= (async () => {
    const db = getClient();
    const directory = join(process.cwd(), 'drizzle');
    for (const file of readdirSync(directory)
      .filter((x) => x.endsWith('.sql'))
      .sort()) {
      const statements = readFileSync(join(directory, file), 'utf8')
        .split('--> statement-breakpoint')
        .map((x) => x.trim())
        .filter(Boolean);
      await db.batch(statements, 'write');
    }
  })());
}
