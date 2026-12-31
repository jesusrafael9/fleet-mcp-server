import type { Database } from 'better-sqlite3';
import type { FleetWorld } from '../domain/types.js';

// Children before parents, so foreign keys hold while wiping. Pending and
// spent confirmations go too: they describe changes to the fleet being
// replaced. The audit log stays.
const TABLES_IN_DELETE_ORDER = [
  'confirmations',
  'temperature_alerts',
  'temperature_readings',
  'deliveries',
  'stops',
  'routes',
  'shifts',
  'drivers',
  'trucks',
  'meta',
] as const;

const flag = (value: boolean): number => (value ? 1 : 0);

/**
 * Replaces the whole fleet state with `world`, in one transaction: either the
 * new world is fully stored or the previous one is left untouched.
 */
export function seedDatabase(db: Database, world: FleetWorld): void {
  const insertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  const insertTruck = db.prepare(
    `INSERT INTO trucks (id, plate, model, refrigerated, temp_min_c, temp_max_c, in_maintenance)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertDriver = db.prepare('INSERT INTO drivers (id, name, license_class) VALUES (?, ?, ?)');
  const insertShift = db.prepare(
    'INSERT INTO shifts (driver_id, date, start_at, end_at) VALUES (?, ?, ?, ?)',
  );
  const insertRoute = db.prepare(
    `INSERT INTO routes (id, date, requires_refrigeration, truck_id, driver_id)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const insertStop = db.prepare(
    `INSERT INTO stops (route_id, seq, name, lat, lon, arrive_at, depart_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertDelivery = db.prepare(
    `INSERT INTO deliveries (id, route_id, stop_seq, customer, window_start, window_end)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const insertReading = db.prepare(
    'INSERT INTO temperature_readings (truck_id, ts, celsius) VALUES (?, ?, ?)',
  );
  const insertAlert = db.prepare(
    `INSERT INTO temperature_alerts
       (id, truck_id, started_at, ended_at, duration_min, peak_c, max_deviation_c,
        severity, acknowledged, note, acknowledged_at, acknowledged_by, ack_note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const seed = db.transaction(() => {
    for (const table of TABLES_IN_DELETE_ORDER) db.exec(`DELETE FROM ${table}`);

    insertMeta.run('seed', String(world.seed));
    insertMeta.run('epoch', world.epoch);
    insertMeta.run('days', String(world.days));
    insertMeta.run('depot', JSON.stringify(world.depot));

    for (const t of world.trucks) {
      insertTruck.run(
        t.id,
        t.plate,
        t.model,
        flag(t.refrigerated),
        t.tempRange?.minC ?? null,
        t.tempRange?.maxC ?? null,
        flag(t.inMaintenance),
      );
    }
    for (const d of world.drivers) insertDriver.run(d.id, d.name, d.licenseClass);
    for (const s of world.shifts) insertShift.run(s.driverId, s.date, s.startAt, s.endAt);
    for (const r of world.routes) {
      insertRoute.run(r.id, r.date, flag(r.requiresRefrigeration), r.truckId, r.driverId);
      for (const s of r.stops) {
        insertStop.run(r.id, s.seq, s.name, s.lat, s.lon, s.arriveAt, s.departAt);
      }
    }
    for (const d of world.deliveries) {
      insertDelivery.run(d.id, d.routeId, d.stopSeq, d.customer, d.windowStart, d.windowEnd);
    }
    for (const r of world.readings) insertReading.run(r.truckId, r.ts, r.celsius);
    for (const a of world.alerts) {
      insertAlert.run(
        a.id,
        a.truckId,
        a.startedAt,
        a.endedAt,
        a.durationMin,
        a.peakC,
        a.maxDeviationC,
        a.severity,
        flag(a.acknowledged),
        a.note,
        a.acknowledgement?.at ?? null,
        a.acknowledgement?.by ?? null,
        a.acknowledgement?.note ?? null,
      );
    }
  });

  seed();
}
