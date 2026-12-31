import type { FleetRepository } from '../domain/repository.js';
import type { IsoDate } from '../domain/types.js';
import type { AuditLog } from '../security/audit.js';
import type { ConfirmationStore } from '../security/confirmation.js';
import type { Principal } from '../security/scopes.js';
import type { Clock } from '../simulator/clock.js';

/**
 * Everything a tool, resource or prompt may touch. No shell, filesystem or
 * network access is reachable from here.
 */
export interface ToolContext {
  /** Who this server instance is serving; fixed for its whole life. */
  principal: Principal;
  repo: FleetRepository;
  /** Simulated time: what `as_of` and every fleet query refer to. */
  clock: Clock;
  /** Real time, for what must not depend on the simulation: audit timestamps and expiries. */
  wallClock: Clock;
  audit: AuditLog;
  confirmations: ConfirmationStore;
  /**
   * Runs `work` atomically over the repository and the confirmation store:
   * if it throws, nothing it wrote remains.
   */
  transaction: <Result>(work: () => Result) => Result;
  /** First and last day that have simulated data. */
  window: { firstDate: IsoDate; lastDate: IsoDate };
  /** Operator-side sink for unexpected failures; their details never reach the client. */
  onInternalError: (source: string, error: unknown) => void;
}
