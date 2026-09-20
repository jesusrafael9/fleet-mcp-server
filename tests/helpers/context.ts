import type { FleetRepository } from '../../src/domain/repository.js';
import type { FleetWorld } from '../../src/domain/types.js';
import type { ToolContext } from '../../src/mcp/context.js';
import { FixedClock } from '../../src/simulator/clock.js';
import { WorldRepository } from './world-repository.js';

const DAY_MS = 86_400_000;

export interface TestContextOptions {
  world: FleetWorld;
  now: Date;
  repo?: FleetRepository;
  onInternalError?: ToolContext['onInternalError'];
}

/** Context over an in-memory world and a clock frozen at `now`. */
export function testContext(options: TestContextOptions): ToolContext {
  const epochMs = Date.parse(options.world.epoch);
  return {
    repo: options.repo ?? new WorldRepository(options.world),
    clock: new FixedClock(options.now),
    window: {
      firstDate: new Date(epochMs).toISOString().slice(0, 10),
      lastDate: new Date(epochMs + (options.world.days - 1) * DAY_MS).toISOString().slice(0, 10),
    },
    onInternalError: options.onInternalError ?? (() => undefined),
  };
}
