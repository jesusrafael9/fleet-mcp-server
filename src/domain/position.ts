import { InvalidRouteError } from './errors.js';
import type { Stop } from './types.js';

export type RouteProgressState = 'not_started' | 'moving' | 'at_stop' | 'completed';

export interface RoutePosition {
  state: RouteProgressState;
  lat: number;
  lon: number;
  speedKmh: number;
  /** Fraction of the route distance already covered, 0 to 1. */
  progress: number;
  nextStopSeq: number | null;
}

const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number): number => (deg * Math.PI) / 180;

export function haversineKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/**
 * Where a truck following the planned stops is at a given instant: parked at
 * the depot before departure, interpolated along the leg while driving,
 * standing at a stop while unloading, and at the last stop once finished.
 */
export function positionOnRoute(stops: readonly Stop[], at: Date): RoutePosition {
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last || stops.length < 2) {
    throw new InvalidRouteError('a route needs at least two stops');
  }

  const legsKm: number[] = [];
  for (let i = 1; i < stops.length; i++) {
    legsKm.push(haversineKm(stops[i - 1] as Stop, stops[i] as Stop));
  }
  const totalKm = legsKm.reduce((sum, km) => sum + km, 0);
  const now = at.getTime();

  if (now < Date.parse(first.departAt)) {
    const next = stops[1] as Stop;
    return still('not_started', first, 0, next.seq);
  }

  let coveredKm = 0;
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1] as Stop;
    const to = stops[i] as Stop;
    const legKm = legsKm[i - 1] as number;
    const departMs = Date.parse(from.departAt);
    const arriveMs = Date.parse(to.arriveAt);

    if (now < departMs) {
      return still('at_stop', from, ratio(coveredKm, totalKm), to.seq);
    }
    if (now < arriveMs) {
      const fraction = (now - departMs) / (arriveMs - departMs);
      return {
        state: 'moving',
        lat: from.lat + (to.lat - from.lat) * fraction,
        lon: from.lon + (to.lon - from.lon) * fraction,
        speedKmh: legKm / ((arriveMs - departMs) / 3_600_000),
        progress: ratio(coveredKm + legKm * fraction, totalKm),
        nextStopSeq: to.seq,
      };
    }
    coveredKm += legKm;
  }

  return still(now < Date.parse(last.departAt) ? 'at_stop' : 'completed', last, 1, null);
}

function ratio(km: number, totalKm: number): number {
  return totalKm === 0 ? 1 : Math.min(1, km / totalKm);
}

function still(
  state: RouteProgressState,
  stop: Stop,
  progress: number,
  nextStopSeq: number | null,
): RoutePosition {
  return { state, lat: stop.lat, lon: stop.lon, speedKmh: 0, progress, nextStopSeq };
}
