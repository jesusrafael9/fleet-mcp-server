import type { FleetRepository } from '../../src/domain/repository.js';
import type { FleetWorld } from '../../src/domain/types.js';
import type { ToolContext } from '../../src/mcp/context.js';
import { principalOf, type Scope, STDIO_ACTOR } from '../../src/security/scopes.js';
import { FixedClock } from '../../src/simulator/clock.js';
import { SqliteAuditLog } from '../../src/store/audit-log.js';
import { SqliteConfirmationStore } from '../../src/store/confirmation-store.js';
import { openDatabase } from '../../src/store/database.js';
import { WorldRepository } from './world-repository.js';

const DAY_MS = 86_400_000;

/** A "real" instant, far from the simulated week, so that mixing both clocks shows up in tests. */
export const WALL_CLOCK_START = new Date('2031-07-01T08:00:00.000Z');

export interface TestContextOptions {
  world: FleetWorld;
  now: Date;
  repo?: FleetRepository;
  /** Defaults to a read-only client, as a stdio client without `FLEET_SCOPES`. */
  scopes?: readonly Scope[];
  actor?: string;
  onInternalError?: ToolContext['onInternalError'];
}

/**
 * Context over an in-memory world and clocks frozen at `now` (simulated) and
 * `WALL_CLOCK_START` (real). The audit log and the confirmation store are
 * the real SQLite ones, in memory.
 */
export function testContext(options: TestContextOptions): ToolContext {
  const epochMs = Date.parse(options.world.epoch);
  const db = openDatabase(':memory:');
  return {
    principal: principalOf(options.actor ?? STDIO_ACTOR, options.scopes ?? ['fleet:read']),
    repo: options.repo ?? new WorldRepository(options.world),
    clock: new FixedClock(options.now),
    wallClock: new FixedClock(WALL_CLOCK_START),
    audit: new SqliteAuditLog(db),
    confirmations: new SqliteConfirmationStore(db),
    // The in-memory world cannot roll back; tests of writes use the SQLite wiring instead.
    transaction: (work) => work(),
    window: {
      firstDate: new Date(epochMs).toISOString().slice(0, 10),
      lastDate: new Date(epochMs + (options.world.days - 1) * DAY_MS).toISOString().slice(0, 10),
    },
    onInternalError: options.onInternalError ?? (() => undefined),
  };
}
