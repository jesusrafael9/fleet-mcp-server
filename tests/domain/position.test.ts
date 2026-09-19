import { describe, expect, it } from 'vitest';
import { InvalidRouteError } from '../../src/domain/errors.js';
import { positionOnRoute } from '../../src/domain/position.js';
import type { Stop } from '../../src/domain/types.js';

const at = (time: string): Date => new Date(`2026-01-05T${time}:00.000Z`);

const STOPS: Stop[] = [
  { seq: 0, name: 'Depot', lat: 41, lon: -4, arriveAt: iso('07:00'), departAt: iso('07:00') },
  { seq: 1, name: 'Stop 1', lat: 41.3, lon: -4, arriveAt: iso('08:00'), departAt: iso('08:20') },
  { seq: 2, name: 'Stop 2', lat: 41.3, lon: -3.6, arriveAt: iso('09:00'), departAt: iso('09:15') },
];

function iso(time: string): string {
  return at(time).toISOString();
}

describe('positionOnRoute', () => {
  it('waits at the depot before departure', () => {
    const position = positionOnRoute(STOPS, at('06:30'));
    expect(position).toMatchObject({ state: 'not_started', lat: 41, lon: -4, progress: 0 });
    expect(position.speedKmh).toBe(0);
    expect(position.nextStopSeq).toBe(1);
  });

  it('interpolates along the current leg while moving', () => {
    const position = positionOnRoute(STOPS, at('07:30'));
    expect(position.state).toBe('moving');
    expect(position.lat).toBeCloseTo(41.15, 5);
    expect(position.lon).toBeCloseTo(-4, 5);
    expect(position.nextStopSeq).toBe(1);
    // 0.3 degrees of latitude is about 33 km, covered in one hour.
    expect(position.speedKmh).toBeGreaterThan(30);
    expect(position.speedKmh).toBeLessThan(37);
  });

  it('stands still while unloading at a stop', () => {
    const position = positionOnRoute(STOPS, at('08:10'));
    expect(position).toMatchObject({ state: 'at_stop', lat: 41.3, lon: -4, speedKmh: 0 });
    expect(position.nextStopSeq).toBe(2);
  });

  it('stays at the last stop once the route is completed', () => {
    const position = positionOnRoute(STOPS, at('12:00'));
    expect(position).toMatchObject({
      state: 'completed',
      lat: 41.3,
      lon: -3.6,
      progress: 1,
      speedKmh: 0,
      nextStopSeq: null,
    });
  });

  it('never moves backwards as the clock advances', () => {
    let previous = -1;
    for (let minute = 0; minute <= 180; minute += 5) {
      const now = new Date(at('06:45').getTime() + minute * 60_000);
      const { progress } = positionOnRoute(STOPS, now);
      expect(progress).toBeGreaterThanOrEqual(previous);
      expect(progress).toBeGreaterThanOrEqual(0);
      expect(progress).toBeLessThanOrEqual(1);
      previous = progress;
    }
    expect(previous).toBe(1);
  });

  it('rejects routes without at least two stops', () => {
    expect(() => positionOnRoute(STOPS.slice(0, 1), at('08:00'))).toThrow(InvalidRouteError);
  });
});
