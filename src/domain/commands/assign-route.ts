import {
  DriverNotFoundError,
  DriverUnavailableError,
  NoChangeError,
  RefrigerationRequiredError,
  RouteAlreadyStartedError,
  RouteNotFoundError,
  TruckNotFoundError,
  TruckUnavailableError,
} from '../errors.js';
import type { FleetRepository } from '../repository.js';
import type { IsoDate, IsoTimestamp } from '../types.js';

export interface AssignRouteInput {
  routeId: string;
  truckId: string;
  driverId: string;
}

/** What assigning the route would change, already checked against every rule. */
export interface RouteAssignment {
  routeId: string;
  date: IsoDate;
  departAt: IsoTimestamp;
  requiresRefrigeration: boolean;
  truckId: string;
  driverId: string;
  previousTruckId: string | null;
  previousDriverId: string | null;
}

/**
 * Checks whether a truck and a driver can take a route, and describes the
 * change without making it. Rules: the route has not departed; the truck is
 * not in the workshop, is refrigerated if the route needs it and has no other
 * route that day; the driver has a shift that day and no other route.
 */
export function planRouteAssignment(
  repo: FleetRepository,
  now: Date,
  input: AssignRouteInput,
): RouteAssignment {
  const route = repo.getRoute(input.routeId);
  if (!route) throw new RouteNotFoundError(input.routeId);
  const departAt = route.stops[0]?.departAt;
  if (departAt === undefined || Date.parse(departAt) <= now.getTime()) {
    throw new RouteAlreadyStartedError(route.id);
  }

  const truck = repo.getTruck(input.truckId);
  if (!truck) throw new TruckNotFoundError(input.truckId);
  const driver = repo.getDriver(input.driverId);
  if (!driver) throw new DriverNotFoundError(input.driverId);

  if (route.truckId === truck.id && route.driverId === driver.id) {
    throw new NoChangeError(
      `route ${route.id} is already assigned to truck ${truck.id} and driver ${driver.id}`,
    );
  }
  if (truck.inMaintenance) {
    throw new TruckUnavailableError(`truck ${truck.id} is in maintenance`);
  }
  if (route.requiresRefrigeration && !truck.refrigerated) {
    throw new RefrigerationRequiredError(route.id, truck.id);
  }

  const sameDay = repo
    .listRoutes({ fromDate: route.date, toDate: route.date })
    .filter((other) => other.id !== route.id);
  const truckBusyOn = sameDay.find((other) => other.truckId === truck.id);
  if (truckBusyOn) {
    throw new TruckUnavailableError(
      `truck ${truck.id} is already assigned to route ${truckBusyOn.id} on ${route.date}`,
    );
  }
  if (repo.listShifts(driver.id, route.date, route.date).length === 0) {
    throw new DriverUnavailableError(`driver ${driver.id} has no shift on ${route.date}`);
  }
  const driverBusyOn = sameDay.find((other) => other.driverId === driver.id);
  if (driverBusyOn) {
    throw new DriverUnavailableError(
      `driver ${driver.id} is already assigned to route ${driverBusyOn.id} on ${route.date}`,
    );
  }

  return {
    routeId: route.id,
    date: route.date,
    departAt,
    requiresRefrigeration: route.requiresRefrigeration,
    truckId: truck.id,
    driverId: driver.id,
    previousTruckId: route.truckId,
    previousDriverId: route.driverId,
  };
}

/** Checks the rules against the current state and, if they hold, makes the change. */
export function assignRoute(
  repo: FleetRepository,
  now: Date,
  input: AssignRouteInput,
): RouteAssignment {
  const assignment = planRouteAssignment(repo, now, input);
  repo.assignRoute(assignment.routeId, assignment.truckId, assignment.driverId);
  return assignment;
}
