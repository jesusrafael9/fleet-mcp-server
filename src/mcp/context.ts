import type { FleetRepository } from '../domain/repository.js';
import type { Clock } from '../simulator/clock.js';

/** Everything a tool may touch. No shell, filesystem or network access is reachable from here. */
export interface ToolContext {
  repo: FleetRepository;
  clock: Clock;
  /** Operator-side sink for unexpected failures; their details never reach the client. */
  onInternalError: (tool: string, error: unknown) => void;
}
