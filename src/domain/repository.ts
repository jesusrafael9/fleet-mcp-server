import type {
  Delivery,
  Depot,
  Driver,
  IsoDate,
  IsoTimestamp,
  Route,
  Shift,
  TemperatureAlert,
  TemperatureReading,
  Truck,
} from './types.js';

export interface RouteFilter {
  fromDate: IsoDate;
  toDate: IsoDate;
  driverId?: string;
}

export interface AlertFilter {
  /** Only alerts that had already started at this instant. */
  startedAtOrBefore: IsoTimestamp;
  since?: IsoTimestamp;
  openOnly?: boolean;
}

/**
 * Read access to fleet state. Implementations return plain data and apply no
 * business rules; both date and timestamp bounds are inclusive.
 */
export interface FleetRepository {
  getDepot(): Depot;
  listTrucks(): Truck[];
  getTruck(id: string): Truck | undefined;
  getDriver(id: string): Driver | undefined;
  /** Ordered by date, then id. */
  listRoutes(filter: RouteFilter): Route[];
  listDeliveries(routeIds: readonly string[]): Delivery[];
  listShifts(driverId: string, fromDate: IsoDate, toDate: IsoDate): Shift[];
  /** Ordered by time, oldest first. */
  listReadings(truckId: string, from: IsoTimestamp, to: IsoTimestamp): TemperatureReading[];
  getLatestReading(truckId: string, atOrBefore: IsoTimestamp): TemperatureReading | undefined;
  /** Ordered by start time, oldest first. */
  listAlerts(filter: AlertFilter): TemperatureAlert[];
}
