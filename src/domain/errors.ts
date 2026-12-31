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

export class RouteNotFoundError extends DomainError {
  readonly code = 'route_not_found';

  constructor(routeId: string) {
    super(`route ${routeId} does not exist`);
  }
}

export class DeliveryNotFoundError extends DomainError {
  readonly code = 'delivery_not_found';

  constructor(deliveryId: string) {
    super(`delivery ${deliveryId} does not exist`);
  }
}

export class AlertNotFoundError extends DomainError {
  readonly code = 'alert_not_found';

  constructor(alertId: string) {
    super(`alert ${alertId} does not exist`);
  }
}

export class RouteAlreadyStartedError extends DomainError {
  readonly code = 'route_already_started';

  constructor(routeId: string) {
    super(`route ${routeId} has already departed and can no longer be assigned`);
  }
}

export class TruckUnavailableError extends DomainError {
  readonly code = 'truck_unavailable';
}

export class RefrigerationRequiredError extends DomainError {
  readonly code = 'refrigeration_required';

  constructor(routeId: string, truckId: string) {
    super(`route ${routeId} requires refrigeration and truck ${truckId} is not refrigerated`);
  }
}

export class DriverUnavailableError extends DomainError {
  readonly code = 'driver_unavailable';
}

export class NoChangeError extends DomainError {
  readonly code = 'no_change';
}

export class InvalidWindowError extends DomainError {
  readonly code = 'invalid_window';
}

export class DeliveryNotReschedulableError extends DomainError {
  readonly code = 'delivery_not_reschedulable';

  constructor(deliveryId: string) {
    super(`delivery ${deliveryId} can no longer be rescheduled: its planned arrival has passed`);
  }
}

export class AlertAlreadyAcknowledgedError extends DomainError {
  readonly code = 'alert_already_acknowledged';

  constructor(alertId: string) {
    super(`alert ${alertId} has already been acknowledged`);
  }
}
