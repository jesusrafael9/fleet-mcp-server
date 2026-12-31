import type { AlertFilter, FleetRepository, RouteFilter } from '../../src/domain/repository.js';
import type {
  AlertAcknowledgement,
  Delivery,
  Depot,
  Driver,
  FleetWorld,
  Route,
  Shift,
  TemperatureAlert,
  TemperatureReading,
  Truck,
} from '../../src/domain/types.js';

/** Repository over a generated world held in memory. Reference implementation for tests. */
export class WorldRepository implements FleetRepository {
  readonly #world: FleetWorld;

  constructor(world: FleetWorld) {
    this.#world = structuredClone(world);
  }

  getDepot(): Depot {
    return this.#world.depot;
  }

  listTrucks(): Truck[] {
    return this.#world.trucks;
  }

  getTruck(id: string): Truck | undefined {
    return this.#world.trucks.find((t) => t.id === id);
  }

  getDriver(id: string): Driver | undefined {
    return this.#world.drivers.find((d) => d.id === id);
  }

  listRoutes(filter: RouteFilter): Route[] {
    return this.#world.routes
      .filter(
        (r) =>
          r.date >= filter.fromDate &&
          r.date <= filter.toDate &&
          (filter.driverId === undefined || r.driverId === filter.driverId),
      )
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  listDeliveries(routeIds: readonly string[]): Delivery[] {
    return this.#world.deliveries.filter((d) => routeIds.includes(d.routeId));
  }

  listShifts(driverId: string, fromDate: string, toDate: string): Shift[] {
    return this.#world.shifts.filter(
      (s) => s.driverId === driverId && s.date >= fromDate && s.date <= toDate,
    );
  }

  listReadings(truckId: string, from: string, to: string): TemperatureReading[] {
    return this.#world.readings.filter((r) => r.truckId === truckId && r.ts >= from && r.ts <= to);
  }

  getLatestReading(truckId: string, atOrBefore: string): TemperatureReading | undefined {
    return this.#world.readings.findLast((r) => r.truckId === truckId && r.ts <= atOrBefore);
  }

  listAlerts(filter: AlertFilter): TemperatureAlert[] {
    return this.#world.alerts.filter(
      (a) =>
        a.startedAt <= filter.startedAtOrBefore &&
        (filter.since === undefined || a.startedAt >= filter.since) &&
        (filter.openOnly !== true || !a.acknowledged),
    );
  }

  getRoute(id: string): Route | undefined {
    return this.#world.routes.find((r) => r.id === id);
  }

  getDelivery(id: string): Delivery | undefined {
    return this.#world.deliveries.find((d) => d.id === id);
  }

  getAlert(id: string): TemperatureAlert | undefined {
    return this.#world.alerts.find((a) => a.id === id);
  }

  assignRoute(routeId: string, truckId: string, driverId: string): void {
    Object.assign(this.#existing(this.getRoute(routeId)), { truckId, driverId });
  }

  rescheduleDelivery(deliveryId: string, windowStart: string, windowEnd: string): void {
    Object.assign(this.#existing(this.getDelivery(deliveryId)), { windowStart, windowEnd });
  }

  acknowledgeAlert(alertId: string, acknowledgement: AlertAcknowledgement): void {
    Object.assign(this.#existing(this.getAlert(alertId)), { acknowledged: true, acknowledgement });
  }

  #existing<T>(entity: T | undefined): T {
    if (!entity) throw new Error('the write did not change exactly one row');
    return entity;
  }
}
