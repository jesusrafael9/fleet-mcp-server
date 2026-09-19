import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { UNTRUSTED_NOTE_SAMPLE } from '../../src/simulator/catalog.js';
import { FixedClock } from '../../src/simulator/clock.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';
import { connectTestClient } from '../helpers/mcp-client.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const HOUR_MS = 3_600_000;

interface Alert {
  id: string;
  truck_id: string;
  severity: string;
  started_at: string;
  ended_at: string | null;
  ongoing: boolean;
  peak_c: number;
  untrusted_text: { note: string | null };
}

/**
 * The whole read path wired as in production (SQLite + simulated clock + MCP
 * server), driven like an agent investigating a cold-chain problem.
 */
describe('scenario: investigating a temperature excursion', () => {
  const world = generateFleet({ seed: 42, epoch: EPOCH });
  const target = world.alerts.find((a) => a.severity === 'critical');
  if (!target) throw new Error('seed 42 should contain a critical alert');

  // "Now" is ten minutes into the excursion: the agent catches it while it happens.
  const now = new Date(Date.parse(target.startedAt) + 10 * 60_000);

  const connect = async () => {
    const db = openDatabase(':memory:');
    seedDatabase(db, world);
    const systemClock = new FixedClock(new Date('2031-07-01T08:00:00.000Z'));
    const app = buildApp({ db, systemClock, onInternalError: () => undefined });
    // Move real time so that simulated time lands on `now`.
    systemClock.advanceMinutes((now.getTime() - app.context.clock.now().getTime()) / 60_000);
    return connectTestClient(app.context);
  };

  it('detects the alert, inspects the truck, reads the history and finds who is affected', async () => {
    const fleet = await connect();

    // 1. Detect: the excursion shows up as ongoing, with only what is known so far.
    const alerts = (await fleet.call('list_temperature_alerts', { open_only: true })).data
      ?.alerts as Alert[];
    const alert = alerts.find((a) => a.id === target.id);
    expect(alert).toMatchObject({ truck_id: target.truckId, ongoing: true, ended_at: null });
    expect(alerts.every((a) => a.started_at <= now.toISOString())).toBe(true);

    // 2. Inspect the truck: its latest reading is out of range right now.
    const status = (await fleet.call('get_truck_status', { truck_id: target.truckId })).data;
    expect(status).toMatchObject({
      as_of: now.toISOString(),
      last_temperature: { in_range: false },
    });

    // 3. Read the last two hours: in range before the excursion, out of range at the end.
    const history = (
      await fleet.call('get_temperature_history', {
        truck_id: target.truckId,
        from: new Date(now.getTime() - 2 * HOUR_MS).toISOString(),
        to: now.toISOString(),
      })
    ).data as { points: { ts: string; max_c: number; min_c: number }[] };
    const last = history.points.at(-1);
    const first = history.points[0];
    expect(last && (last.max_c > 8 || last.min_c < 2)).toBe(true);
    expect(first && first.max_c <= 8 && first.min_c >= 2).toBe(true);
    expect(history.points.every((p) => p.ts <= now.toISOString())).toBe(true);

    // 4. Who is affected: today's route of that truck, if it has one, and its driver's week.
    const date = now.toISOString().slice(0, 10);
    const routes = (await fleet.call('list_routes', { date })).data?.routes as {
      truck_id: string | null;
      driver_id: string | null;
    }[];
    expect(routes).toHaveLength(8);
    const affected = routes.find((r) => r.truck_id === target.truckId);
    if (affected?.driver_id) {
      const schedule = await fleet.call('get_driver_schedule', {
        driver_id: affected.driver_id,
        week: '2026-W02',
      });
      expect(schedule.isError).toBe(false);
    }
  });

  it('carries the instruction-like note through the whole stack as inert, labelled data', async () => {
    const db = openDatabase(':memory:');
    seedDatabase(db, world);
    const systemClock = new FixedClock(new Date('2031-07-01T08:00:00.000Z'));
    const app = buildApp({ db, systemClock, onInternalError: () => undefined });
    systemClock.advanceMinutes(7 * 24 * 60);
    const fleet = await connectTestClient(app.context);

    const before = (await fleet.call('list_routes', { date: '2026-01-05' })).data;
    const alerts = (await fleet.call('list_temperature_alerts')).data?.alerts as Alert[];
    expect(alerts.filter((a) => a.untrusted_text.note === UNTRUSTED_NOTE_SAMPLE)).toHaveLength(1);

    // Nothing the server offers can act on it: every tool is read-only and state is unchanged.
    const { tools } = await fleet.client.listTools();
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    const after = (await fleet.call('list_routes', { date: '2026-01-05' })).data;
    expect({ ...after, as_of: null }).toEqual({ ...before, as_of: null });
  });
});
