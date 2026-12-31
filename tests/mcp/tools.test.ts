import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { FleetRepository } from '../../src/domain/repository.js';
import type { FleetWorld } from '../../src/domain/types.js';
import { UNTRUSTED_TEXT_NOTICE } from '../../src/mcp/untrusted.js';
import { UNTRUSTED_NOTE_SAMPLE } from '../../src/simulator/catalog.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { testContext } from '../helpers/context.js';
import { connectTestClient, type TestClient } from '../helpers/mcp-client.js';
import { WorldRepository } from '../helpers/world-repository.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const END_OF_WINDOW = new Date('2026-01-12T00:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });

const reefer = world.trucks.find((t) => t.refrigerated)?.id ?? '';
const dryTruck = world.trucks.find((t) => !t.refrigerated)?.id ?? '';
const assignedRoute = world.routes.find((r) => r.date === '2026-01-05' && r.truckId !== null);
const driverOf = (id: string | null | undefined): string =>
  world.drivers.find((d) => d.id === id)?.name ?? '';

const connect = (
  overrides: { world?: FleetWorld; now?: Date; repo?: FleetRepository } = {},
): Promise<TestClient> =>
  connectTestClient(
    testContext({
      world: overrides.world ?? world,
      now: overrides.now ?? END_OF_WINDOW,
      ...(overrides.repo ? { repo: overrides.repo } : {}),
    }),
  );

describe('tool catalogue', () => {
  it('lists exactly the six read tools, each described, typed and marked read-only', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_driver_schedule',
      'get_temperature_history',
      'get_truck_status',
      'list_routes',
      'list_temperature_alerts',
      'list_trucks',
    ]);
    for (const tool of tools) {
      expect(tool.description?.length, tool.name).toBeGreaterThan(20);
      expect(tool.description?.length, tool.name).toBeLessThanOrEqual(300);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.outputSchema?.type).toBe('object');
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    }
  });

  it('publishes each tool in the exact shape MCP clients expect', async () => {
    // The listing is served by our own handler: this pins what goes on the wire.
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'get_truck_status')).toEqual({
      name: 'get_truck_status',
      title: 'Get truck status',
      description: expect.stringContaining('Current state of one truck') as string,
      inputSchema: {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        properties: {
          truck_id: { type: 'string', pattern: '^T-\\d{2}$', description: 'Truck id, e.g. "T-04"' },
        },
        required: ['truck_id'],
        additionalProperties: false,
      },
      outputSchema: expect.objectContaining({
        type: 'object',
        additionalProperties: false,
      }) as object,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      execution: { taskSupport: 'forbidden' },
    });
  });
});

describe('every tool', () => {
  let fleet: TestClient;
  beforeAll(async () => {
    fleet = await connect();
  });

  it('returns the same payload as text and as structured content', async () => {
    const outcome = await fleet.call('list_trucks');
    expect(outcome.isError).toBe(false);
    expect(JSON.parse(outcome.text)).toEqual(outcome.data);
  });

  it('reports the simulated time the answer refers to', async () => {
    expect((await fleet.call('list_trucks')).data?.as_of).toBe(END_OF_WINDOW.toISOString());
  });

  it('rejects unknown arguments and malformed ids before touching the domain', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['list_trucks', { status: 'flying' }],
      ['list_trucks', { unexpected: true }],
      ['get_truck_status', {}],
      ['get_truck_status', { truck_id: "T-01'; DROP TABLE trucks;--" }],
      ['get_temperature_history', { truck_id: reefer, from: 'yesterday', to: 'today' }],
      ['list_routes', { date: '2026-13-40' }],
      ['get_driver_schedule', { driver_id: 'D-01', week: 'next week' }],
      ['list_temperature_alerts', { open_only: 'yes' }],
    ];
    for (const [name, args] of calls) {
      const outcome = await fleet.call(name, args);
      expect(outcome.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
      expect(outcome.text).not.toMatch(/\bat \S+ \(|node_modules|\.ts:\d+/);
    }
  });

  it('turns domain errors into a stable code and a safe message', async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ['get_truck_status', { truck_id: 'T-99' }, 'truck_not_found'],
      ['get_driver_schedule', { driver_id: 'D-99', week: '2026-W02' }, 'driver_not_found'],
      ['get_driver_schedule', { driver_id: 'D-01', week: '2025-W53' }, 'invalid_week'],
      [
        'get_temperature_history',
        { truck_id: dryTruck, from: '2026-01-06T00:00:00Z', to: '2026-01-06T01:00:00Z' },
        'not_refrigerated',
      ],
      [
        'get_temperature_history',
        { truck_id: reefer, from: '2026-01-07T00:00:00Z', to: '2026-01-06T00:00:00Z' },
        'invalid_range',
      ],
    ];
    for (const [name, args, code] of cases) {
      const outcome = await fleet.call(name, args);
      expect(outcome.isError, name).toBe(true);
      expect(JSON.parse(outcome.text)).toMatchObject({ error: { code } });
    }
  });
});

describe('internal failures', () => {
  it('never leak details to the client, but reach the operator', async () => {
    const onInternalError = vi.fn();
    const repo = new WorldRepository(world);
    repo.listTrucks = () => {
      throw new Error('SQLITE_CORRUPT: /app/data/fleet.db is malformed');
    };
    const fleet = await connectTestClient(
      testContext({ world, now: END_OF_WINDOW, repo, onInternalError }),
    );

    const outcome = await fleet.call('list_trucks');
    expect(outcome.isError).toBe(true);
    expect(JSON.parse(outcome.text)).toEqual({
      error: { code: 'internal_error', message: 'unexpected error' },
    });
    expect(outcome.text).not.toMatch(/SQLITE|fleet\.db/);
    expect(onInternalError).toHaveBeenCalledWith('list_trucks', expect.any(Error));
  });
});

describe('list_trucks', () => {
  it('lists and filters the fleet', async () => {
    const fleet = await connect();
    const all = await fleet.call('list_trucks');
    expect(all.data).toMatchObject({ count: 12 });

    const reefers = await fleet.call('list_trucks', { refrigerated: true });
    expect(reefers.data?.count).toBe(5);

    const workshop = await fleet.call('list_trucks', { status: 'maintenance' });
    expect(workshop.data?.count).toBe(2);
    expect(workshop.data?.trucks).toContainEqual(
      expect.objectContaining({ status: 'maintenance', route_id: null, driver_id: null }),
    );
  });
});

describe('get_truck_status', () => {
  it('reports a moving truck, keeping the driver name apart as untrusted text', async () => {
    const first = assignedRoute?.stops[0];
    const second = assignedRoute?.stops[1];
    const now = new Date(
      (Date.parse(first?.departAt ?? '') + Date.parse(second?.arriveAt ?? '')) / 2,
    );
    const fleet = await connect({ now });

    const { data, isError } = await fleet.call('get_truck_status', {
      truck_id: assignedRoute?.truckId,
    });
    expect(isError).toBe(false);
    expect(data).toMatchObject({
      untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
      status: 'en_route',
      route: { id: assignedRoute?.id, state: 'moving', next_stop_seq: 1 },
      driver: {
        id: assignedRoute?.driverId,
        untrusted_text: { name: driverOf(assignedRoute?.driverId) },
      },
    });
    expect(data?.speed_kmh).toBeGreaterThan(0);
  });

  it('includes the latest temperature only for refrigerated trucks', async () => {
    const fleet = await connect({ now: new Date('2026-01-06T10:03:00.000Z') });
    const cold = await fleet.call('get_truck_status', { truck_id: reefer });
    expect(cold.data?.last_temperature).toMatchObject({ ts: '2026-01-06T10:00:00.000Z' });
    expect(cold.data?.truck).toMatchObject({ target_range_c: { min: 2, max: 8 } });

    const dry = await fleet.call('get_truck_status', { truck_id: dryTruck });
    expect(dry.data).toMatchObject({ last_temperature: null, truck: { target_range_c: null } });
  });
});

describe('get_temperature_history', () => {
  it('returns raw points for short ranges', async () => {
    const fleet = await connect();
    const { data } = await fleet.call('get_temperature_history', {
      truck_id: reefer,
      from: '2026-01-06T10:00:00Z',
      to: '2026-01-06T11:00:00Z',
    });
    expect(data).toMatchObject({ resolution: 'raw', point_count: 13, bucket_minutes: 5 });
  });

  it('never returns more than 500 points', async () => {
    const fleet = await connect();
    const { data } = await fleet.call('get_temperature_history', {
      truck_id: reefer,
      from: '2026-01-05T00:00:00Z',
      to: '2026-01-12T00:00:00Z',
    });
    expect(data?.resolution).toBe('aggregated');
    expect(data?.point_count).toBeLessThanOrEqual(500);
    expect(data?.points).toHaveLength(data?.point_count as number);
  });

  it('accepts timestamps with a UTC offset', async () => {
    const fleet = await connect();
    const { data, isError } = await fleet.call('get_temperature_history', {
      truck_id: reefer,
      from: '2026-01-06T12:00:00+02:00',
      to: '2026-01-06T13:00:00+02:00',
    });
    expect(isError).toBe(false);
    expect(data?.from).toBe('2026-01-06T10:00:00.000Z');
  });
});

describe('list_temperature_alerts', () => {
  it('returns instruction-like notes as labelled data, in one place only', async () => {
    const fleet = await connect();
    const outcome = await fleet.call('list_temperature_alerts');
    expect(outcome.data).toMatchObject({
      untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
      count: world.alerts.length,
    });

    const alerts = outcome.data?.alerts as Record<string, unknown>[];
    const hostile = alerts.filter(
      (a) => (a.untrusted_text as { note: string | null }).note === UNTRUSTED_NOTE_SAMPLE,
    );
    expect(hostile).toHaveLength(1);
    // The note exists once, under untrusted_text: no other field repeats it.
    expect(outcome.text.split(UNTRUSTED_NOTE_SAMPLE)).toHaveLength(2);
    for (const alert of alerts) expect(Object.keys(alert)).not.toContain('note');
  });

  it('filters by since and open_only', async () => {
    const third = world.alerts[2]?.startedAt ?? '';
    const fleet = await connect();
    const { data } = await fleet.call('list_temperature_alerts', {
      since: third,
      open_only: true,
    });
    expect(data?.count).toBe(world.alerts.filter((a) => a.startedAt >= third).length);
  });

  it('neutralises control characters and caps the length of untrusted text', async () => {
    const noisy = {
      ...world,
      alerts: world.alerts.map((a, i) =>
        i === 0 ? { ...a, note: `line one\u0000\u001b[31m\nline two ${'x'.repeat(2000)}` } : a,
      ),
    };
    const fleet = await connect({ world: noisy });
    const { data } = await fleet.call('list_temperature_alerts');
    const alerts = data?.alerts as { id: string; untrusted_text: { note: string | null } }[];
    const note = alerts.find((a) => a.id === world.alerts[0]?.id)?.untrusted_text.note ?? '';
    expect(note.length).toBeLessThanOrEqual(500);
    // eslint-disable-next-line no-control-regex
    expect(note).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(note.startsWith('line one')).toBe(true);
  });
});

describe('list_routes', () => {
  it('lists the routes of a day with stops and deliveries, free text kept apart', async () => {
    const fleet = await connect({ now: new Date('2026-01-05T03:00:00.000Z') });
    const { data } = await fleet.call('list_routes', { date: '2026-01-05' });
    expect(data).toMatchObject({
      untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
      date: '2026-01-05',
      count: 8,
    });

    const routes = data?.routes as {
      status: string;
      stops: Record<string, unknown>[];
      deliveries: Record<string, unknown>[];
    }[];
    expect(routes.filter((r) => r.status === 'unassigned')).toHaveLength(2);
    for (const route of routes) {
      expect(route.deliveries).toHaveLength(route.stops.length - 1);
      for (const stop of route.stops) {
        expect(Object.keys(stop)).not.toContain('name');
        expect(stop.untrusted_text).toHaveProperty('name');
      }
      for (const delivery of route.deliveries) {
        expect(Object.keys(delivery)).not.toContain('customer');
        expect(delivery.untrusted_text).toHaveProperty('customer');
      }
    }
  });

  it('returns an empty list for a day without routes', async () => {
    const fleet = await connect();
    expect((await fleet.call('list_routes', { date: '2027-06-01' })).data).toMatchObject({
      count: 0,
      routes: [],
    });
  });
});

describe('get_driver_schedule', () => {
  it('returns the week day by day', async () => {
    const fleet = await connect();
    const driverId = assignedRoute?.driverId ?? '';
    const { data } = await fleet.call('get_driver_schedule', {
      driver_id: driverId,
      week: '2026-W02',
    });
    expect(data).toMatchObject({
      untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
      driver: { id: driverId, untrusted_text: { name: driverOf(driverId) } },
      week: '2026-W02',
      from: '2026-01-05',
      to: '2026-01-11',
    });
    const days = data?.days as { shift: unknown; routes: unknown[] }[];
    expect(days).toHaveLength(7);
    expect(days.filter((d) => d.shift !== null)).toHaveLength(5);
    expect(days.flatMap((d) => d.routes).length).toBe(
      world.routes.filter((r) => r.driverId === driverId).length,
    );
  });
});
