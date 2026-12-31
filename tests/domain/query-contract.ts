import { describe, expect, it } from 'vitest';
import {
  DriverNotFoundError,
  InvalidRangeError,
  NotRefrigeratedError,
  TruckNotFoundError,
} from '../../src/domain/errors.js';
import { getDriverSchedule } from '../../src/domain/queries/drivers.js';
import { listRoutes } from '../../src/domain/queries/routes.js';
import {
  getTemperatureHistory,
  listTemperatureAlerts,
  MAX_HISTORY_POINTS,
} from '../../src/domain/queries/temperature.js';
import { getTruckStatus, listTrucks } from '../../src/domain/queries/trucks.js';
import type { FleetRepository } from '../../src/domain/repository.js';
import type { FleetWorld, Route, TemperatureAlert } from '../../src/domain/types.js';
import { generateFleet } from '../../src/simulator/generate.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const DAY_ONE = '2026-01-05';

const world = generateFleet({ seed: 42, epoch: EPOCH });
const afterWindow = new Date(EPOCH.getTime() + 8 * DAY_MS);
const mondayNight = new Date('2026-01-05T03:00:00.000Z');

function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`test data is missing ${what}`);
  return value;
}

const assignedRoute: Route = must(
  world.routes.find((r) => r.date === DAY_ONE && r.truckId !== null),
  'an assigned route on day one',
);
const assignedTruckId = must(assignedRoute.truckId, 'truck of the assigned route');
const firstStop = must(assignedRoute.stops[0], 'first stop');
const secondStop = must(assignedRoute.stops[1], 'second stop');
/** An instant halfway through the first leg of `assignedRoute`. */
const midFirstLeg = new Date(
  (Date.parse(firstStop.departAt) + Date.parse(secondStop.arriveAt)) / 2,
);

const reefer = must(
  world.trucks.find((t) => t.refrigerated),
  'a refrigerated truck',
);
const dryTruck = must(
  world.trucks.find((t) => !t.refrigerated),
  'a dry truck',
);
const longAlert: TemperatureAlert = must(
  world.alerts.find((a) => a.durationMin >= 35),
  'a long alert',
);

/**
 * Behaviour every FleetRepository must give the domain queries. Run it against
 * each implementation so they cannot drift apart.
 */
export function describeQueryContract(
  name: string,
  makeRepository: (world: FleetWorld) => FleetRepository,
): void {
  describe(`domain queries on the ${name} repository`, () => {
    const repo = makeRepository(world);

    describe('listTrucks', () => {
      it('lists the whole fleet, idle or in maintenance before any route departs', () => {
        const trucks = listTrucks(repo, mondayNight, {});
        expect(trucks).toHaveLength(12);
        expect(trucks.filter((t) => t.status === 'maintenance')).toHaveLength(2);
        expect(trucks.filter((t) => t.status === 'en_route')).toHaveLength(0);
      });

      it('shows a truck as en route, with route and driver, while its route is running', () => {
        const truck = listTrucks(repo, midFirstLeg, {}).find((t) => t.id === assignedTruckId);
        expect(truck).toMatchObject({
          status: 'en_route',
          routeId: assignedRoute.id,
          driverId: assignedRoute.driverId,
        });
      });

      it('filters by status and by refrigeration', () => {
        const enRoute = listTrucks(repo, midFirstLeg, { status: 'en_route' });
        expect(enRoute.length).toBeGreaterThan(0);
        expect(enRoute.every((t) => t.status === 'en_route')).toBe(true);
        expect(listTrucks(repo, midFirstLeg, { refrigerated: true })).toHaveLength(5);
        expect(listTrucks(repo, midFirstLeg, { refrigerated: false })).toHaveLength(7);
      });
    });

    describe('getTruckStatus', () => {
      it('reports position, speed, driver and route of a moving truck', () => {
        const status = getTruckStatus(repo, midFirstLeg, assignedTruckId);
        expect(status.status).toBe('en_route');
        expect(status.speedKmh).toBeGreaterThan(0);
        expect(status.route).toMatchObject({
          id: assignedRoute.id,
          state: 'moving',
          nextStopSeq: 1,
        });
        expect(status.driver?.id).toBe(assignedRoute.driverId);
        expect(status.position.lat).not.toBe(firstStop.lat);
      });

      it('parks trucks without a route today at the depot', () => {
        const busy = new Set(world.routes.filter((r) => r.date === DAY_ONE).map((r) => r.truckId));
        const spare = must(
          world.trucks.find((t) => !busy.has(t.id) && !t.inMaintenance),
          'a spare truck',
        );
        const status = getTruckStatus(repo, midFirstLeg, spare.id);
        expect(status).toMatchObject({ status: 'idle', speedKmh: 0, route: null, driver: null });
        expect(status.position).toEqual({ lat: world.depot.lat, lon: world.depot.lon });
      });

      it('reports the latest reading taken so far, never a future one', () => {
        const now = new Date('2026-01-06T10:03:00.000Z');
        const { lastTemperature } = getTruckStatus(repo, now, reefer.id);
        expect(lastTemperature?.ts).toBe('2026-01-06T10:00:00.000Z');
        expect(typeof lastTemperature?.inRange).toBe('boolean');
        expect(getTruckStatus(repo, now, dryTruck.id).lastTemperature).toBeNull();
      });

      it('fails with a typed error for an unknown truck', () => {
        expect(() => getTruckStatus(repo, mondayNight, 'T-99')).toThrow(TruckNotFoundError);
      });
    });

    describe('getTemperatureHistory', () => {
      it('returns raw readings for short ranges, both ends included', () => {
        const history = getTemperatureHistory(repo, afterWindow, {
          truckId: reefer.id,
          from: new Date('2026-01-06T10:00:00.000Z'),
          to: new Date('2026-01-06T11:00:00.000Z'),
        });
        expect(history.resolution).toBe('raw');
        expect(history.points).toHaveLength(13);
        expect(history.points.every((p) => p.samples === 1 && p.minC === p.maxC)).toBe(true);
        expect(history.targetRange).toEqual({ minC: 2, maxC: 8 });
      });

      it('aggregates long ranges to at most 500 points without hiding excursions', () => {
        const history = getTemperatureHistory(repo, afterWindow, {
          truckId: reefer.id,
          from: EPOCH,
          to: new Date(EPOCH.getTime() + 7 * DAY_MS),
        });
        const raw = world.readings.filter((r) => r.truckId === reefer.id);
        expect(history.resolution).toBe('aggregated');
        expect(history.points.length).toBeLessThanOrEqual(MAX_HISTORY_POINTS);
        expect(history.points.reduce((sum, p) => sum + p.samples, 0)).toBe(raw.length);
        expect(Math.max(...history.points.map((p) => p.maxC))).toBe(
          Math.max(...raw.map((r) => r.celsius)),
        );
        expect(Math.min(...history.points.map((p) => p.minC))).toBe(
          Math.min(...raw.map((r) => r.celsius)),
        );
      });

      it('never returns readings from after the current instant', () => {
        const now = new Date('2026-01-05T06:02:00.000Z');
        const history = getTemperatureHistory(repo, now, {
          truckId: reefer.id,
          from: EPOCH,
          to: new Date(EPOCH.getTime() + 2 * DAY_MS),
        });
        expect(history.to).toBe(now.toISOString());
        expect(history.points.at(-1)?.ts).toBe('2026-01-05T06:00:00.000Z');

        const future = getTemperatureHistory(repo, now, {
          truckId: reefer.id,
          from: new Date('2026-01-06T00:00:00.000Z'),
          to: new Date('2026-01-06T01:00:00.000Z'),
        });
        expect(future.points).toEqual([]);
      });

      it('rejects inverted or oversized ranges, dry trucks and unknown trucks', () => {
        const query = (truckId: string, from: string, to: string) => () =>
          getTemperatureHistory(repo, afterWindow, {
            truckId,
            from: new Date(from),
            to: new Date(to),
          });
        expect(query(reefer.id, '2026-01-06T00:00:00Z', '2026-01-06T00:00:00Z')).toThrow(
          InvalidRangeError,
        );
        expect(query(reefer.id, '2026-01-07T00:00:00Z', '2026-01-06T00:00:00Z')).toThrow(
          InvalidRangeError,
        );
        expect(query(reefer.id, '2026-01-01T00:00:00Z', '2026-01-09T00:00:00Z')).toThrow(
          InvalidRangeError,
        );
        expect(query(dryTruck.id, '2026-01-06T00:00:00Z', '2026-01-06T01:00:00Z')).toThrow(
          NotRefrigeratedError,
        );
        expect(query('T-99', '2026-01-06T00:00:00Z', '2026-01-06T01:00:00Z')).toThrow(
          TruckNotFoundError,
        );
      });
    });

    describe('listTemperatureAlerts', () => {
      it('knows nothing about excursions that have not started yet', () => {
        const firstStart = Math.min(...world.alerts.map((a) => Date.parse(a.startedAt)));
        expect(listTemperatureAlerts(repo, new Date(firstStart - MINUTE_MS), {})).toEqual([]);
      });

      it('reports an ongoing excursion with what is known so far', () => {
        const now = new Date(Date.parse(longAlert.startedAt) + 10 * MINUTE_MS);
        const alert = must(
          listTemperatureAlerts(repo, now, {}).find((a) => a.id === longAlert.id),
          'the ongoing alert',
        );
        const seen = world.readings.filter(
          (r) =>
            r.truckId === longAlert.truckId &&
            r.ts >= longAlert.startedAt &&
            r.ts <= now.toISOString(),
        );
        expect(alert).toMatchObject({ ongoing: true, endedAt: null, durationMin: 15 });
        expect(seen.map((r) => r.celsius)).toContain(alert.peakC);
        expect(alert.maxDeviationC).toBeLessThanOrEqual(longAlert.maxDeviationC);
      });

      it('reports finished excursions in full, newest first', () => {
        const alerts = listTemperatureAlerts(repo, afterWindow, {});
        expect(alerts.map((a) => a.id)).toEqual(world.alerts.map((a) => a.id).reverse());
        expect(alerts.every((a) => !a.ongoing)).toBe(true);
        expect(alerts.find((a) => a.id === longAlert.id)).toMatchObject(longAlert);
      });

      it('filters by start time with since', () => {
        const since = new Date(longAlert.startedAt);
        const alerts = listTemperatureAlerts(repo, afterWindow, { since });
        expect(alerts.length).toBeGreaterThan(0);
        expect(alerts.every((a) => a.startedAt >= longAlert.startedAt)).toBe(true);
        expect(alerts.length).toBe(
          world.alerts.filter((a) => a.startedAt >= longAlert.startedAt).length,
        );
      });

      it('hides acknowledged alerts with openOnly', () => {
        const acknowledged = {
          ...world,
          alerts: world.alerts.map((a) =>
            a.id === longAlert.id
              ? {
                  ...a,
                  acknowledged: true,
                  acknowledgement: { at: a.startedAt, by: 'stdio', note: 'checked' },
                }
              : a,
          ),
        };
        const alerts = listTemperatureAlerts(makeRepository(acknowledged), afterWindow, {
          openOnly: true,
        });
        expect(alerts).toHaveLength(world.alerts.length - 1);
        expect(alerts.some((a) => a.id === longAlert.id)).toBe(false);
      });
    });

    describe('listRoutes', () => {
      it('lists the routes of a day with stops, deliveries and status', () => {
        const routes = listRoutes(repo, mondayNight, DAY_ONE);
        expect(routes).toHaveLength(8);
        expect(routes.filter((r) => r.status === 'unassigned')).toHaveLength(2);
        expect(routes.filter((r) => r.status === 'planned')).toHaveLength(6);
        for (const route of routes) {
          expect(route.stops.length).toBeGreaterThanOrEqual(4);
          expect(route.deliveries).toHaveLength(route.stops.length - 1);
        }
      });

      it('moves assigned routes to in_progress and then completed as time passes', () => {
        const running = listRoutes(repo, midFirstLeg, DAY_ONE).find(
          (r) => r.id === assignedRoute.id,
        );
        expect(running?.status).toBe('in_progress');

        const endOfDay = listRoutes(repo, new Date('2026-01-05T23:00:00.000Z'), DAY_ONE);
        expect(endOfDay.filter((r) => r.status === 'completed')).toHaveLength(6);
        expect(endOfDay.filter((r) => r.status === 'unassigned')).toHaveLength(2);
      });

      it('returns nothing for dates outside the simulated window', () => {
        expect(listRoutes(repo, mondayNight, '2027-06-01')).toEqual([]);
      });
    });

    describe('getDriverSchedule', () => {
      const driverId = must(assignedRoute.driverId, 'driver of the assigned route');

      it('lays out the week day by day with shifts and assigned routes', () => {
        const schedule = getDriverSchedule(repo, { driverId, week: '2026-W02' });
        expect(schedule).toMatchObject({ week: '2026-W02', from: '2026-01-05', to: '2026-01-11' });
        expect(schedule.days.map((d) => d.date)).toEqual([
          '2026-01-05',
          '2026-01-06',
          '2026-01-07',
          '2026-01-08',
          '2026-01-09',
          '2026-01-10',
          '2026-01-11',
        ]);
        expect(schedule.days.filter((d) => d.shift !== null)).toHaveLength(5);

        const expected = world.routes.filter((r) => r.driverId === driverId).map((r) => r.id);
        expect(schedule.days.flatMap((d) => d.routes.map((r) => r.id)).sort()).toEqual(
          expected.sort(),
        );
        expect(schedule.days.filter((d) => d.shift === null && d.routes.length > 0)).toEqual([]);
      });

      it('returns an empty week outside the simulated window', () => {
        const schedule = getDriverSchedule(repo, { driverId, week: '2026-W20' });
        expect(schedule.days).toHaveLength(7);
        expect(schedule.days.every((d) => d.shift === null && d.routes.length === 0)).toBe(true);
      });

      it('fails with a typed error for an unknown driver', () => {
        expect(() => getDriverSchedule(repo, { driverId: 'D-99', week: '2026-W02' })).toThrow(
          DriverNotFoundError,
        );
      });
    });
  });
}
