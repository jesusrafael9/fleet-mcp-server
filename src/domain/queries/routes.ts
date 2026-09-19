import { positionOnRoute } from '../position.js';
import type { FleetRepository } from '../repository.js';
import type { Delivery, IsoDate, Route } from '../types.js';

export type RouteStatus = 'unassigned' | 'planned' | 'in_progress' | 'completed';

export interface RouteReport extends Route {
  status: RouteStatus;
  deliveries: Delivery[];
}

export function routeStatus(route: Route, now: Date): RouteStatus {
  if (route.truckId === null || route.driverId === null) return 'unassigned';
  const { state } = positionOnRoute(route.stops, now);
  if (state === 'not_started') return 'planned';
  return state === 'completed' ? 'completed' : 'in_progress';
}

export function listRoutes(repo: FleetRepository, now: Date, date: IsoDate): RouteReport[] {
  const routes = repo.listRoutes({ fromDate: date, toDate: date });
  const deliveries = repo.listDeliveries(routes.map((r) => r.id));
  return routes.map((route) => ({
    ...route,
    status: routeStatus(route, now),
    deliveries: deliveries
      .filter((d) => d.routeId === route.id)
      .sort((a, b) => a.stopSeq - b.stopSeq),
  }));
}
