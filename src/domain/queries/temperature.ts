import { InvalidRangeError, NotRefrigeratedError, TruckNotFoundError } from '../errors.js';
import { classifySeverity, detectExcursions, READING_INTERVAL_MIN } from '../excursions.js';
import type { FleetRepository } from '../repository.js';
import type {
  IsoTimestamp,
  TemperatureAlert,
  TemperatureRange,
  TemperatureReading,
} from '../types.js';

export const MAX_HISTORY_POINTS = 500;
export const MAX_HISTORY_RANGE_DAYS = 7;

const DAY_MS = 86_400_000;
const round1 = (value: number): number => Math.round(value * 10) / 10;

export interface TemperatureHistoryQuery {
  truckId: string;
  from: Date;
  to: Date;
}

export interface TemperaturePoint {
  /** Timestamp of the first reading in the point. */
  ts: IsoTimestamp;
  avgC: number;
  minC: number;
  maxC: number;
  samples: number;
}

export interface TemperatureHistory {
  truckId: string;
  targetRange: TemperatureRange;
  from: IsoTimestamp;
  /** Effective end: never later than the current instant. */
  to: IsoTimestamp;
  resolution: 'raw' | 'aggregated';
  bucketMinutes: number;
  points: TemperaturePoint[];
}

export function getTemperatureHistory(
  repo: FleetRepository,
  now: Date,
  query: TemperatureHistoryQuery,
): TemperatureHistory {
  const fromMs = query.from.getTime();
  const toMs = query.to.getTime();
  if (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs >= toMs) {
    throw new InvalidRangeError('from must be earlier than to');
  }
  if (toMs - fromMs > MAX_HISTORY_RANGE_DAYS * DAY_MS) {
    throw new InvalidRangeError(`the range cannot exceed ${String(MAX_HISTORY_RANGE_DAYS)} days`);
  }

  const truck = repo.getTruck(query.truckId);
  if (!truck) throw new TruckNotFoundError(query.truckId);
  if (!truck.tempRange) throw new NotRefrigeratedError(truck.id);

  const from = query.from.toISOString();
  const to = new Date(Math.min(toMs, now.getTime())).toISOString();
  const readings = from <= to ? repo.listReadings(truck.id, from, to) : [];
  const bucketSize = Math.max(1, Math.ceil(readings.length / MAX_HISTORY_POINTS));

  return {
    truckId: truck.id,
    targetRange: truck.tempRange,
    from,
    to,
    resolution: bucketSize === 1 ? 'raw' : 'aggregated',
    bucketMinutes: bucketSize * READING_INTERVAL_MIN,
    points: aggregate(readings, bucketSize),
  };
}

/** Buckets keep min and max, so averaging never hides an excursion. */
function aggregate(
  readings: readonly TemperatureReading[],
  bucketSize: number,
): TemperaturePoint[] {
  const points: TemperaturePoint[] = [];
  for (let i = 0; i < readings.length; i += bucketSize) {
    const bucket = readings.slice(i, i + bucketSize);
    const first = bucket[0];
    if (!first) continue;
    const values = bucket.map((r) => r.celsius);
    points.push({
      ts: first.ts,
      avgC: round1(values.reduce((sum, v) => sum + v, 0) / values.length),
      minC: Math.min(...values),
      maxC: Math.max(...values),
      samples: values.length,
    });
  }
  return points;
}

export interface AlertQuery {
  since?: Date;
  openOnly?: boolean;
}

export interface AlertReport extends TemperatureAlert {
  /** True while the temperature is still out of range at the current instant. */
  ongoing: boolean;
}

/**
 * Alerts as they are known at `now`, newest first. An excursion still in
 * progress reports only the duration, peak and severity observed so far.
 */
export function listTemperatureAlerts(
  repo: FleetRepository,
  now: Date,
  query: AlertQuery,
): AlertReport[] {
  const nowIso = now.toISOString();
  const alerts = repo.listAlerts({
    startedAtOrBefore: nowIso,
    ...(query.since ? { since: query.since.toISOString() } : {}),
    ...(query.openOnly === undefined ? {} : { openOnly: query.openOnly }),
  });

  return alerts
    .map((alert) => {
      if (alert.endedAt !== null && alert.endedAt <= nowIso) return { ...alert, ongoing: false };
      return { ...alert, ...observedSoFar(repo, alert, nowIso), ongoing: true };
    })
    .reverse();
}

function observedSoFar(
  repo: FleetRepository,
  alert: TemperatureAlert,
  nowIso: IsoTimestamp,
): Pick<TemperatureAlert, 'endedAt' | 'durationMin' | 'peakC' | 'maxDeviationC' | 'severity'> {
  const range = repo.getTruck(alert.truckId)?.tempRange;
  const readings = repo.listReadings(alert.truckId, alert.startedAt, nowIso);
  const [soFar] = range ? detectExcursions(readings, range) : [];
  if (!soFar) {
    return {
      endedAt: null,
      durationMin: alert.durationMin,
      peakC: alert.peakC,
      maxDeviationC: alert.maxDeviationC,
      severity: alert.severity,
    };
  }
  return {
    endedAt: null,
    durationMin: soFar.durationMin,
    peakC: soFar.peakC,
    maxDeviationC: soFar.maxDeviationC,
    severity: classifySeverity(soFar),
  };
}
