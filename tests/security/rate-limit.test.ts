import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../src/security/rate-limit.js';
import { FixedClock } from '../../src/simulator/clock.js';

const setup = (limit = 3) => {
  const clock = new FixedClock(new Date('2031-07-01T08:00:00.000Z'));
  return { clock, limiter: new RateLimiter({ limit, windowMs: 60_000, clock }) };
};

describe('RateLimiter', () => {
  it('allows up to the limit in a window and refuses the rest', () => {
    const { limiter } = setup(3);
    expect(limiter.take('tok_a')).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 60 });
    expect(limiter.take('tok_a').allowed).toBe(true);
    expect(limiter.take('tok_a')).toMatchObject({ allowed: true, remaining: 0 });
    expect(limiter.take('tok_a')).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
    expect(limiter.take('tok_a').allowed).toBe(false);
  });

  it('counts each token on its own', () => {
    const { limiter } = setup(1);
    expect(limiter.take('tok_a').allowed).toBe(true);
    expect(limiter.take('tok_a').allowed).toBe(false);
    expect(limiter.take('tok_b').allowed).toBe(true);
  });

  it('says how long to wait, and starts again when the window ends', () => {
    const { limiter, clock } = setup(1);
    limiter.take('tok_a');
    clock.advanceMinutes(0.75);
    expect(limiter.take('tok_a')).toMatchObject({ allowed: false, retryAfterSeconds: 15 });
    clock.advanceMinutes(0.25);
    expect(limiter.take('tok_a')).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 60 });
  });

  it('does not let refused requests extend the wait', () => {
    const { limiter, clock } = setup(1);
    limiter.take('tok_a');
    for (let i = 0; i < 100; i++) limiter.take('tok_a');
    clock.advanceMinutes(1);
    expect(limiter.take('tok_a').allowed).toBe(true);
  });

  it('never asks to retry in zero seconds', () => {
    const { limiter, clock } = setup(1);
    limiter.take('tok_a');
    clock.set(new Date('2031-07-01T08:00:59.999Z'));
    expect(limiter.take('tok_a').retryAfterSeconds).toBe(1);
  });
});
