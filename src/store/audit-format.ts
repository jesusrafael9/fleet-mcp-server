import { ConfigError } from '../config.js';
import type { StoredAuditEntry } from '../security/audit.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 1000;

const COLUMNS: [header: string, value: (entry: StoredAuditEntry) => string][] = [
  ['id', (e) => String(e.id)],
  ['ts', (e) => e.ts],
  ['actor', (e) => e.actor],
  ['tool', (e) => e.tool],
  ['outcome', (e) => e.outcome],
  ['ms', (e) => String(e.durationMs)],
  ['args_hash', (e) => e.argsHash.slice(0, 12)],
  ['request_id', (e) => e.requestId],
  ['args_redacted', (e) => e.argsRedacted],
];

/** Plain-text table, oldest entry first, so the newest ends up next to the prompt. */
export function formatAuditEntries(entries: readonly StoredAuditEntry[]): string {
  if (entries.length === 0) return 'audit log is empty';
  const rows = [
    COLUMNS.map(([header]) => header),
    ...entries.map((e) => COLUMNS.map(([, v]) => v(e))),
  ];
  const widths = COLUMNS.map((_, column) =>
    Math.max(...rows.map((row) => row[column]?.length ?? 0)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) =>
          column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0),
        )
        .join('  '),
    )
    .join('\n');
}

export function parseLimit(argument: string | undefined): number {
  if (argument === undefined) return DEFAULT_LIMIT;
  if (!/^\d{1,4}$/.test(argument) || Number(argument) < 1 || Number(argument) > MAX_LIMIT) {
    throw new ConfigError(`usage: npm run audit:tail -- [entries, 1 to ${String(MAX_LIMIT)}]`);
  }
  return Number(argument);
}
