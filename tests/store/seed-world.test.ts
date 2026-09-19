import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Database } from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { generateFleet } from '../../src/simulator/generate.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';
import { SqliteFleetRepository } from '../../src/store/sqlite-repository.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });

const TABLES = [
  'meta',
  'trucks',
  'drivers',
  'shifts',
  'routes',
  'stops',
  'deliveries',
  'temperature_readings',
  'temperature_alerts',
] as const;

const count = (db: Database, table: string): number => {
  const row = db.prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).get();
  return row?.n ?? -1;
};

const dump = (db: Database): unknown[] =>
  TABLES.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all());

describe('seedDatabase', () => {
  it('stores every entity of the generated world', () => {
    const db = openDatabase(':memory:');
    seedDatabase(db, world);
    expect(count(db, 'trucks')).toBe(12);
    expect(count(db, 'drivers')).toBe(10);
    expect(count(db, 'shifts')).toBe(world.shifts.length);
    expect(count(db, 'routes')).toBe(56);
    expect(count(db, 'stops')).toBe(world.routes.reduce((sum, r) => sum + r.stops.length, 0));
    expect(count(db, 'deliveries')).toBe(world.deliveries.length);
    expect(count(db, 'temperature_readings')).toBe(5 * 7 * 288);
    expect(count(db, 'temperature_alerts')).toBe(world.alerts.length);
  });

  it('gives back exactly what the simulator produced', () => {
    const db = openDatabase(':memory:');
    seedDatabase(db, world);
    const repo = new SqliteFleetRepository(db);
    expect(repo.getDepot()).toEqual(world.depot);
    expect(repo.listTrucks()).toEqual(world.trucks);
    expect(repo.listRoutes({ fromDate: '2026-01-01', toDate: '2026-01-31' })).toEqual(
      [...world.routes].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    );
    expect(repo.listAlerts({ startedAtOrBefore: '2030-01-01T00:00:00.000Z' })).toEqual(
      world.alerts,
    );
    for (const driver of world.drivers) expect(repo.getDriver(driver.id)).toEqual(driver);
  });

  it('produces identical databases for the same seed', () => {
    const a = openDatabase(':memory:');
    const b = openDatabase(':memory:');
    seedDatabase(a, world);
    seedDatabase(b, generateFleet({ seed: 42, epoch: EPOCH }));
    expect(dump(a)).toEqual(dump(b));
  });

  it('replaces previous data instead of piling up when run again', () => {
    const db = openDatabase(':memory:');
    seedDatabase(db, world);
    const first = dump(db);
    seedDatabase(db, world);
    expect(dump(db)).toEqual(first);

    seedDatabase(db, generateFleet({ seed: 7, epoch: EPOCH }));
    expect(count(db, 'trucks')).toBe(12);
    expect(dump(db)).not.toEqual(first);
  });

  it('rolls back completely if seeding fails halfway', () => {
    const db = openDatabase(':memory:');
    seedDatabase(db, world);
    const before = dump(db);
    const broken = {
      ...generateFleet({ seed: 7, epoch: EPOCH }),
      alerts: [...world.alerts, ...world.alerts],
    };
    expect(() => {
      seedDatabase(db, broken);
    }).toThrow();
    expect(dump(db)).toEqual(before);
  });
});

describe('openDatabase', () => {
  it('enforces foreign keys', () => {
    const db = openDatabase(':memory:');
    expect(() =>
      db
        .prepare(
          `INSERT INTO routes (id, date, requires_refrigeration, truck_id, driver_id)
           VALUES ('R-X', '2026-01-05', 0, 'T-99', NULL)`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY/);
  });

  it('creates missing folders and keeps the data when the file is opened again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-db-'));
    try {
      const path = join(dir, 'nested', 'fleet.db');
      const first = openDatabase(path);
      seedDatabase(first, world);
      first.close();

      const second = openDatabase(path);
      expect(count(second, 'trucks')).toBe(12);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
