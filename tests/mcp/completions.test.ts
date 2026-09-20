import { describe, expect, it, vi } from 'vitest';
import { generateFleet } from '../../src/simulator/generate.js';
import { testContext, type TestContextOptions } from '../helpers/context.js';
import { connectTestClient, type TestClient } from '../helpers/mcp-client.js';
import { WorldRepository } from '../helpers/world-repository.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });
const reeferIds = world.trucks.filter((t) => t.refrigerated).map((t) => t.id);

const connect = (overrides: Partial<TestContextOptions> = {}): Promise<TestClient> =>
  connectTestClient(
    testContext({ world, now: new Date('2026-01-07T10:00:00.000Z'), ...overrides }),
  );

const completePrompt = async (fleet: TestClient, value: string): Promise<string[]> => {
  const result = await fleet.client.complete({
    ref: { type: 'ref/prompt', name: 'investigate_temperature_excursion' },
    argument: { name: 'truck_id', value },
  });
  return result.completion.values;
};

const completeResource = async (
  fleet: TestClient,
  uri: string,
  name: string,
  value: string,
): Promise<string[]> => {
  const result = await fleet.client.complete({
    ref: { type: 'ref/resource', uri },
    argument: { name, value },
  });
  return result.completion.values;
};

describe('completion of the truck_id prompt argument', () => {
  it('suggests refrigerated trucks only, since only they can have an excursion', async () => {
    const fleet = await connect();
    expect(await completePrompt(fleet, '')).toEqual(reeferIds);
  });

  it('narrows by prefix, ignoring case', async () => {
    const fleet = await connect();
    const expected = reeferIds.filter((id) => id.startsWith('T-0'));
    expect(await completePrompt(fleet, 'T-0')).toEqual(expected);
    expect(await completePrompt(fleet, 't-0')).toEqual(expected);
    expect(await completePrompt(fleet, 'T-99')).toEqual([]);
  });

  it('keeps the argument listed as required', async () => {
    const fleet = await connect();
    const { prompts } = await fleet.client.listPrompts();
    const prompt = prompts.find((p) => p.name === 'investigate_temperature_excursion');
    expect(prompt?.arguments?.[0]).toMatchObject({ name: 'truck_id', required: true });
  });
});

describe('completion of resource template variables', () => {
  it('suggests truck ids for fleet://trucks/{id}', async () => {
    const fleet = await connect();
    expect(await completeResource(fleet, 'fleet://trucks/{id}', 'id', '')).toEqual(
      world.trucks.map((t) => t.id),
    );
    expect(await completeResource(fleet, 'fleet://trucks/{id}', 'id', 'T-1')).toEqual([
      'T-10',
      'T-11',
      'T-12',
    ]);
  });

  it('suggests the days of the simulated week for fleet://routes/{date}', async () => {
    const fleet = await connect();
    expect(await completeResource(fleet, 'fleet://routes/{date}', 'date', '')).toHaveLength(7);
    expect(await completeResource(fleet, 'fleet://routes/{date}', 'date', '2026-01-1')).toEqual([
      '2026-01-10',
      '2026-01-11',
    ]);
  });
});

describe('completion failures', () => {
  it('degrade to no suggestions and reach the operator, never the client', async () => {
    const onInternalError = vi.fn();
    const repo = new WorldRepository(world);
    repo.listTrucks = () => {
      throw new Error('SQLITE_CORRUPT: /app/data/fleet.db is malformed');
    };
    const fleet = await connect({ repo, onInternalError });

    expect(await completePrompt(fleet, 'T')).toEqual([]);
    expect(onInternalError).toHaveBeenCalledWith('completion', expect.any(Error));
  });
});
