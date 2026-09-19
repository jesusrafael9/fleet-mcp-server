import type { Database } from 'better-sqlite3';
import type { ToolContext } from './mcp/context.js';
import { type Clock, SimulatedClock } from './simulator/clock.js';
import { readSeedInfo, type SeedInfo } from './store/seed-info.js';
import { SqliteFleetRepository } from './store/sqlite-repository.js';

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
  context: ToolContext;
  seedInfo: SeedInfo;
}

/** Wires storage and clock into the context shared by every transport. */
export function buildApp(options: AppOptions): App {
  const seedInfo = readSeedInfo(options.db);
  if (!seedInfo) throw new NotSeededError();

  const startAt = new Date(Date.parse(seedInfo.epoch) + CLOCK_START_OFFSET_MS);
  return {
    seedInfo,
    context: {
      repo: new SqliteFleetRepository(options.db),
      clock: new SimulatedClock(startAt, options.systemClock),
      onInternalError: options.onInternalError,
    },
  };
}
