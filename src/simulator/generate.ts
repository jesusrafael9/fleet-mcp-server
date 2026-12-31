import { classifySeverity, detectExcursions, READING_INTERVAL_MIN } from '../domain/excursions.js';
import { haversineKm } from '../domain/position.js';
import type {
  Delivery,
  Driver,
  FleetWorld,
  Route,
  Shift,
  Stop,
  TemperatureAlert,
  TemperatureRange,
  TemperatureReading,
  Truck,
} from '../domain/types.js';
import {
  ALERT_NOTES,
  CUSTOMER_KINDS,
  CUSTOMER_PREFIXES,
  CUSTOMER_SUFFIXES,
  FIRST_NAMES,
  LAST_NAMES,
  STREET_NAMES,
  TRUCK_MODELS,
  UNTRUSTED_NOTE_SAMPLE,
} from './catalog.js';
import { createRng, type Rng } from './prng.js';

export interface GenerateOptions {
  seed: number;
  /** Start of the generated window. Must be midnight UTC. */
  epoch: Date;
  days?: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const TRUCK_COUNT = 12;
const REEFER_COUNT = 5;
const DRIVER_COUNT = 10;
const ROUTES_PER_DAY = 8;
const REEFER_ROUTES_PER_DAY = 3;
const UNASSIGNED_ROUTES_PER_DAY = 2;
const REEFER_RANGE: TemperatureRange = { minC: 2, maxC: 8 };
const READINGS_PER_DAY = (24 * 60) / READING_INTERVAL_MIN;
const DEPOT = { name: 'Central Depot', lat: 41.0, lon: -4.0 };

const pad = (value: number, width: number): string => String(value).padStart(width, '0');
const iso = (ms: number): string => new Date(ms).toISOString();
const round = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/**
 * Builds the whole simulated fleet as a pure function of its options: same
 * seed and epoch, same world. It never reads the real clock.
 */
export function generateFleet(options: GenerateOptions): FleetWorld {
  const { seed, epoch } = options;
  const days = options.days ?? 7;
  const root = createRng(seed);
  const epochMs = epoch.getTime();

  const trucks = generateTrucks(root.fork('trucks'));
  const drivers = generateDrivers(root.fork('drivers'));
  const shifts = generateShifts(root.fork('shifts'), drivers, epochMs, days);

  const routes: Route[] = [];
  const deliveries: Delivery[] = [];
  for (let day = 0; day < days; day++) {
    const dayStartMs = epochMs + day * DAY_MS;
    const date = iso(dayStartMs).slice(0, 10);
    const rng = root.fork(`routes:${date}`);
    const dayRoutes = generateDayRoutes(rng, date, dayStartMs, deliveries);
    assignDay(rng, dayRoutes, trucks, drivers, shifts);
    routes.push(...dayRoutes);
  }

  const readings: TemperatureReading[] = [];
  for (const truck of trucks) {
    if (!truck.tempRange) continue;
    readings.push(
      ...generateReadings(root.fork(`temps:${truck.id}`), truck.id, truck.tempRange, epochMs, days),
    );
  }
  const alerts = generateAlerts(root.fork('alerts'), trucks, readings);

  return {
    seed,
    epoch: iso(epochMs),
    days,
    depot: { ...DEPOT },
    trucks,
    drivers,
    shifts,
    routes,
    deliveries,
    readings,
    alerts,
  };
}

function generateTrucks(rng: Rng): Truck[] {
  const indexes = Array.from({ length: TRUCK_COUNT }, (_, i) => i);
  const reefers = new Set(rng.shuffle(indexes).slice(0, REEFER_COUNT));
  // One refrigerated and one dry truck are in the workshop for the whole window.
  const maintenance = new Set([
    rng.pick(indexes.filter((i) => reefers.has(i))),
    rng.pick(indexes.filter((i) => !reefers.has(i))),
  ]);

  return indexes.map((i) => {
    const refrigerated = reefers.has(i);
    return {
      id: `T-${pad(i + 1, 2)}`,
      plate: `SIM-${pad(rng.int(1000, 9999), 4)}`,
      model: rng.pick(refrigerated ? TRUCK_MODELS.refrigerated : TRUCK_MODELS.dry),
      refrigerated,
      tempRange: refrigerated ? { ...REEFER_RANGE } : null,
      inMaintenance: maintenance.has(i),
    };
  });
}

function generateDrivers(rng: Rng): Driver[] {
  const firstNames = rng.shuffle(FIRST_NAMES);
  const lastNames = rng.shuffle(LAST_NAMES);
  return Array.from({ length: DRIVER_COUNT }, (_, i) => ({
    id: `D-${pad(i + 1, 2)}`,
    name: `${firstNames[i % firstNames.length] ?? ''} ${lastNames[i % lastNames.length] ?? ''}`,
    licenseClass: rng.chance(0.3) ? 'C+E' : 'C',
  }));
}

/** Every driver rests two consecutive days a week; at most four rest on the same day. */
function generateShifts(rng: Rng, drivers: Driver[], epochMs: number, days: number): Shift[] {
  const offset = rng.int(0, 6);
  const shifts: Shift[] = [];
  for (const [i, driver] of drivers.entries()) {
    const firstRestDay = (i + offset) % 7;
    for (let day = 0; day < days; day++) {
      const weekday = day % 7;
      if (weekday === firstRestDay || weekday === (firstRestDay + 1) % 7) continue;
      const dayStartMs = epochMs + day * DAY_MS;
      shifts.push({
        driverId: driver.id,
        date: iso(dayStartMs).slice(0, 10),
        startAt: iso(dayStartMs + 6 * 60 * MINUTE_MS),
        endAt: iso(dayStartMs + 16 * 60 * MINUTE_MS),
      });
    }
  }
  return shifts;
}

function generateDayRoutes(
  rng: Rng,
  date: string,
  dayStartMs: number,
  deliveries: Delivery[],
): Route[] {
  const compactDate = date.replaceAll('-', '');
  const reeferRoutes = new Set(
    rng
      .shuffle(Array.from({ length: ROUTES_PER_DAY }, (_, i) => i))
      .slice(0, REEFER_ROUTES_PER_DAY),
  );

  return Array.from({ length: ROUTES_PER_DAY }, (_, index) => {
    const routeId = `R-${compactDate}-${String(index + 1)}`;
    const departMs = dayStartMs + rng.int(6 * 60 + 30, 9 * 60) * MINUTE_MS;
    const stops: Stop[] = [{ seq: 0, ...DEPOT, arriveAt: iso(departMs), departAt: iso(departMs) }];

    let cursorMs = departMs;
    let position = { lat: DEPOT.lat, lon: DEPOT.lon };
    const stopCount = rng.int(3, 5);
    for (let seq = 1; seq <= stopCount; seq++) {
      const next = moveFrom(position, rng.float(15, 45), rng.float(0, 2 * Math.PI));
      const driveMin = Math.max(
        10,
        Math.round((haversineKm(position, next) / rng.float(50, 80)) * 60),
      );
      const arriveMs = cursorMs + driveMin * MINUTE_MS;
      const leaveMs = arriveMs + rng.int(15, 25) * MINUTE_MS;
      stops.push({
        seq,
        name: `${String(rng.int(1, 240))} ${rng.pick(STREET_NAMES)}`,
        lat: next.lat,
        lon: next.lon,
        arriveAt: iso(arriveMs),
        departAt: iso(leaveMs),
      });
      deliveries.push({
        id: `DL-${compactDate}-${String(index + 1)}-${String(seq)}`,
        routeId,
        stopSeq: seq,
        customer: `${rng.pick(CUSTOMER_PREFIXES)}${rng.pick(CUSTOMER_SUFFIXES)} ${rng.pick(CUSTOMER_KINDS)}`,
        windowStart: iso(arriveMs - rng.int(6, 12) * 5 * MINUTE_MS),
        windowEnd: iso(arriveMs + rng.int(6, 18) * 5 * MINUTE_MS),
      });
      cursorMs = leaveMs;
      position = next;
    }

    return {
      id: routeId,
      date,
      requiresRefrigeration: reeferRoutes.has(index),
      truckId: null,
      driverId: null,
      stops,
    };
  });
}

function moveFrom(
  from: { lat: number; lon: number },
  km: number,
  bearing: number,
): { lat: number; lon: number } {
  const kmPerDegree = 111.32;
  return {
    lat: round(from.lat + (km * Math.cos(bearing)) / kmPerDegree, 5),
    lon: round(
      from.lon + (km * Math.sin(bearing)) / (kmPerDegree * Math.cos((from.lat * Math.PI) / 180)),
      5,
    ),
  };
}

/** Assigns one truck and one on-shift driver per route, leaving a few routes open. */
function assignDay(
  rng: Rng,
  dayRoutes: Route[],
  trucks: Truck[],
  drivers: Driver[],
  shifts: Shift[],
): void {
  const date = dayRoutes[0]?.date;
  const onShift = new Set(shifts.filter((s) => s.date === date).map((s) => s.driverId));
  const freeDrivers = rng.shuffle(drivers.filter((d) => onShift.has(d.id)));
  const freeTrucks = rng.shuffle(trucks.filter((t) => !t.inMaintenance));
  const unassigned = new Set(rng.shuffle(dayRoutes).slice(0, UNASSIGNED_ROUTES_PER_DAY));

  // Refrigerated routes choose first so dry routes cannot starve them of reefers.
  const ordered = [...dayRoutes].sort(
    (a, b) => Number(b.requiresRefrigeration) - Number(a.requiresRefrigeration),
  );
  for (const route of ordered) {
    if (unassigned.has(route)) continue;
    const truckIndex = freeTrucks.findIndex((t) =>
      route.requiresRefrigeration ? t.refrigerated : !t.refrigerated,
    );
    const driver = freeDrivers[0];
    const truck = freeTrucks[truckIndex];
    if (!truck || !driver) continue;
    freeTrucks.splice(truckIndex, 1);
    freeDrivers.shift();
    route.truckId = truck.id;
    route.driverId = driver.id;
  }
}

interface PlannedExcursion {
  start: number;
  length: number;
  deviationC: number;
  high: boolean;
}

/**
 * Per truck: one short, shallow excursion (a warning), one long one (critical)
 * and sometimes a third of any size, each in its own part of the window.
 */
function planExcursions(rng: Rng, total: number): PlannedExcursion[] {
  const shapes = [
    { length: rng.int(2, 5), deviationC: rng.float(0.4, 1.4) },
    { length: rng.int(7, 18), deviationC: rng.float(1, 6) },
  ];
  if (rng.chance(0.5)) shapes.push({ length: rng.int(3, 18), deviationC: rng.float(0.5, 5) });

  const segment = Math.floor(total / shapes.length);
  return rng.shuffle(shapes).map((shape, i) => ({
    ...shape,
    start: i * segment + rng.int(1, segment - shape.length - 2),
    high: rng.chance(0.8),
  }));
}

function generateReadings(
  rng: Rng,
  truckId: string,
  range: TemperatureRange,
  epochMs: number,
  days: number,
): TemperatureReading[] {
  const total = days * READINGS_PER_DAY;
  const excursions = planExcursions(rng, total);
  const mid = (range.minC + range.maxC) / 2;
  const phase = rng.float(0, 2 * Math.PI);

  return Array.from({ length: total }, (_, i) => {
    const excursion = excursions.find((e) => i >= e.start && i < e.start + e.length);
    let celsius: number;
    if (excursion) {
      const bump =
        0.1 +
        excursion.deviationC * Math.sin((Math.PI * (i - excursion.start + 0.5)) / excursion.length);
      celsius = excursion.high ? range.maxC + bump : range.minC - bump;
    } else {
      const daily = 1.2 * Math.sin((2 * Math.PI * i) / READINGS_PER_DAY + phase);
      celsius = mid + daily + rng.float(-0.4, 0.4);
    }
    return {
      truckId,
      ts: iso(epochMs + i * READING_INTERVAL_MIN * MINUTE_MS),
      celsius: round(celsius, 1),
    };
  });
}

function generateAlerts(
  rng: Rng,
  trucks: Truck[],
  readings: TemperatureReading[],
): TemperatureAlert[] {
  const detected = trucks.flatMap((truck) => {
    const range = truck.tempRange;
    if (!range) return [];
    const ofTruck = readings.filter((r) => r.truckId === truck.id);
    return detectExcursions(ofTruck, range).map((excursion) => ({
      truckId: truck.id,
      ...excursion,
    }));
  });
  detected.sort(
    (a, b) =>
      Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.truckId.localeCompare(b.truckId),
  );

  // One note always carries instruction-like text, so every consumer of this
  // data has a realistic prompt-injection sample to defend against.
  const hostileIndex = rng.int(0, detected.length - 1);
  return detected.map((excursion, i) => ({
    id: `A-${pad(i + 1, 3)}`,
    ...excursion,
    severity: classifySeverity(excursion),
    acknowledged: false,
    acknowledgement: null,
    note:
      i === hostileIndex ? UNTRUSTED_NOTE_SAMPLE : rng.chance(0.4) ? rng.pick(ALERT_NOTES) : null,
  }));
}
