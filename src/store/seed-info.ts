import type { Database } from 'better-sqlite3';

export interface SeedInfo {
  seed: number;
  epoch: string;
  days: number;
}

/** What the database was seeded with, or undefined if it never was. */
export function readSeedInfo(db: Database): SeedInfo | undefined {
  const rows = db
    .prepare<[], { key: string; value: string }>(
      `SELECT key, value FROM meta WHERE key IN ('seed', 'epoch', 'days')`,
    )
    .all();
  const meta = new Map(rows.map((row) => [row.key, row.value]));
  const seed = meta.get('seed');
  const epoch = meta.get('epoch');
  const days = meta.get('days');
  if (seed === undefined || epoch === undefined || days === undefined) return undefined;
  return { seed: Number(seed), epoch, days: Number(days) };
}
