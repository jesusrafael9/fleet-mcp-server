import { describe, expect, it } from 'vitest';
import { FixedClock, SimulatedClock } from '../../src/simulator/clock.js';

describe('FixedClock', () => {
  it('always returns the instant it was given', () => {
    const clock = new FixedClock(new Date('2026-01-05T10:00:00.000Z'));
    expect(clock.now().toISOString()).toBe('2026-01-05T10:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-01-05T10:00:00.000Z');
  });

  it('moves only when told to', () => {
    const clock = new FixedClock(new Date('2026-01-05T10:00:00.000Z'));
    clock.advanceMinutes(90);
    expect(clock.now().toISOString()).toBe('2026-01-05T11:30:00.000Z');
    clock.set(new Date('2026-01-06T00:00:00.000Z'));
    expect(clock.now().toISOString()).toBe('2026-01-06T00:00:00.000Z');
  });

  it('hands out copies, so callers cannot mutate its state', () => {
    const clock = new FixedClock(new Date('2026-01-05T10:00:00.000Z'));
    clock.now().setUTCFullYear(1999);
    expect(clock.now().toISOString()).toBe('2026-01-05T10:00:00.000Z');
  });
});

describe('SimulatedClock', () => {
  it('starts at the simulated instant and advances with the underlying clock', () => {
    const real = new FixedClock(new Date('2031-07-01T08:00:00.000Z'));
    const clock = new SimulatedClock(new Date('2026-01-05T10:00:00.000Z'), real);
    expect(clock.now().toISOString()).toBe('2026-01-05T10:00:00.000Z');
    real.advanceMinutes(45);
    expect(clock.now().toISOString()).toBe('2026-01-05T10:45:00.000Z');
  });
});
