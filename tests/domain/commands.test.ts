import { describe, expect, it } from 'vitest';
import {
  acknowledgeAlert,
  planAlertAcknowledgement,
} from '../../src/domain/commands/acknowledge-alert.js';
import { assignRoute, planRouteAssignment } from '../../src/domain/commands/assign-route.js';
import {
  planDeliveryReschedule,
  rescheduleDelivery,
} from '../../src/domain/commands/reschedule-delivery.js';
import {
  AlertAlreadyAcknowledgedError,
  AlertNotFoundError,
  DeliveryNotFoundError,
  DeliveryNotReschedulableError,
  type DomainError,
  DriverNotFoundError,
  DriverUnavailableError,
  InvalidWindowError,
  NoChangeError,
  RefrigerationRequiredError,
  RouteAlreadyStartedError,
  RouteNotFoundError,
  TruckNotFoundError,
  TruckUnavailableError,
} from '../../src/domain/errors.js';
import { listRoutes } from '../../src/domain/queries/routes.js';
import { listTemperatureAlerts } from '../../src/domain/queries/temperature.js';
import type { FleetRepository } from '../../src/domain/repository.js';
import type { FleetWorld } from '../../src/domain/types.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';
import { SqliteFleetRepository } from '../../src/store/sqlite-repository.js';
import {
  departure,
  findAssignable,
  findFutureDelivery,
  freeDriversFor,
  freeTrucksFor,
  must,
} from '../helpers/finders.js';
import { WorldRepository } from '../helpers/world-repository.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const NOW = new Date('2026-01-07T10:00:00.000Z');
const HOUR_MS = 3_600_000;
const world = generateFleet({ seed: 42, epoch: EPOCH });

const open = findAssignable(world, NOW);
const openReefer = findAssignable(world, NOW, true);
const input = { routeId: open.route.id, truckId: open.truck.id, driverId: open.driver.id };

const sameDay = world.routes.filter((r) => r.date === open.route.date && r.id !== open.route.id);
const taken = must(
  sameDay.find((r) => r.truckId !== null && r.driverId !== null),
  'an assigned route that day',
);
const workshopTruck = must(
  world.trucks.find((t) => t.inMaintenance && !t.refrigerated),
  'a dry truck in the workshop',
);
const dryTruck = must(
  freeTrucksFor(world, open.route).find((t) => !t.refrigerated),
  'a free dry truck',
);
const offShiftDriver = must(
  world.drivers.find(
    (d) => !world.shifts.some((s) => s.driverId === d.id && s.date === open.route.date),
  ),
  'a driver without a shift that day',
);
const departed = must(
  world.routes.find((r) => departure(r) <= NOW.toISOString() && r.date === '2026-01-07'),
  'a route that has departed',
);

const future = findFutureDelivery(world, NOW);
const arrivalMs = Date.parse(future.arriveAt);
const around = (beforeMin: number, afterMin: number) => ({
  deliveryId: future.delivery.id,
  windowStart: new Date(arrivalMs - beforeMin * 60_000),
  windowEnd: new Date(arrivalMs + afterMin * 60_000),
});

const startedAlert = must(
  world.alerts.find((a) => a.startedAt <= NOW.toISOString()),
  'an alert that has started',
);
const futureAlert = must(
  world.alerts.find((a) => a.startedAt > NOW.toISOString()),
  'an alert that has not started',
);

const implementations: [string, (world: FleetWorld) => FleetRepository][] = [
  ['in-memory', (w) => new WorldRepository(w)],
  [
    'SQLite',
    (w) => {
      const db = openDatabase(':memory:');
      seedDatabase(db, w);
      return new SqliteFleetRepository(db);
    },
  ],
];

type ErrorClass = new (...args: never[]) => DomainError;

describe.each(implementations)('commands on the %s repository', (_name, makeRepository) => {
  describe('assignRoute', () => {
    it('describes the change without making it', () => {
      const repo = makeRepository(world);
      expect(planRouteAssignment(repo, NOW, input)).toEqual({
        routeId: open.route.id,
        date: open.route.date,
        departAt: departure(open.route),
        requiresRefrigeration: false,
        truckId: open.truck.id,
        driverId: open.driver.id,
        previousTruckId: null,
        previousDriverId: null,
      });
      expect(repo.getRoute(open.route.id)).toEqual(open.route);
    });

    it('assigns the truck and the driver, and nothing else changes', () => {
      const repo = makeRepository(world);
      const before = listRoutes(repo, NOW, open.route.date);
      assignRoute(repo, NOW, input);

      const after = listRoutes(repo, NOW, open.route.date);
      expect(after.find((r) => r.id === open.route.id)).toMatchObject({
        truckId: open.truck.id,
        driverId: open.driver.id,
        status: 'planned',
      });
      expect(after.filter((r) => r.id !== open.route.id)).toEqual(
        before.filter((r) => r.id !== open.route.id),
      );
    });

    it('can replace the truck of a planned route and keep its driver', () => {
      const repo = makeRepository(world);
      const route = must(
        sameDay.find((r) => r.truckId !== null && !r.requiresRefrigeration),
        'a planned dry route',
      );
      const plan = assignRoute(repo, NOW, {
        routeId: route.id,
        truckId: dryTruck.id,
        driverId: must(route.driverId, 'its driver'),
      });
      expect(plan).toMatchObject({ previousTruckId: route.truckId, truckId: dryTruck.id });
      expect(repo.getRoute(route.id)).toMatchObject({
        truckId: dryTruck.id,
        driverId: route.driverId,
      });
    });

    it('refuses what the rules do not allow, and changes nothing', () => {
      const cases: [string, Partial<typeof input>, ErrorClass][] = [
        ['unknown route', { routeId: 'R-20260108-99' }, RouteNotFoundError],
        ['unknown truck', { truckId: 'T-99' }, TruckNotFoundError],
        ['unknown driver', { driverId: 'D-99' }, DriverNotFoundError],
        ['route already departed', { routeId: departed.id }, RouteAlreadyStartedError],
        ['truck in the workshop', { truckId: workshopTruck.id }, TruckUnavailableError],
        [
          'truck on another route',
          { truckId: must(taken.truckId, 'truck') },
          TruckUnavailableError,
        ],
        ['driver off shift', { driverId: offShiftDriver.id }, DriverUnavailableError],
        [
          'driver on another route',
          { driverId: must(taken.driverId, 'driver') },
          DriverUnavailableError,
        ],
        [
          'dry truck for a refrigerated route',
          { routeId: openReefer.route.id, truckId: dryTruck.id, driverId: openReefer.driver.id },
          RefrigerationRequiredError,
        ],
      ];
      for (const [what, change, expected] of cases) {
        const repo = makeRepository(world);
        expect(() => assignRoute(repo, NOW, { ...input, ...change }), what).toThrow(expected);
        expect(repo.listRoutes({ fromDate: '2026-01-05', toDate: '2026-01-11' }), what).toEqual(
          world.routes,
        );
      }
    });

    it('refuses to assign what is already assigned', () => {
      const repo = makeRepository(world);
      assignRoute(repo, NOW, input);
      expect(() => assignRoute(repo, NOW, input)).toThrow(NoChangeError);
    });

    it('goes by the clock: a route can be assigned until it departs', () => {
      const repo = makeRepository(world);
      const justBefore = new Date(Date.parse(departure(open.route)) - 1);
      const atDeparture = new Date(departure(open.route));
      expect(() => planRouteAssignment(repo, atDeparture, input)).toThrow(RouteAlreadyStartedError);
      expect(planRouteAssignment(repo, justBefore, input).routeId).toBe(open.route.id);
    });

    it('never offers a driver or truck that the finders consider busy', () => {
      // Guards the test data itself: the "free" resources really are free.
      expect(freeDriversFor(world, open.route).map((d) => d.id)).toContain(open.driver.id);
      expect(sameDay.some((r) => r.truckId === open.truck.id)).toBe(false);
    });
  });

  describe('rescheduleDelivery', () => {
    it('describes the change without making it', () => {
      const repo = makeRepository(world);
      const plan = planDeliveryReschedule(repo, NOW, around(60, 120));
      expect(plan).toEqual({
        deliveryId: future.delivery.id,
        routeId: future.route.id,
        stopSeq: future.delivery.stopSeq,
        plannedArrival: future.arriveAt,
        windowStart: new Date(arrivalMs - HOUR_MS).toISOString(),
        windowEnd: new Date(arrivalMs + 2 * HOUR_MS).toISOString(),
        previousWindowStart: future.delivery.windowStart,
        previousWindowEnd: future.delivery.windowEnd,
        arrivalWithinWindow: true,
      });
      expect(repo.getDelivery(future.delivery.id)).toEqual(future.delivery);
    });

    it('stores the new window, and only that', () => {
      const repo = makeRepository(world);
      rescheduleDelivery(repo, NOW, around(60, 120));
      expect(repo.getDelivery(future.delivery.id)).toEqual({
        ...future.delivery,
        windowStart: new Date(arrivalMs - HOUR_MS).toISOString(),
        windowEnd: new Date(arrivalMs + 2 * HOUR_MS).toISOString(),
      });
      const others = repo
        .listDeliveries([future.route.id])
        .filter((d) => d.id !== future.delivery.id);
      expect(others).toEqual(
        world.deliveries.filter(
          (d) => d.routeId === future.route.id && d.id !== future.delivery.id,
        ),
      );
    });

    it('says when the route plan no longer meets the window', () => {
      const repo = makeRepository(world);
      expect(planDeliveryReschedule(repo, NOW, around(-30, 120)).arrivalWithinWindow).toBe(false);
    });

    it('refuses what the rules do not allow, and changes nothing', () => {
      const dayStartMs = Date.parse(`${future.route.date}T00:00:00.000Z`);
      const at = (startMs: number, endMs: number) => ({
        deliveryId: future.delivery.id,
        windowStart: new Date(startMs),
        windowEnd: new Date(endMs),
      });
      const cases: [string, ReturnType<typeof at>, ErrorClass][] = [
        [
          'unknown delivery',
          { ...around(60, 60), deliveryId: 'DL-20260108-9-9' },
          DeliveryNotFoundError,
        ],
        ['end before start', at(arrivalMs + HOUR_MS, arrivalMs), InvalidWindowError],
        ['empty window', at(arrivalMs, arrivalMs), InvalidWindowError],
        ['shorter than 30 minutes', at(arrivalMs, arrivalMs + 29 * 60_000), InvalidWindowError],
        [
          'longer than 12 hours',
          at(dayStartMs + HOUR_MS, dayStartMs + 13.5 * HOUR_MS),
          InvalidWindowError,
        ],
        [
          'starting the day before',
          at(dayStartMs - HOUR_MS, dayStartMs + HOUR_MS),
          InvalidWindowError,
        ],
        [
          'ending the day after',
          at(dayStartMs + 23 * HOUR_MS, dayStartMs + 25 * HOUR_MS),
          InvalidWindowError,
        ],
        ['not a date', at(Number.NaN, arrivalMs), InvalidWindowError],
        [
          'the window it already has',
          at(Date.parse(future.delivery.windowStart), Date.parse(future.delivery.windowEnd)),
          NoChangeError,
        ],
      ];
      for (const [what, request, expected] of cases) {
        const repo = makeRepository(world);
        expect(() => rescheduleDelivery(repo, NOW, request), what).toThrow(expected);
        expect(repo.getDelivery(future.delivery.id), what).toEqual(future.delivery);
      }
    });

    it('refuses a delivery whose planned arrival has passed, and a window already over', () => {
      const repo = makeRepository(world);
      const atArrival = new Date(arrivalMs);
      expect(() => planDeliveryReschedule(repo, atArrival, around(60, 60))).toThrow(
        DeliveryNotReschedulableError,
      );
      const justBefore = new Date(arrivalMs - 1);
      expect(() => planDeliveryReschedule(repo, justBefore, around(180, -120))).toThrow(
        InvalidWindowError,
      );
    });
  });

  describe('acknowledgeAlert', () => {
    const request = { alertId: startedAlert.id, note: 'Checked with the driver', by: 'stdio' };

    it('finds the alert as it is known now, without changing it', () => {
      const repo = makeRepository(world);
      expect(planAlertAcknowledgement(repo, NOW, startedAlert.id)).toMatchObject({
        id: startedAlert.id,
        truckId: startedAlert.truckId,
        acknowledged: false,
      });
      expect(repo.getAlert(startedAlert.id)).toEqual(startedAlert);
    });

    it('records who acknowledged it, when (simulated time) and the note', () => {
      const repo = makeRepository(world);
      const { acknowledgement } = acknowledgeAlert(repo, NOW, request);
      expect(acknowledgement).toEqual({
        at: NOW.toISOString(),
        by: 'stdio',
        note: 'Checked with the driver',
      });
      expect(repo.getAlert(startedAlert.id)).toEqual({
        ...startedAlert,
        acknowledged: true,
        acknowledgement,
      });
    });

    it('takes the alert out of the open ones, and leaves the rest alone', () => {
      const repo = makeRepository(world);
      const openBefore = listTemperatureAlerts(repo, NOW, { openOnly: true });
      acknowledgeAlert(repo, NOW, request);
      expect(listTemperatureAlerts(repo, NOW, { openOnly: true })).toEqual(
        openBefore.filter((a) => a.id !== startedAlert.id),
      );
    });

    it('refuses an alert that does not exist, has not started yet or is already acknowledged', () => {
      const repo = makeRepository(world);
      expect(() => acknowledgeAlert(repo, NOW, { ...request, alertId: 'A-999' })).toThrow(
        AlertNotFoundError,
      );
      expect(() => acknowledgeAlert(repo, NOW, { ...request, alertId: futureAlert.id })).toThrow(
        AlertNotFoundError,
      );
      expect(repo.getAlert(futureAlert.id)).toEqual(futureAlert);

      acknowledgeAlert(repo, NOW, request);
      expect(() => acknowledgeAlert(repo, NOW, { ...request, note: 'again' })).toThrow(
        AlertAlreadyAcknowledgedError,
      );
      expect(repo.getAlert(startedAlert.id)?.acknowledgement?.note).toBe(request.note);
    });
  });

  describe('writes on rows that do not exist', () => {
    it('fail loudly instead of doing nothing', () => {
      const repo = makeRepository(world);
      expect(() => {
        repo.assignRoute('R-00000000-0', open.truck.id, open.driver.id);
      }).toThrow();
      expect(() => {
        repo.rescheduleDelivery('DL-00000000-0-0', future.arriveAt, future.arriveAt);
      }).toThrow();
      expect(() => {
        repo.acknowledgeAlert('A-000', { at: NOW.toISOString(), by: 'stdio', note: 'x' });
      }).toThrow();
    });
  });
});
