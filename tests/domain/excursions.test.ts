import { describe, expect, it } from 'vitest';
import { classifySeverity, detectExcursions } from '../../src/domain/excursions.js';
import type { TemperatureReading } from '../../src/domain/types.js';

const RANGE = { minC: 2, maxC: 8 };
const START = Date.parse('2026-01-05T00:00:00.000Z');

const series = (values: number[]): TemperatureReading[] =>
  values.map((celsius, i) => ({
    truckId: 'T-01',
    ts: new Date(START + i * 5 * 60_000).toISOString(),
    celsius,
  }));

describe('detectExcursions', () => {
  it('finds nothing when every reading is in range (bounds included)', () => {
    expect(detectExcursions(series([2, 5, 8, 4]), RANGE)).toEqual([]);
  });

  it('groups consecutive out-of-range readings into one excursion', () => {
    const [excursion, ...rest] = detectExcursions(series([5, 8.5, 9.4, 8.2, 5, 5]), RANGE);
    expect(rest).toEqual([]);
    expect(excursion).toEqual({
      startedAt: '2026-01-05T00:05:00.000Z',
      endedAt: '2026-01-05T00:20:00.000Z',
      durationMin: 15,
      peakC: 9.4,
      maxDeviationC: 1.4,
    });
  });

  it('detects excursions below the minimum too', () => {
    const [excursion] = detectExcursions(series([5, 1.5, 0.5, 5]), RANGE);
    expect(excursion?.peakC).toBe(0.5);
    expect(excursion?.maxDeviationC).toBe(1.5);
  });

  it('separates excursions split by an in-range reading', () => {
    expect(detectExcursions(series([9, 5, 9, 9, 5]), RANGE)).toHaveLength(2);
  });

  it('reports an excursion that is still ongoing at the end of the series', () => {
    const [excursion] = detectExcursions(series([5, 9, 9.5]), RANGE);
    expect(excursion?.endedAt).toBeNull();
    expect(excursion?.durationMin).toBe(10);
  });
});

describe('classifySeverity', () => {
  it('is a warning when the excursion is short and shallow', () => {
    expect(classifySeverity({ durationMin: 25, maxDeviationC: 1.9 })).toBe('warning');
  });

  it('is critical from 30 minutes or from 2 °C of deviation', () => {
    expect(classifySeverity({ durationMin: 30, maxDeviationC: 0.5 })).toBe('critical');
    expect(classifySeverity({ durationMin: 5, maxDeviationC: 2 })).toBe('critical');
  });
});
