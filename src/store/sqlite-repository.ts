import type { Database } from 'better-sqlite3';
import type { AlertFilter, FleetRepository, RouteFilter } from '../domain/repository.js';
import type {
  AlertAcknowledgement,
  AlertSeverity,
  Delivery,
  Depot,
  Driver,
  Route,
  Shift,
  Stop,
  TemperatureAlert,
  TemperatureReading,
  Truck,
} from '../domain/types.js';

interface TruckRow {
  id: string;
  plate: string;
  model: string;
  refrigerated: number;
  temp_min_c: number | null;
  temp_max_c: number | null;
  in_maintenance: number;
}

interface RouteRow {
  id: string;
  date: string;
  requires_refrigeration: number;
  truck_id: string | null;
  driver_id: string | null;
}

interface StopRow {
  route_id: string;
  seq: number;
  name: string;
  lat: number;
  lon: number;
  arrive_at: string;
  depart_at: string;
}

interface AlertRow {
  id: string;
  truck_id: string;
  started_at: string;
  ended_at: string | null;
  duration_min: number;
  peak_c: number;
  max_deviation_c: number;
  severity: AlertSeverity;
  acknowledged: number;
  note: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  ack_note: string | null;
}

const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

function toTruck(row: TruckRow): Truck {
  return {
    id: row.id,
    plate: row.plate,
    model: row.model,
    refrigerated: row.refrigerated === 1,
    tempRange:
      row.temp_min_c !== null && row.temp_max_c !== null
        ? { minC: row.temp_min_c, maxC: row.temp_max_c }
        : null,
    inMaintenance: row.in_maintenance === 1,
  };
}

function toAlert(row: AlertRow): TemperatureAlert {
  return {
    id: row.id,
    truckId: row.truck_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMin: row.duration_min,
    peakC: row.peak_c,
    maxDeviationC: row.max_deviation_c,
    severity: row.severity,
    acknowledged: row.acknowledged === 1,
    acknowledgement:
      row.acknowledged_at !== null && row.acknowledged_by !== null && row.ack_note !== null
        ? { at: row.acknowledged_at, by: row.acknowledged_by, note: row.ack_note }
        : null,
    note: row.note,
  };
}

/** FleetRepository over SQLite. Every value reaches SQL as a bound parameter. */
export class SqliteFleetRepository implements FleetRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  getDepot(): Depot {
    const row = this.#db
      .prepare<[], { value: string }>(`SELECT value FROM meta WHERE key = 'depot'`)
      .get();
    if (!row) throw new Error('the database has not been seeded');
    return JSON.parse(row.value) as Depot;
  }

  listTrucks(): Truck[] {
    return this.#db.prepare<[], TruckRow>('SELECT * FROM trucks ORDER BY id').all().map(toTruck);
  }

  getTruck(id: string): Truck | undefined {
    const row = this.#db.prepare<[string], TruckRow>('SELECT * FROM trucks WHERE id = ?').get(id);
    return row ? toTruck(row) : undefined;
  }

  getDriver(id: string): Driver | undefined {
    return this.#db
      .prepare<[string], Driver>(
        'SELECT id, name, license_class AS licenseClass FROM drivers WHERE id = ?',
      )
      .get(id);
  }

  listRoutes(filter: RouteFilter): Route[] {
    const rows = this.#db
      .prepare<[string, string, string | null, string | null], RouteRow>(
        `SELECT * FROM routes
         WHERE date BETWEEN ? AND ? AND (? IS NULL OR driver_id = ?)
         ORDER BY date, id`,
      )
      .all(filter.fromDate, filter.toDate, filter.driverId ?? null, filter.driverId ?? null);
    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    const stops = this.#db
      .prepare<string[], StopRow>(
        `SELECT * FROM stops WHERE route_id IN (${placeholders(ids.length)}) ORDER BY route_id, seq`,
      )
      .all(...ids);

    const stopsByRoute = new Map<string, Stop[]>();
    for (const s of stops) {
      const list = stopsByRoute.get(s.route_id) ?? [];
      list.push({
        seq: s.seq,
        name: s.name,
        lat: s.lat,
        lon: s.lon,
        arriveAt: s.arrive_at,
        departAt: s.depart_at,
      });
      stopsByRoute.set(s.route_id, list);
    }

    return rows.map((r) => ({
      id: r.id,
      date: r.date,
      requiresRefrigeration: r.requires_refrigeration === 1,
      truckId: r.truck_id,
      driverId: r.driver_id,
      stops: stopsByRoute.get(r.id) ?? [],
    }));
  }

  listDeliveries(routeIds: readonly string[]): Delivery[] {
    if (routeIds.length === 0) return [];
    return this.#db
      .prepare<string[], Delivery>(
        `SELECT id, route_id AS routeId, stop_seq AS stopSeq, customer,
                window_start AS windowStart, window_end AS windowEnd
         FROM deliveries
         WHERE route_id IN (${placeholders(routeIds.length)})
         ORDER BY route_id, stop_seq`,
      )
      .all(...routeIds);
  }

  listShifts(driverId: string, fromDate: string, toDate: string): Shift[] {
    return this.#db
      .prepare<[string, string, string], Shift>(
        `SELECT driver_id AS driverId, date, start_at AS startAt, end_at AS endAt
         FROM shifts WHERE driver_id = ? AND date BETWEEN ? AND ? ORDER BY date`,
      )
      .all(driverId, fromDate, toDate);
  }

  listReadings(truckId: string, from: string, to: string): TemperatureReading[] {
    return this.#db
      .prepare<[string, string, string], TemperatureReading>(
        `SELECT truck_id AS truckId, ts, celsius
         FROM temperature_readings WHERE truck_id = ? AND ts BETWEEN ? AND ? ORDER BY ts`,
      )
      .all(truckId, from, to);
  }

  getLatestReading(truckId: string, atOrBefore: string): TemperatureReading | undefined {
    return this.#db
      .prepare<[string, string], TemperatureReading>(
        `SELECT truck_id AS truckId, ts, celsius
         FROM temperature_readings WHERE truck_id = ? AND ts <= ? ORDER BY ts DESC LIMIT 1`,
      )
      .get(truckId, atOrBefore);
  }

  listAlerts(filter: AlertFilter): TemperatureAlert[] {
    const since = filter.since ?? null;
    return this.#db
      .prepare<[string, string | null, string | null, number], AlertRow>(
        `SELECT * FROM temperature_alerts
         WHERE started_at <= ?
           AND (? IS NULL OR started_at >= ?)
           AND (? = 0 OR acknowledged = 0)
         ORDER BY id`,
      )
      .all(filter.startedAtOrBefore, since, since, filter.openOnly === true ? 1 : 0)
      .map(toAlert);
  }

  getRoute(id: string): Route | undefined {
    const row = this.#db
      .prepare<[string], { date: string }>('SELECT date FROM routes WHERE id = ?')
      .get(id);
    if (!row) return undefined;
    return this.listRoutes({ fromDate: row.date, toDate: row.date }).find((r) => r.id === id);
  }

  getDelivery(id: string): Delivery | undefined {
    return this.#db
      .prepare<[string], Delivery>(
        `SELECT id, route_id AS routeId, stop_seq AS stopSeq, customer,
                window_start AS windowStart, window_end AS windowEnd
         FROM deliveries WHERE id = ?`,
      )
      .get(id);
  }

  getAlert(id: string): TemperatureAlert | undefined {
    const row = this.#db
      .prepare<[string], AlertRow>('SELECT * FROM temperature_alerts WHERE id = ?')
      .get(id);
    return row ? toAlert(row) : undefined;
  }

  assignRoute(routeId: string, truckId: string, driverId: string): void {
    this.#changeOne(
      this.#db
        .prepare('UPDATE routes SET truck_id = ?, driver_id = ? WHERE id = ?')
        .run(truckId, driverId, routeId),
    );
  }

  rescheduleDelivery(deliveryId: string, windowStart: string, windowEnd: string): void {
    this.#changeOne(
      this.#db
        .prepare('UPDATE deliveries SET window_start = ?, window_end = ? WHERE id = ?')
        .run(windowStart, windowEnd, deliveryId),
    );
  }

  acknowledgeAlert(alertId: string, acknowledgement: AlertAcknowledgement): void {
    this.#changeOne(
      this.#db
        .prepare(
          `UPDATE temperature_alerts
           SET acknowledged = 1, acknowledged_at = ?, acknowledged_by = ?, ack_note = ?
           WHERE id = ?`,
        )
        .run(acknowledgement.at, acknowledgement.by, acknowledgement.note, alertId),
    );
  }

  /** A write that touches no row means the command and the storage disagree: fail loudly. */
  #changeOne(result: { changes: number }): void {
    if (result.changes !== 1) throw new Error('the write did not change exactly one row');
  }
}
