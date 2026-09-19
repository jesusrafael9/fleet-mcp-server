import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/simulator/prng.js';

const take = (n: number, next: () => number): number[] => Array.from({ length: n }, next);

describe('createRng', () => {
  it('produces the same sequence for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    expect(take(50, () => a.next())).toEqual(take(50, () => b.next()));
  });

  it('produces different sequences for different seeds', () => {
    const a = createRng(42);
    const b = createRng(43);
    expect(take(10, () => a.next())).not.toEqual(take(10, () => b.next()));
  });

  it('returns floats in [0, 1)', () => {
    const rng = createRng(7);
    for (const value of take(1000, () => rng.next())) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('returns integers within inclusive bounds and reaches both ends', () => {
    const rng = createRng(7);
    const values = take(500, () => rng.int(3, 6));
    expect(new Set(values)).toEqual(new Set([3, 4, 5, 6]));
  });

  it('shuffles without losing or duplicating items, and without mutating the input', () => {
    const rng = createRng(7);
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const shuffled = rng.shuffle(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...shuffled].sort((x, y) => x - y)).toEqual(input);
  });

  it('refuses to pick from an empty list', () => {
    expect(() => createRng(1).pick([])).toThrow(RangeError);
  });

  it('forks independent, reproducible streams by label', () => {
    const tempsA = createRng(42).fork('temps');
    const tempsB = createRng(42).fork('temps');
    const routes = createRng(42).fork('routes');
    const first = take(5, () => tempsA.next());
    expect(first).toEqual(take(5, () => tempsB.next()));
    expect(first).not.toEqual(take(5, () => routes.next()));
  });

  it('forking does not depend on how much of the parent stream was consumed', () => {
    const fresh = createRng(42);
    const used = createRng(42);
    take(100, () => used.next());
    expect(fresh.fork('x').next()).toBe(used.fork('x').next());
  });
});
