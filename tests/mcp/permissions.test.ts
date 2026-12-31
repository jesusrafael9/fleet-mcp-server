import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ToolContext } from '../../src/mcp/context.js';
import { installTools } from '../../src/mcp/dispatch.js';
import { TOOLS } from '../../src/mcp/server.js';
import { defineTool, ok, type ToolDefinition } from '../../src/mcp/tool.js';
import type { Scope } from '../../src/security/scopes.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { testContext } from '../helpers/context.js';
import { connectTestClient, connectToServer, type TestClient } from '../helpers/mcp-client.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const NOW = new Date('2026-01-07T10:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });

const READ_TOOLS = [
  'get_driver_schedule',
  'get_temperature_history',
  'get_truck_status',
  'list_routes',
  'list_temperature_alerts',
  'list_trucks',
];

const NOT_AVAILABLE = {
  error: { code: 'tool_not_available', message: 'this tool is not available to this client' },
};

/** A tool with an effect we can observe, to test the permission machinery on its own. */
function probeTool(scope: Scope): { tool: ToolDefinition; calls: () => number } {
  const run = vi.fn((_context: ToolContext, args: { value: number }) =>
    ok({ doubled: args.value * 2 }),
  );
  const tool = defineTool({
    name: 'probe_write',
    scope,
    title: 'Probe',
    description: 'Test-only tool that records whether its handler ran.',
    input: z.strictObject({ value: z.number().int() }),
    output: z.object({ doubled: z.number() }),
    annotations: { readOnlyHint: false },
    run,
  });
  return { tool, calls: () => run.mock.calls.length };
}

async function connectWith(
  scopes: readonly Scope[],
  catalogue: readonly ToolDefinition[],
): Promise<{ fleet: TestClient; context: ToolContext }> {
  const context = testContext({ world, now: NOW, scopes });
  const server = new McpServer({ name: 'permission-test', version: '0.0.0' });
  installTools(server, context, catalogue);
  return { fleet: await connectToServer(server), context };
}

const names = async (fleet: TestClient): Promise<string[]> =>
  (await fleet.client.listTools()).tools.map((t) => t.name).sort();

describe('every capability', () => {
  it('requires exactly one known scope', () => {
    expect(TOOLS.map((t) => t.name).sort()).toEqual(READ_TOOLS);
    for (const tool of TOOLS) expect(tool.scope, tool.name).toBe('fleet:read');
  });
});

describe('a client without the scope of a tool', () => {
  it('does not see it in the listing', async () => {
    const probe = probeTool('fleet:write');
    const { fleet } = await connectWith(['fleet:read'], [...TOOLS, probe.tool]);
    expect(await names(fleet)).toEqual(READ_TOOLS);
  });

  it('cannot call it by guessing its name, and the handler never runs', async () => {
    const probe = probeTool('fleet:write');
    const { fleet } = await connectWith(['fleet:read', 'alerts:ack'], [...TOOLS, probe.tool]);

    const outcome = await fleet.call('probe_write', { value: 21 });
    expect(outcome.isError).toBe(true);
    expect(JSON.parse(outcome.text)).toEqual(NOT_AVAILABLE);
    expect(probe.calls()).toBe(0);
  });

  it('gets the same answer as for a tool that does not exist, so it cannot probe the catalogue', async () => {
    const probe = probeTool('fleet:write');
    const { fleet } = await connectWith(['fleet:read'], [...TOOLS, probe.tool]);
    const hidden = await fleet.call('probe_write', { value: 1 });
    const missing = await fleet.call('no_such_tool', { value: 1 });
    expect(hidden.text).toBe(missing.text);
    expect(hidden.text).not.toContain('probe_write');
    expect(missing.text).not.toContain('no_such_tool');
  });
});

describe('a client with the scope of a tool', () => {
  it('sees it and can call it', async () => {
    const probe = probeTool('fleet:write');
    const { fleet } = await connectWith(['fleet:write'], [...TOOLS, probe.tool]);
    expect(await names(fleet)).toEqual(['probe_write']);

    const outcome = await fleet.call('probe_write', { value: 21 });
    expect(outcome.isError).toBe(false);
    expect(outcome.data).toEqual({ doubled: 42 });
    expect(probe.calls()).toBe(1);
  });

  it('holds only that scope: one permission never implies another', async () => {
    const probe = probeTool('alerts:ack');
    const { fleet } = await connectWith(['alerts:ack'], [...TOOLS, probe.tool]);
    expect(await names(fleet)).toEqual(['probe_write']);
    expect((await fleet.call('list_trucks')).isError).toBe(true);

    const writer = await connectWith(['fleet:write'], [...TOOLS, probe.tool]);
    expect(await names(writer.fleet)).toEqual([]);
    expect((await writer.fleet.call('probe_write', { value: 1 })).isError).toBe(true);
    expect(probe.calls()).toBe(0);
  });
});

describe('the fleet server, by scope', () => {
  const connect = (scopes: readonly Scope[]): Promise<TestClient> =>
    connectTestClient(testContext({ world, now: NOW, scopes }));

  it('offers the read tools, the resources and the prompts to a read-only client', async () => {
    const fleet = await connect(['fleet:read']);
    expect(await names(fleet)).toEqual(READ_TOOLS);
    expect((await fleet.client.listResources()).resources.length).toBeGreaterThan(0);
    expect((await fleet.client.listPrompts()).prompts).toHaveLength(2);
  });

  it('offers no fleet data at all to a client without fleet:read', async () => {
    const fleet = await connect(['alerts:ack']);
    expect(await names(fleet)).toEqual([]);
    expect(fleet.client.getServerCapabilities()?.resources).toBeUndefined();
    expect(fleet.client.getServerCapabilities()?.prompts).toBeUndefined();

    await expect(fleet.client.readResource({ uri: 'fleet://alerts/open' })).rejects.toThrow();
    await expect(fleet.client.getPrompt({ name: 'daily_fleet_briefing' })).rejects.toThrow();
    const outcome = await fleet.call('list_trucks');
    expect(JSON.parse(outcome.text)).toEqual(NOT_AVAILABLE);
  });
});
