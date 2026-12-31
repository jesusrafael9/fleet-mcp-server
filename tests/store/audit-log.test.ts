import { describe, expect, it } from 'vitest';
import type { AuditEntry } from '../../src/security/audit.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { formatAuditEntries, parseLimit } from '../../src/store/audit-format.js';
import { SqliteAuditLog } from '../../src/store/audit-log.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';

const entry = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  ts: '2031-07-01T08:00:00.000Z',
  actor: 'stdio',
  tool: 'list_trucks',
  argsHash: 'a'.repeat(64),
  argsRedacted: '{}',
  outcome: 'ok',
  durationMs: 3,
  requestId: '00000000-0000-4000-8000-000000000001',
  ...overrides,
});

describe('SqliteAuditLog', () => {
  it('stores every field of an entry and numbers the rows', () => {
    const log = new SqliteAuditLog(openDatabase(':memory:'));
    log.record(entry());
    log.record(entry({ tool: 'get_truck_status', outcome: 'error', durationMs: 12.6 }));
    expect(log.tail(10)).toEqual([
      { id: 1, ...entry() },
      { id: 2, ...entry({ tool: 'get_truck_status', outcome: 'error', durationMs: 13 }) },
    ]);
  });

  it('returns the latest entries, oldest first', () => {
    const log = new SqliteAuditLog(openDatabase(':memory:'));
    for (let i = 1; i <= 5; i++) log.record(entry({ tool: `tool_${String(i)}` }));
    expect(log.tail(2).map((e) => e.tool)).toEqual(['tool_4', 'tool_5']);
    expect(log.tail(100)).toHaveLength(5);
  });

  it('only accepts the four outcomes of the spec', () => {
    const log = new SqliteAuditLog(openDatabase(':memory:'));
    for (const outcome of ['ok', 'denied', 'error', 'confirmation_required'] as const) {
      log.record(entry({ outcome }));
    }
    expect(() => {
      log.record(entry({ outcome: 'skipped' as AuditEntry['outcome'] }));
    }).toThrow();
    expect(log.tail(10)).toHaveLength(4);
  });

  it('is append-only: the database itself rejects updates and deletes', () => {
    const db = openDatabase(':memory:');
    const log = new SqliteAuditLog(db);
    log.record(entry());
    expect(() => db.exec(`UPDATE audit_log SET outcome = 'ok', actor = 'someone-else'`)).toThrow(
      /append-only/,
    );
    expect(() => db.exec('DELETE FROM audit_log')).toThrow(/append-only/);
    expect(log.tail(10)).toEqual([{ id: 1, ...entry() }]);
  });

  it('survives a reseed: the fleet is rebuilt, the record of what happened is not', () => {
    const db = openDatabase(':memory:');
    const world = generateFleet({ seed: 42, epoch: new Date('2026-01-05T00:00:00.000Z') });
    seedDatabase(db, world);
    const log = new SqliteAuditLog(db);
    log.record(entry());
    seedDatabase(db, world);
    expect(log.tail(10)).toHaveLength(1);
  });
});

describe('audit:tail output', () => {
  it('prints one aligned line per entry, with the redacted arguments last', () => {
    const text = formatAuditEntries([
      { id: 7, ...entry({ argsRedacted: '{"truck_id":"T-04"}' }) },
      {
        id: 8,
        ...entry({ tool: 'assign_route', outcome: 'confirmation_required', durationMs: 41 }),
      },
    ]);
    const lines = text.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(
      /^id\s+ts\s+actor\s+tool\s+outcome\s+ms\s+args_hash\s+request_id\s+args_redacted$/,
    );
    expect(lines[1]).toMatch(
      /^7\s+2031-07-01T08:00:00\.000Z\s+stdio\s+list_trucks\s+ok\s+3\s+a{12}\s/,
    );
    expect(lines[1]?.endsWith('{"truck_id":"T-04"}')).toBe(true);
    expect(lines[2]).toContain('confirmation_required');
    expect(lines[1]?.indexOf('ok')).toBe(lines[2]?.indexOf('confirmation_required'));
  });

  it('says so when there is nothing to show', () => {
    expect(formatAuditEntries([])).toBe('audit log is empty');
  });

  it('takes the number of entries as an optional argument', () => {
    expect(parseLimit(undefined)).toBe(20);
    expect(parseLimit('5')).toBe(5);
    for (const bad of ['0', '-3', 'ten', '1001', '5; rm -rf /', '']) {
      expect(() => parseLimit(bad), bad).toThrow(/usage/);
    }
  });
});
