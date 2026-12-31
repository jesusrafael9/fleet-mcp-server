import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildApp, CLOCK_START_OFFSET_MS, NotSeededError } from '../src/app.js';
import { SERVER_VERSION } from '../src/mcp/server.js';
import { principalOf } from '../src/security/scopes.js';
import { FixedClock } from '../src/simulator/clock.js';
import { generateFleet } from '../src/simulator/generate.js';
import { openDatabase } from '../src/store/database.js';
import { seedDatabase } from '../src/store/seed-world.js';

const EPOCH = new Date('2026-03-02T00:00:00.000Z');
const realClock = (): FixedClock => new FixedClock(new Date('2031-07-01T08:00:00.000Z'));

describe('buildApp', () => {
  it('refuses to start on a database that has not been seeded', () => {
    const db = openDatabase(':memory:');
    expect(() =>
      buildApp({ db, systemClock: realClock(), onInternalError: () => undefined }),
    ).toThrow(NotSeededError);
  });

  it('starts the simulated clock inside the seeded window and lets it run in real time', () => {
    const db = openDatabase(':memory:');
    seedDatabase(db, generateFleet({ seed: 42, epoch: EPOCH }));
    const systemClock = realClock();

    const app = buildApp({ db, systemClock, onInternalError: () => undefined });
    const start = EPOCH.getTime() + CLOCK_START_OFFSET_MS;
    expect(app.clock.now().getTime()).toBe(start);
    expect(app.seedInfo).toEqual({ seed: 42, epoch: EPOCH.toISOString(), days: 7 });
    const context = app.contextFor(principalOf('stdio', ['fleet:read']));
    expect(context.window).toEqual({ firstDate: '2026-03-02', lastDate: '2026-03-08' });
    expect(context.principal.actor).toBe('stdio');

    systemClock.advanceMinutes(30);
    expect(app.clock.now().getTime()).toBe(start + 30 * 60_000);
  });

  it('starts at a moment with trucks on the road and temperature history to look at', () => {
    expect(CLOCK_START_OFFSET_MS).toBeGreaterThan(24 * 3_600_000);
    const hourOfDay = (CLOCK_START_OFFSET_MS / 3_600_000) % 24;
    expect(hourOfDay).toBeGreaterThanOrEqual(9);
    expect(hourOfDay).toBeLessThanOrEqual(12);
  });
});

describe('server identity', () => {
  it('reports the version of package.json', () => {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    expect(SERVER_VERSION).toBe(manifest.version);
  });
});
