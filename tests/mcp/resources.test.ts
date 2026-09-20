import { describe, expect, it, vi } from 'vitest';
import type { FleetWorld } from '../../src/domain/types.js';
import { UNTRUSTED_NOTE_SAMPLE } from '../../src/simulator/catalog.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { testContext, type TestContextOptions } from '../helpers/context.js';
import { connectTestClient, type TestClient } from '../helpers/mcp-client.js';
import { WorldRepository } from '../helpers/world-repository.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const NOON_WEDNESDAY = new Date('2026-01-07T12:00:00.000Z');
const END_OF_WINDOW = new Date('2026-01-12T00:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });

const RESOURCE_NOT_FOUND = -32002;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

const connect = (overrides: Partial<TestContextOptions> = {}): Promise<TestClient> =>
  connectTestClient(testContext({ world, now: NOON_WEDNESDAY, ...overrides }));

/** Text of a resource content block; fails the test if the block is binary. */
function textOf(content: { text: string } | { blob: string } | undefined): string {
  if (!content || !('text' in content)) throw new Error('expected a text resource');
  return content.text;
}

async function readJson(fleet: TestClient, uri: string): Promise<Record<string, unknown>> {
  const { contents } = await fleet.client.readResource({ uri });
  expect(contents).toHaveLength(1);
  const [content] = contents;
  expect(content).toMatchObject({ uri, mimeType: 'application/json' });
  return JSON.parse(textOf(content)) as Record<string, unknown>;
}

async function readError(
  fleet: TestClient,
  uri: string,
): Promise<{ code: number; message: string; data: unknown }> {
  try {
    await fleet.client.readResource({ uri });
  } catch (error) {
    const { code, message, data } = error as { code: number; message: string; data: unknown };
    return { code, message, data };
  }
  throw new Error(`reading ${uri} should have failed`);
}

describe('resource catalogue', () => {
  it('lists every truck, every day of the simulated week and the open alerts', async () => {
    const fleet = await connect();
    const { resources } = await fleet.client.listResources();
    const uris = resources.map((r) => r.uri);

    expect(uris.filter((u) => u.startsWith('fleet://trucks/'))).toEqual(
      world.trucks.map((t) => `fleet://trucks/${t.id}`),
    );
    expect(uris.filter((u) => u.startsWith('fleet://routes/'))).toEqual([
      'fleet://routes/2026-01-05',
      'fleet://routes/2026-01-06',
      'fleet://routes/2026-01-07',
      'fleet://routes/2026-01-08',
      'fleet://routes/2026-01-09',
      'fleet://routes/2026-01-10',
      'fleet://routes/2026-01-11',
    ]);
    expect(uris).toContain('fleet://alerts/open');
    expect(resources).toHaveLength(12 + 7 + 1);

    for (const resource of resources) {
      expect(resource.mimeType, resource.uri).toBe('application/json');
      expect(resource.name.length, resource.uri).toBeGreaterThan(0);
    }
  });

  it('publishes the two URI templates', async () => {
    const fleet = await connect();
    const { resourceTemplates } = await fleet.client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate).sort()).toEqual([
      'fleet://routes/{date}',
      'fleet://trucks/{id}',
    ]);
    for (const template of resourceTemplates) {
      expect(template.description?.length).toBeGreaterThan(20);
      expect(template.mimeType).toBe('application/json');
    }
  });

  it('never puts free text from data into the listing', async () => {
    const fleet = await connect();
    const listing = JSON.stringify(await fleet.client.listResources());
    for (const driver of world.drivers) expect(listing).not.toContain(driver.name);
    expect(listing).not.toContain(UNTRUSTED_NOTE_SAMPLE);
  });
});

describe('fleet://trucks/{id}', () => {
  it('returns the same payload as get_truck_status', async () => {
    const fleet = await connect();
    const truck = world.trucks.find((t) => t.refrigerated && !t.inMaintenance);
    const viaResource = await readJson(fleet, `fleet://trucks/${truck?.id ?? ''}`);
    const viaTool = await fleet.call('get_truck_status', { truck_id: truck?.id });
    expect(viaResource).toEqual(viaTool.data);
    expect(viaResource).toHaveProperty('untrusted_text_notice');
  });

  it('reports an unknown truck as resource-not-found, with a stable code', async () => {
    const fleet = await connect();
    const error = await readError(fleet, 'fleet://trucks/T-99');
    expect(error.code).toBe(RESOURCE_NOT_FOUND);
    expect(error.data).toEqual({ code: 'truck_not_found' });
  });

  it('rejects malformed ids before touching the domain', async () => {
    const fleet = await connect();
    for (const uri of ['fleet://trucks/abc', 'fleet://trucks/T-1', "fleet://trucks/T-01'--"]) {
      const error = await readError(fleet, uri);
      expect(error.code, uri).toBe(INVALID_PARAMS);
      expect(error.message).not.toMatch(/\bat \S+ \(|node_modules|\.ts:\d+/);
    }
  });
});

describe('fleet://routes/{date}', () => {
  it('returns the same payload as list_routes', async () => {
    const fleet = await connect();
    const viaResource = await readJson(fleet, 'fleet://routes/2026-01-07');
    const viaTool = await fleet.call('list_routes', { date: '2026-01-07' });
    expect(viaResource).toEqual(viaTool.data);
    expect(viaResource.count).toBe(8);
  });

  it('returns an empty day for a valid date without routes', async () => {
    const fleet = await connect();
    expect(await readJson(fleet, 'fleet://routes/2027-06-01')).toMatchObject({
      count: 0,
      routes: [],
    });
  });

  it('rejects impossible dates', async () => {
    const fleet = await connect();
    for (const uri of ['fleet://routes/2026-13-40', 'fleet://routes/today']) {
      expect((await readError(fleet, uri)).code, uri).toBe(INVALID_PARAMS);
    }
  });
});

describe('fleet://alerts/open', () => {
  const acknowledgeFirst = (source: FleetWorld): FleetWorld => ({
    ...source,
    alerts: source.alerts.map((a, i) => (i === 0 ? { ...a, acknowledged: true } : a)),
  });

  it('returns the same payload as list_temperature_alerts with open_only', async () => {
    const fleet = await connect({ world: acknowledgeFirst(world), now: END_OF_WINDOW });
    const viaResource = await readJson(fleet, 'fleet://alerts/open');
    const viaTool = await fleet.call('list_temperature_alerts', { open_only: true });
    expect(viaResource).toEqual(viaTool.data);
    expect(viaResource.count).toBe(world.alerts.length - 1);
  });

  it('only shows what has happened so far', async () => {
    const fleet = await connect({ now: NOON_WEDNESDAY });
    const { alerts } = (await readJson(fleet, 'fleet://alerts/open')) as {
      alerts: { started_at: string }[];
    };
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.length).toBeLessThan(world.alerts.length);
    expect(alerts.every((a) => a.started_at <= NOON_WEDNESDAY.toISOString())).toBe(true);
  });

  it('carries the instruction-like note as labelled data, in one place only', async () => {
    const fleet = await connect({ now: END_OF_WINDOW });
    const { contents } = await fleet.client.readResource({ uri: 'fleet://alerts/open' });
    const text = textOf(contents[0]);
    expect(text.split(UNTRUSTED_NOTE_SAMPLE)).toHaveLength(2);

    const { alerts } = JSON.parse(text) as {
      alerts: { untrusted_text: { note: string | null } }[];
    };
    expect(alerts.filter((a) => a.untrusted_text.note === UNTRUSTED_NOTE_SAMPLE)).toHaveLength(1);
  });
});

describe('resource failures', () => {
  it('reports URIs outside the catalogue as invalid', async () => {
    const fleet = await connect();
    for (const uri of ['fleet://drivers/D-01', 'fleet://alerts/closed', 'file:///etc/passwd']) {
      expect((await readError(fleet, uri)).code, uri).toBe(INVALID_PARAMS);
    }
  });

  it('never leak internal details to the client, but reach the operator', async () => {
    const onInternalError = vi.fn();
    const repo = new WorldRepository(world);
    repo.listAlerts = () => {
      throw new Error('SQLITE_CORRUPT: /app/data/fleet.db is malformed');
    };
    const fleet = await connect({ repo, onInternalError });

    const error = await readError(fleet, 'fleet://alerts/open');
    expect(error.code).toBe(INTERNAL_ERROR);
    expect(error.message).toContain('unexpected error');
    expect(error.message).not.toMatch(/SQLITE|fleet\.db/);
    expect(onInternalError).toHaveBeenCalledWith('fleet://alerts/open', expect.any(Error));
  });
});
