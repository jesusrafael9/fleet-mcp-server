import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectExcursions } from '../../src/domain/excursions.js';
import type { FleetWorld, Route } from '../../src/domain/types.js';
import { generateFleet } from '../../src/simulator/generate.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const DAY_MS = 86_400_000;

const fingerprint = (world: FleetWorld): string =>
  createHash('sha256').update(JSON.stringify(world)).digest('hex');

const world = generateFleet({ seed: 42, epoch: EPOCH });

const routeWindow = (route: Route): [number, number] => {
  const first = route.stops[0];
  const last = route.stops[route.stops.length - 1];
  if (!first || !last) throw new Error(`route ${route.id} has no stops`);
  return [Date.parse(first.departAt), Date.parse(last.departAt)];
};

describe('generateFleet: determinism', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives identical data for two runs with the same seed', () => {
    const again = generateFleet({ seed: 42, epoch: EPOCH });
    expect(again).toEqual(world);
    expect(fingerprint(again)).toBe(fingerprint(world));
  });

  it('gives different data for a different seed', () => {
    expect(fingerprint(generateFleet({ seed: 43, epoch: EPOCH }))).not.toBe(fingerprint(world));
  });

  it('does not depend on the real time of day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2031-03-09T23:59:00.000Z'));
    const later = generateFleet({ seed: 42, epoch: EPOCH });
    expect(fingerprint(later)).toBe(fingerprint(world));
  });
});

describe('generateFleet: fleet shape', () => {
  it('has 12 trucks, T-01 to T-12, 5 of them refrigerated with a 2-8 °C target', () => {
    expect(world.trucks.map((t) => t.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `T-${String(i + 1).padStart(2, '0')}`),
    );
    const reefers = world.trucks.filter((t) => t.refrigerated);
    expect(reefers).toHaveLength(5);
    for (const truck of reefers) expect(truck.tempRange).toEqual({ minC: 2, maxC: 8 });
    for (const truck of world.trucks.filter((t) => !t.refrigerated)) {
      expect(truck.tempRange).toBeNull();
    }
  });

  it('has 10 drivers with unique ids', () => {
    expect(new Set(world.drivers.map((d) => d.id)).size).toBe(10);
  });

  it('covers 7 days by default, with 8 routes per day', () => {
    expect(world.days).toBe(7);
    for (let day = 0; day < 7; day++) {
      const date = new Date(EPOCH.getTime() + day * DAY_MS).toISOString().slice(0, 10);
      expect(world.routes.filter((r) => r.date === date)).toHaveLength(8);
    }
    expect(new Set(world.routes.map((r) => r.id)).size).toBe(56);
  });
});

describe('generateFleet: routes and deliveries', () => {
  it('builds routes as a depot plus delivery stops with strictly advancing times', () => {
    for (const route of world.routes) {
      expect(route.stops.length).toBeGreaterThanOrEqual(4);
      expect(route.stops.map((s) => s.seq)).toEqual(route.stops.map((_, i) => i));
      for (const [i, stop] of route.stops.entries()) {
        expect(Date.parse(stop.departAt)).toBeGreaterThanOrEqual(Date.parse(stop.arriveAt));
        const previous = route.stops[i - 1];
        if (previous) {
          expect(Date.parse(stop.arriveAt)).toBeGreaterThan(Date.parse(previous.departAt));
        }
      }
    }
  });

  it('gives every delivery stop exactly one delivery whose window contains the planned arrival', () => {
    for (const route of world.routes) {
      for (const stop of route.stops.slice(1)) {
        const deliveries = world.deliveries.filter(
          (d) => d.routeId === route.id && d.stopSeq === stop.seq,
        );
        expect(deliveries).toHaveLength(1);
        const [delivery] = deliveries;
        if (!delivery) continue;
        expect(Date.parse(delivery.windowStart)).toBeLessThanOrEqual(Date.parse(stop.arriveAt));
        expect(Date.parse(delivery.windowEnd)).toBeGreaterThanOrEqual(Date.parse(stop.arriveAt));
      }
    }
    expect(new Set(world.deliveries.map((d) => d.id)).size).toBe(world.deliveries.length);
  });

  it('leaves some routes unassigned every day, and assigns truck and driver together', () => {
    for (const route of world.routes) {
      expect(route.truckId === null).toBe(route.driverId === null);
    }
    for (const date of new Set(world.routes.map((r) => r.date))) {
      const ofDay = world.routes.filter((r) => r.date === date);
      expect(ofDay.some((r) => r.truckId === null)).toBe(true);
      expect(ofDay.filter((r) => r.truckId !== null).length).toBeGreaterThanOrEqual(5);
    }
  });

  it('never uses a truck or a driver on two routes of the same day', () => {
    for (const date of new Set(world.routes.map((r) => r.date))) {
      const assigned = world.routes.filter((r) => r.date === date && r.truckId !== null);
      expect(new Set(assigned.map((r) => r.truckId)).size).toBe(assigned.length);
      expect(new Set(assigned.map((r) => r.driverId)).size).toBe(assigned.length);
    }
  });

  it('respects maintenance, refrigeration and driver shifts', () => {
    const trucks = new Map(world.trucks.map((t) => [t.id, t]));
    expect(world.trucks.some((t) => t.inMaintenance)).toBe(true);
    for (const route of world.routes) {
      if (route.truckId === null || route.driverId === null) continue;
      const truck = trucks.get(route.truckId);
      expect(truck?.inMaintenance).toBe(false);
      if (route.requiresRefrigeration) expect(truck?.refrigerated).toBe(true);

      const shift = world.shifts.find(
        (s) => s.driverId === route.driverId && s.date === route.date,
      );
      expect(shift, `driver ${route.driverId} has no shift on ${route.date}`).toBeDefined();
      if (!shift) continue;
      const [start, end] = routeWindow(route);
      expect(start).toBeGreaterThanOrEqual(Date.parse(shift.startAt));
      expect(end).toBeLessThanOrEqual(Date.parse(shift.endAt));
    }
    expect(world.routes.some((r) => r.requiresRefrigeration)).toBe(true);
  });
});

describe('generateFleet: temperature', () => {
  const reefers = world.trucks.filter((t) => t.refrigerated);

  it('records one reading every 5 minutes for refrigerated trucks only', () => {
    const reeferIds = new Set(reefers.map((t) => t.id));
    expect(world.readings.every((r) => reeferIds.has(r.truckId))).toBe(true);
    for (const truck of reefers) {
      const readings = world.readings.filter((r) => r.truckId === truck.id);
      expect(readings).toHaveLength(7 * 288);
      expect(readings[0]?.ts).toBe(EPOCH.toISOString());
      for (const [i, reading] of readings.entries()) {
        expect(Date.parse(reading.ts)).toBe(EPOCH.getTime() + i * 5 * 60_000);
      }
    }
  });

  it('keeps readings mostly in range, with occasional excursions on every reefer', () => {
    for (const truck of reefers) {
      const readings = world.readings.filter((r) => r.truckId === truck.id);
      const out = readings.filter((r) => r.celsius < 2 || r.celsius > 8);
      expect(out.length).toBeGreaterThan(0);
      expect(out.length / readings.length).toBeLessThan(0.05);
    }
  });

  it('raises exactly one alert per excursion found in the readings', () => {
    const expected = reefers.flatMap((truck) =>
      detectExcursions(
        world.readings.filter((r) => r.truckId === truck.id),
        { minC: 2, maxC: 8 },
      ).map((excursion) => ({ truckId: truck.id, ...excursion })),
    );
    expect(world.alerts.length).toBe(expected.length);
    for (const excursion of expected) {
      expect(world.alerts).toContainEqual(expect.objectContaining(excursion));
    }
  });

  it('numbers alerts chronologically, all unacknowledged, with both severities present', () => {
    const starts = world.alerts.map((a) => Date.parse(a.startedAt));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(world.alerts.map((a) => a.id)).toEqual(
      world.alerts.map((_, i) => `A-${String(i + 1).padStart(3, '0')}`),
    );
    expect(world.alerts.every((a) => !a.acknowledged)).toBe(true);
    expect(new Set(world.alerts.map((a) => a.severity))).toEqual(new Set(['warning', 'critical']));
  });
});
