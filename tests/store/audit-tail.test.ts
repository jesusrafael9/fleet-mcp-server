import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqliteAuditLog } from '../../src/store/audit-log.js';
import { openDatabase } from '../../src/store/database.js';

/** Runs the real command behind `npm run audit:tail`. */
function auditTail(dbPath: string, args: string[] = []): string {
  return execFileSync(process.execPath, ['--import', 'tsx', 'src/store/audit-tail.ts', ...args], {
    env: { PATH: process.env.PATH ?? '', FLEET_DB_PATH: dbPath },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('npm run audit:tail (real process)', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fleet-audit-'));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('prints the latest entries of the database it is pointed at', () => {
    const dbPath = join(dir, 'audit.db');
    const db = openDatabase(dbPath);
    const log = new SqliteAuditLog(db);
    for (const [i, tool] of ['list_trucks', 'get_truck_status', 'assign_route'].entries()) {
      log.record({
        ts: `2031-07-01T08:00:0${String(i)}.000Z`,
        actor: 'stdio',
        tool,
        argsHash: 'b'.repeat(64),
        argsRedacted: '{}',
        outcome: tool === 'assign_route' ? 'denied' : 'ok',
        durationMs: i,
        requestId: `00000000-0000-4000-8000-00000000000${String(i)}`,
      });
    }
    db.close();

    const lines = auditTail(dbPath, ['2']).trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^id\s+ts\s+actor\s+tool\s+outcome/);
    expect(lines[1]).toContain('get_truck_status');
    expect(lines[2]).toMatch(/assign_route\s+denied/);
  }, 20_000);

  it('says the log is empty on a fresh database, and rejects a bad argument cleanly', () => {
    const dbPath = join(dir, 'fresh.db');
    expect(auditTail(dbPath).trim()).toBe('audit log is empty');

    try {
      auditTail(dbPath, ['all']);
    } catch (error) {
      const { status, stderr } = error as { status: number; stderr: string };
      expect(status).toBe(1);
      expect(stderr).toContain('usage: npm run audit:tail');
      expect(stderr).not.toMatch(/\bat \S+ \(/);
      return;
    }
    throw new Error('audit:tail should have failed');
  }, 20_000);
});
