import { eachDate, isoWeekToRange } from '../dates.js';
import { DriverNotFoundError } from '../errors.js';
import type { FleetRepository } from '../repository.js';
import type { IsoDate, IsoTimestamp } from '../types.js';

export interface DriverScheduleQuery {
  driverId: string;
  /** ISO 8601 week, e.g. `2026-W02`. */
  week: string;
}

export interface ScheduledRoute {
  id: string;
  truckId: string | null;
  departAt: IsoTimestamp;
  endAt: IsoTimestamp;
  deliveryStops: number;
}

export interface DriverSchedule {
  driver: { id: string; name: string; licenseClass: string };
  week: string;
  from: IsoDate;
  to: IsoDate;
  days: {
    date: IsoDate;
    shift: { startAt: IsoTimestamp; endAt: IsoTimestamp } | null;
    routes: ScheduledRoute[];
  }[];
}

export function getDriverSchedule(
  repo: FleetRepository,
  query: DriverScheduleQuery,
): DriverSchedule {
  const { from, to } = isoWeekToRange(query.week);
  const driver = repo.getDriver(query.driverId);
  if (!driver) throw new DriverNotFoundError(query.driverId);

  const shifts = repo.listShifts(driver.id, from, to);
  const routes = repo.listRoutes({ fromDate: from, toDate: to, driverId: driver.id });

  return {
    driver: { id: driver.id, name: driver.name, licenseClass: driver.licenseClass },
    week: query.week,
    from,
    to,
    days: eachDate(from, to).map((date) => {
      const shift = shifts.find((s) => s.date === date);
      return {
        date,
        shift: shift ? { startAt: shift.startAt, endAt: shift.endAt } : null,
        routes: routes
          .filter((r) => r.date === date)
          .map((r) => ({
            id: r.id,
            truckId: r.truckId,
            departAt: r.stops[0]?.departAt ?? '',
            endAt: r.stops.at(-1)?.departAt ?? '',
            deliveryStops: Math.max(0, r.stops.length - 1),
          })),
      };
    }),
  };
}
