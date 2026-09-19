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

export class TruckNotFoundError extends DomainError {
  readonly code = 'truck_not_found';

  constructor(truckId: string) {
    super(`truck ${truckId} does not exist`);
  }
}

export class DriverNotFoundError extends DomainError {
  readonly code = 'driver_not_found';

  constructor(driverId: string) {
    super(`driver ${driverId} does not exist`);
  }
}

export class NotRefrigeratedError extends DomainError {
  readonly code = 'not_refrigerated';

  constructor(truckId: string) {
    super(`truck ${truckId} is not refrigerated and has no temperature readings`);
  }
}

export class InvalidRangeError extends DomainError {
  readonly code = 'invalid_range';
}

export class InvalidWeekError extends DomainError {
  readonly code = 'invalid_week';

  constructor() {
    super('week must be an existing ISO week, formatted as YYYY-Www');
  }
}
