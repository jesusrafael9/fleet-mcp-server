import type { AlertSeverity, TemperatureRange, TemperatureReading } from './types.js';

export const READING_INTERVAL_MIN = 5;

export interface Excursion {
  startedAt: string;
  /** Timestamp of the first in-range reading after the excursion; null while ongoing. */
  endedAt: string | null;
  durationMin: number;
  /** The reading furthest from the target range. */
  peakC: number;
  maxDeviationC: number;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function deviation(celsius: number, range: TemperatureRange): number {
  if (celsius > range.maxC) return celsius - range.maxC;
  if (celsius < range.minC) return range.minC - celsius;
  return 0;
}

/**
 * Groups consecutive out-of-range readings into excursions.
 * `readings` must belong to one truck and be sorted by time.
 */
export function detectExcursions(
  readings: readonly TemperatureReading[],
  range: TemperatureRange,
): Excursion[] {
  const excursions: Excursion[] = [];
  let open: { startedAt: string; count: number; peakC: number; maxDeviationC: number } | null =
    null;

  const close = (endedAt: string | null): void => {
    if (!open) return;
    excursions.push({
      startedAt: open.startedAt,
      endedAt,
      durationMin: open.count * READING_INTERVAL_MIN,
      peakC: open.peakC,
      maxDeviationC: round1(open.maxDeviationC),
    });
    open = null;
  };

  for (const reading of readings) {
    const dev = deviation(reading.celsius, range);
    if (dev === 0) {
      close(reading.ts);
      continue;
    }
    if (!open) {
      open = { startedAt: reading.ts, count: 0, peakC: reading.celsius, maxDeviationC: 0 };
    }
    open.count += 1;
    if (dev > open.maxDeviationC) {
      open.maxDeviationC = dev;
      open.peakC = reading.celsius;
    }
  }
  close(null);

  return excursions;
}

export function classifySeverity(
  excursion: Pick<Excursion, 'durationMin' | 'maxDeviationC'>,
): AlertSeverity {
  return excursion.durationMin >= 30 || excursion.maxDeviationC >= 2 ? 'critical' : 'warning';
}
