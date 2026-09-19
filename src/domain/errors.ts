/**
 * Base class for expected, typed failures. `code` is stable and safe to show
 * to an MCP client; `message` must never contain internals.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidRouteError extends DomainError {
  readonly code = 'invalid_route';
}
