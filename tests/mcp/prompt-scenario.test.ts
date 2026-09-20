import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { FixedClock } from '../../src/simulator/clock.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { openDatabase } from '../../src/store/database.js';
import { seedDatabase } from '../../src/store/seed-world.js';
import { connectTestClient, type TestClient } from '../helpers/mcp-client.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });

/** Production wiring (SQLite + simulated clock), with simulated time moved to `now`. */
async function connectAt(now: Date): Promise<TestClient> {
  const db = openDatabase(':memory:');
  seedDatabase(db, world);
  const systemClock = new FixedClock(new Date('2031-07-01T08:00:00.000Z'));
  const app = buildApp({ db, systemClock, onInternalError: () => undefined });
  systemClock.advanceMinutes((now.getTime() - app.context.clock.now().getTime()) / 60_000);
  return connectTestClient(app.context);
}

const capture = (text: string, pattern: RegExp): string => {
  const value = pattern.exec(text)?.[1];
  if (value === undefined) throw new Error(`the prompt does not contain ${String(pattern)}`);
  return value;
};

describe('scenario: following investigate_temperature_excursion to the letter', () => {
  const target = world.alerts.find((a) => a.severity === 'critical');
  if (!target) throw new Error('seed 42 should contain a critical alert');
  const now = new Date(Date.parse(target.startedAt) + 10 * 60_000);

  it('gives the model arguments that the tools accept and that lead to the excursion', async () => {
    const fleet = await connectAt(now);
    const prompt = await fleet.client.getPrompt({
      name: 'investigate_temperature_excursion',
      arguments: { truck_id: target.truckId },
    });
    const content = prompt.messages[0]?.content;
    const text = content?.type === 'text' ? content.text : '';

    // Every argument below is read from the prompt itself, as a model would.
    const from = capture(text, /from (\S+Z),/);
    const to = capture(text, /to (\S+Z):/);
    const date = capture(text, /list_routes with date (\d{4}-\d{2}-\d{2})/);
    const week = capture(text, /week (\d{4}-W\d{2})/);

    // Step 1
    const status = await fleet.call('get_truck_status', { truck_id: target.truckId });
    expect(status.data).toMatchObject({ last_temperature: { in_range: false } });

    // Step 2
    const alerts = (await fleet.call('list_temperature_alerts')).data?.alerts as {
      id: string;
      truck_id: string;
      ongoing: boolean;
    }[];
    expect(alerts.filter((a) => a.truck_id === target.truckId)).toContainEqual(
      expect.objectContaining({ id: target.id, ongoing: true }),
    );

    // Step 3: the suggested 24 hours contain the start of the excursion.
    const history = await fleet.call('get_temperature_history', {
      truck_id: target.truckId,
      from,
      to,
    });
    expect(history.isError).toBe(false);
    expect(from <= target.startedAt && target.startedAt <= to).toBe(true);
    const points = history.data?.points as { ts: string; max_c: number; min_c: number }[];
    expect(points.some((p) => p.max_c > 8 || p.min_c < 2)).toBe(true);

    // Step 4
    const routes = await fleet.call('list_routes', { date });
    expect(routes.data).toMatchObject({ date: now.toISOString().slice(0, 10), count: 8 });

    // Step 5: the suggested week is valid for whoever drives that truck today.
    const route = (routes.data?.routes as { truck_id: string | null; driver_id: string | null }[])
      .filter((r) => r.truck_id === target.truckId)
      .at(0);
    const driverId = route?.driver_id ?? world.drivers[0]?.id;
    const schedule = await fleet.call('get_driver_schedule', { driver_id: driverId, week });
    expect(schedule.isError).toBe(false);
    const days = schedule.data?.days as { date: string }[];
    expect(days.map((d) => d.date)).toContain(date);
  });

  it('offers the same truck through completion, resource and tool', async () => {
    const fleet = await connectAt(now);
    const { completion } = await fleet.client.complete({
      ref: { type: 'ref/prompt', name: 'investigate_temperature_excursion' },
      argument: { name: 'truck_id', value: target.truckId.slice(0, 3) },
    });
    expect(completion.values).toContain(target.truckId);

    const { contents } = await fleet.client.readResource({
      uri: `fleet://trucks/${target.truckId}`,
    });
    const first = contents[0];
    const viaResource: unknown = first && 'text' in first ? JSON.parse(first.text) : undefined;
    const viaTool = await fleet.call('get_truck_status', { truck_id: target.truckId });
    expect(viaResource).toEqual(viaTool.data);
  });
});
