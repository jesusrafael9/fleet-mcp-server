import type { FleetRepository } from '../domain/repository.js';
import type { IsoDate } from '../domain/types.js';
import type { Clock } from '../simulator/clock.js';

/**
 * Everything a tool, resource or prompt may touch. No shell, filesystem or
 * network access is reachable from here.
 */
export interface ToolContext {
  repo: FleetRepository;
  clock: Clock;
  /** First and last day that have simulated data. */
  window: { firstDate: IsoDate; lastDate: IsoDate };
  /** Operator-side sink for unexpected failures; their details never reach the client. */
  onInternalError: (source: string, error: unknown) => void;
}
