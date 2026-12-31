import type { Database } from 'better-sqlite3';
import { toIsoDate } from './domain/dates.js';
import type { ToolContext } from './mcp/context.js';
import type { ApiTokenStore } from './security/api-tokens.js';
import type { Principal } from './security/scopes.js';
import { type Clock, SimulatedClock } from './simulator/clock.js';
import { SqliteApiTokenStore } from './store/api-token-store.js';
import { SqliteAuditLog } from './store/audit-log.js';
import { SqliteConfirmationStore } from './store/confirmation-store.js';
import { readSeedInfo, type SeedInfo } from './store/seed-info.js';
import { SqliteFleetRepository } from './store/sqlite-repository.js';

const DAY_MS = 86_400_000;

/**
 * Where simulated time starts, counted from the seeded epoch: the third day at
 * 10:00 UTC, when routes are under way and there is history to look back on.
 */
export const CLOCK_START_OFFSET_MS = (2 * 24 + 10) * 3_600_000;

export class NotSeededError extends Error {
  constructor() {
    super('the fleet database is empty: run "npm run seed" first');
    this.name = 'NotSeededError';
  }
}

export interface AppOptions {
  db: Database;
  /** Real time source; simulated time advances at its pace. */
  systemClock: Clock;
  onInternalError: ToolContext['onInternalError'];
}

export interface App {
  seedInfo: SeedInfo;
  /** API tokens of the HTTP transport. */
  tokens: ApiTokenStore;
  /** Simulated time, shared by every client of this process. */
  clock: Clock;
  /** The context of one client: shared storage and clocks, its own identity and scopes. */
  contextFor(principal: Principal): ToolContext;
}

/** Wires storage and clocks into what every transport needs to serve a client. */
export function buildApp(options: AppOptions): App {
  const seedInfo = readSeedInfo(options.db);
  if (!seedInfo) throw new NotSeededError();

  const epochMs = Date.parse(seedInfo.epoch);
  const startAt = new Date(epochMs + CLOCK_START_OFFSET_MS);
  const shared = {
    repo: new SqliteFleetRepository(options.db),
    clock: new SimulatedClock(startAt, options.systemClock),
    wallClock: options.systemClock,
    audit: new SqliteAuditLog(options.db),
    confirmations: new SqliteConfirmationStore(options.db),
    // IMMEDIATE takes the write lock up front, so two processes sharing the
    // file cannot both pass the checks and then both write.
    transaction: <Result>(work: () => Result): Result => options.db.transaction(work).immediate(),
    window: {
      firstDate: toIsoDate(new Date(epochMs)),
      lastDate: toIsoDate(new Date(epochMs + (seedInfo.days - 1) * DAY_MS)),
    },
    onInternalError: options.onInternalError,
  };
  return {
    seedInfo,
    tokens: new SqliteApiTokenStore(options.db),
    clock: shared.clock,
    contextFor: (principal) => ({ ...shared, principal }),
  };
}
