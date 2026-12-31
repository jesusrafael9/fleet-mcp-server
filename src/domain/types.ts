/** All timestamps are ISO 8601 strings in UTC; all dates are `YYYY-MM-DD`. */
export type IsoTimestamp = string;
export type IsoDate = string;

export interface TemperatureRange {
  minC: number;
  maxC: number;
}

export interface Depot {
  name: string;
  lat: number;
  lon: number;
}

export interface Truck {
  id: string;
  plate: string;
  model: string;
  refrigerated: boolean;
  tempRange: TemperatureRange | null;
  inMaintenance: boolean;
}

export interface Driver {
  id: string;
  /** Free text: must be treated as untrusted content by the MCP layer. */
  name: string;
  licenseClass: string;
}

export interface Shift {
  driverId: string;
  date: IsoDate;
  startAt: IsoTimestamp;
  endAt: IsoTimestamp;
}

export interface Stop {
  seq: number;
  /** Free text: must be treated as untrusted content by the MCP layer. */
  name: string;
  lat: number;
  lon: number;
  arriveAt: IsoTimestamp;
  departAt: IsoTimestamp;
}

export interface Route {
  id: string;
  date: IsoDate;
  requiresRefrigeration: boolean;
  truckId: string | null;
  driverId: string | null;
  /** First stop is the depot; the rest are delivery stops in visiting order. */
  stops: Stop[];
}

export interface Delivery {
  id: string;
  routeId: string;
  stopSeq: number;
  /** Free text: must be treated as untrusted content by the MCP layer. */
  customer: string;
  windowStart: IsoTimestamp;
  windowEnd: IsoTimestamp;
}

export interface TemperatureReading {
  truckId: string;
  ts: IsoTimestamp;
  celsius: number;
}

export type AlertSeverity = 'warning' | 'critical';

export interface AlertAcknowledgement {
  /** Simulated time at which the alert was acknowledged. */
  at: IsoTimestamp;
  /** Who did it: the actor label of the client, assigned by the server. */
  by: string;
  /** Free text: must be treated as untrusted content by the MCP layer. */
  note: string;
}

export interface TemperatureAlert {
  id: string;
  truckId: string;
  startedAt: IsoTimestamp;
  /** Timestamp of the first in-range reading after the excursion; null while ongoing. */
  endedAt: IsoTimestamp | null;
  durationMin: number;
  peakC: number;
  maxDeviationC: number;
  severity: AlertSeverity;
  acknowledged: boolean;
  /** Set exactly when `acknowledged` is true. */
  acknowledgement: AlertAcknowledgement | null;
  /** Free text: must be treated as untrusted content by the MCP layer. */
  note: string | null;
}

/** Everything the simulator produces for one seed and one time window. */
export interface FleetWorld {
  seed: number;
  epoch: IsoTimestamp;
  days: number;
  depot: Depot;
  trucks: Truck[];
  drivers: Driver[];
  shifts: Shift[];
  routes: Route[];
  deliveries: Delivery[];
  readings: TemperatureReading[];
  alerts: TemperatureAlert[];
}
