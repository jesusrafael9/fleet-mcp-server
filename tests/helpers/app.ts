import type { Database } from 'better-sqlite3';
import { type App, buildApp } from '../../src/app.js';
import type { FleetWorld } from '../../src/domain/types.js';
import type { ToolContext } from '../../src/mcp/context.js';
import { principalOf, type Scope, STDIO_ACTOR } from '../../src/security/scopes.js';
import { FixedClock } from '../../src/simulator/clock.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';
import { WALL_CLOCK_START } from './context.js';

export interface SeededApp {
  db: Database;
  app: App;
  /** Real time as the app sees it; advancing it also advances simulated time. */
  systemClock: FixedClock;
  onInternalError: ToolContext['onInternalError'];
  /** Context of one client; read-only stdio unless told otherwise. */
  contextFor(scopes?: readonly Scope[], actor?: string): ToolContext;
}

/**
 * The production wiring (SQLite, simulated clock, audit log) on an in-memory
 * database seeded with `world`, with simulated time moved to `now` if given.
 */
export function seededApp(
  world: FleetWorld,
  now?: Date,
  onInternalError: ToolContext['onInternalError'] = () => undefined,
): SeededApp {
  const db = openDatabase(':memory:');
  seedDatabase(db, world);
  const systemClock = new FixedClock(WALL_CLOCK_START);
  const app = buildApp({ db, systemClock, onInternalError });
  if (now) systemClock.advanceMinutes((now.getTime() - app.clock.now().getTime()) / 60_000);
  return {
    db,
    app,
    systemClock,
    onInternalError,
    contextFor: (scopes = ['fleet:read'], actor = STDIO_ACTOR) =>
      app.contextFor(principalOf(actor, scopes)),
  };
}
