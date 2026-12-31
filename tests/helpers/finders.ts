import type {
  Delivery,
  Driver,
  FleetWorld,
  Route,
  TemperatureAlert,
  Truck,
} from '../../src/domain/types.js';

/** Fails loudly when the generated world lacks what a test needs, instead of testing nothing. */
export function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`test data is missing ${what}`);
  return value;
}

export const departure = (route: Route): string => must(route.stops[0], 'a first stop').departAt;

const routesOn = (world: FleetWorld, date: string): Route[] =>
  world.routes.filter((r) => r.date === date);

/** Trucks that could take `route`: right kind, out of the workshop, free that day. */
export function freeTrucksFor(world: FleetWorld, route: Route): Truck[] {
  const busy = new Set(routesOn(world, route.date).map((r) => r.truckId));
  return world.trucks.filter(
    (t) => !t.inMaintenance && !busy.has(t.id) && (t.refrigerated || !route.requiresRefrigeration),
  );
}

/** Drivers with a shift on the day of `route` and no route yet. */
export function freeDriversFor(world: FleetWorld, route: Route): Driver[] {
  const busy = new Set(routesOn(world, route.date).map((r) => r.driverId));
  const onShift = new Set(world.shifts.filter((s) => s.date === route.date).map((s) => s.driverId));
  return world.drivers.filter((d) => onShift.has(d.id) && !busy.has(d.id));
}

export interface Assignable {
  route: Route;
  truck: Truck;
  driver: Driver;
}

/** A route that departs after `now` and has no truck yet, with a truck and a driver that can take it. */
export function findAssignable(world: FleetWorld, now: Date, refrigerated = false): Assignable {
  for (const route of world.routes) {
    if (route.truckId !== null || departure(route) <= now.toISOString()) continue;
    if (route.requiresRefrigeration !== refrigerated) continue;
    const truck = freeTrucksFor(world, route)[0];
    const driver = freeDriversFor(world, route)[0];
    if (truck && driver) return { route, truck, driver };
  }
  throw new Error('test data is missing an assignable route');
}

export interface Reassignment {
  alert: TemperatureAlert;
  /** The next route of the truck with the excursion, not departed when the alert starts. */
  route: Route;
  /** Another refrigerated truck that is free that day. */
  replacement: Truck;
}

/**
 * A critical excursion on a truck that still has a refrigerated route ahead,
 * and a free refrigerated truck that could take that route over.
 */
export function findReassignment(world: FleetWorld): Reassignment {
  for (const alert of world.alerts) {
    if (alert.severity !== 'critical') continue;
    const route = world.routes.find(
      (r) =>
        r.truckId === alert.truckId &&
        r.driverId !== null &&
        r.requiresRefrigeration &&
        r.date > alert.startedAt.slice(0, 10),
    );
    const replacement = route && freeTrucksFor(world, route).find((t) => t.refrigerated);
    if (route && replacement) return { alert, route, replacement };
  }
  throw new Error('test data is missing a critical alert with a route to reassign');
}

/** A delivery whose planned arrival is after `now`, with that arrival. */
export function findFutureDelivery(
  world: FleetWorld,
  now: Date,
): { delivery: Delivery; route: Route; arriveAt: string } {
  for (const delivery of world.deliveries) {
    const route = must(
      world.routes.find((r) => r.id === delivery.routeId),
      'the route of a delivery',
    );
    const stop = must(
      route.stops.find((s) => s.seq === delivery.stopSeq),
      'the stop of a delivery',
    );
    if (stop.arriveAt > now.toISOString()) return { delivery, route, arriveAt: stop.arriveAt };
  }
  throw new Error('test data is missing a delivery in the future');
}
