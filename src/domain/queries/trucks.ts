import { toIsoDate } from '../dates.js';
import { TruckNotFoundError } from '../errors.js';
import { positionOnRoute, type RoutePosition, type RouteProgressState } from '../position.js';
import type { FleetRepository } from '../repository.js';
import type { IsoTimestamp, Route, TemperatureRange, Truck } from '../types.js';

export type TruckStatus = 'en_route' | 'idle' | 'maintenance';

export interface TruckFilter {
  status?: TruckStatus;
  refrigerated?: boolean;
}

export interface TruckSummary {
  id: string;
  plate: string;
  model: string;
  refrigerated: boolean;
  status: TruckStatus;
  routeId: string | null;
  driverId: string | null;
}

export interface TruckStatusReport {
  truck: {
    id: string;
    plate: string;
    model: string;
    refrigerated: boolean;
    targetRange: TemperatureRange | null;
  };
  status: TruckStatus;
  position: { lat: number; lon: number };
  speedKmh: number;
  driver: { id: string; name: string } | null;
  route: {
    id: string;
    state: RouteProgressState;
    progress: number;
    nextStopSeq: number | null;
  } | null;
  lastTemperature: { ts: IsoTimestamp; celsius: number; inRange: boolean } | null;
}

interface Activity {
  status: TruckStatus;
  route: Route | null;
  position: RoutePosition | null;
}

function activityOf(truck: Truck, todaysRoutes: readonly Route[], now: Date): Activity {
  if (truck.inMaintenance) return { status: 'maintenance', route: null, position: null };
  const route = todaysRoutes.find((r) => r.truckId === truck.id) ?? null;
  if (!route) return { status: 'idle', route: null, position: null };
  const position = positionOnRoute(route.stops, now);
  const running = position.state === 'moving' || position.state === 'at_stop';
  return { status: running ? 'en_route' : 'idle', route, position };
}

function routesOfToday(repo: FleetRepository, now: Date): Route[] {
  const today = toIsoDate(now);
  return repo.listRoutes({ fromDate: today, toDate: today });
}

export function listTrucks(repo: FleetRepository, now: Date, filter: TruckFilter): TruckSummary[] {
  const todaysRoutes = routesOfToday(repo, now);
  return repo
    .listTrucks()
    .filter((t) => filter.refrigerated === undefined || t.refrigerated === filter.refrigerated)
    .map((truck) => {
      const { status, route } = activityOf(truck, todaysRoutes, now);
      return {
        id: truck.id,
        plate: truck.plate,
        model: truck.model,
        refrigerated: truck.refrigerated,
        status,
        routeId: route?.id ?? null,
        driverId: route?.driverId ?? null,
      };
    })
    .filter((t) => filter.status === undefined || t.status === filter.status);
}

export function getTruckStatus(
  repo: FleetRepository,
  now: Date,
  truckId: string,
): TruckStatusReport {
  const truck = repo.getTruck(truckId);
  if (!truck) throw new TruckNotFoundError(truckId);

  const { status, route, position } = activityOf(truck, routesOfToday(repo, now), now);
  const driver = route?.driverId ? repo.getDriver(route.driverId) : undefined;
  const depot = repo.getDepot();
  const reading = truck.tempRange ? repo.getLatestReading(truck.id, now.toISOString()) : undefined;
  const range = truck.tempRange;

  return {
    truck: {
      id: truck.id,
      plate: truck.plate,
      model: truck.model,
      refrigerated: truck.refrigerated,
      targetRange: range,
    },
    status,
    // Trucks with no route today, or in the workshop, are parked at the depot.
    position: position
      ? { lat: position.lat, lon: position.lon }
      : { lat: depot.lat, lon: depot.lon },
    speedKmh: position ? Math.round(position.speedKmh * 10) / 10 : 0,
    driver: driver ? { id: driver.id, name: driver.name } : null,
    route:
      route && position
        ? {
            id: route.id,
            state: position.state,
            progress: Math.round(position.progress * 1000) / 1000,
            nextStopSeq: position.nextStopSeq,
          }
        : null,
    lastTemperature:
      reading && range
        ? {
            ts: reading.ts,
            celsius: reading.celsius,
            inRange: reading.celsius >= range.minC && reading.celsius <= range.maxC,
          }
        : null,
  };
}
