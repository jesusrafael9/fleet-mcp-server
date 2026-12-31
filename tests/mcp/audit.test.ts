import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ToolContext } from '../../src/mcp/context.js';
import { installTools } from '../../src/mcp/dispatch.js';
import { TOOLS } from '../../src/mcp/server.js';
import { defineTool, ok } from '../../src/mcp/tool.js';
import type { StoredAuditEntry } from '../../src/security/audit.js';
import { hashArgs } from '../../src/security/hashing.js';
import type { Scope } from '../../src/security/scopes.js';
import { FixedClock } from '../../src/simulator/clock.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { testContext, type TestContextOptions, WALL_CLOCK_START } from '../helpers/context.js';
import { connectTestClient, connectToServer, type TestClient } from '../helpers/mcp-client.js';
import { WorldRepository } from '../helpers/world-repository.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const NOW = new Date('2026-01-07T10:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });
const reefer = world.trucks.find((t) => t.refrigerated)?.id ?? '';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function connect(
  overrides: Partial<TestContextOptions> = {},
): Promise<{ fleet: TestClient; context: ToolContext; rows: () => StoredAuditEntry[] }> {
  const context = testContext({ world, now: NOW, ...overrides });
  return { fleet: await connectTestClient(context), context, rows: () => context.audit.tail(100) };
}

/** A tool that takes free text and a secret, to see what reaches the audit log. */
const noteTool = defineTool({
  name: 'probe_note',
  scope: 'alerts:ack',
  title: 'Probe note',
  description: 'Test-only tool with a free-text argument and a secret argument.',
  input: z.strictObject({
    alert_id: z.string().max(10),
    note: z.string().max(500),
    confirmation_token: z.string().max(100).optional(),
  }),
  output: z.object({ length: z.number() }),
  annotations: { readOnlyHint: true },
  sensitiveArgs: ['note', 'confirmation_token'],
  run: (_context, args) => ok({ length: args.note.length }),
});

async function connectProbe(
  scopes: readonly Scope[],
): Promise<{ fleet: TestClient; rows: () => StoredAuditEntry[] }> {
  const context = testContext({ world, now: NOW, scopes, actor: 'token:tok_test' });
  const server = new McpServer({ name: 'audit-test', version: '0.0.0' });
  installTools(server, context, [...TOOLS, noteTool]);
  return { fleet: await connectToServer(server), rows: () => context.audit.tail(100) };
}

describe('audit log: one row per call', () => {
  it('records a successful call with who, what, when and how long', async () => {
    const { fleet, context, rows } = await connect();
    (context.wallClock as FixedClock).set(new Date('2031-07-01T09:30:00.000Z'));

    await fleet.call('get_truck_status', { truck_id: reefer });

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      id: 1,
      ts: '2031-07-01T09:30:00.000Z',
      actor: 'stdio',
      tool: 'get_truck_status',
      argsHash: hashArgs({ truck_id: reefer }),
      argsRedacted: JSON.stringify({ truck_id: reefer }),
      outcome: 'ok',
      durationMs: 0,
    });
    expect(rows()[0]?.requestId).toMatch(UUID);
  });

  it('uses real time, not simulated time, so entries from different runs line up', async () => {
    const { fleet, rows } = await connect();
    await fleet.call('list_trucks');
    expect(rows()[0]?.ts).toBe(WALL_CLOCK_START.toISOString());
    expect(rows()[0]?.ts).not.toContain('2026-01-07');
  });

  it('measures the duration with the injected clock', async () => {
    const context = testContext({ world, now: NOW });
    const repo = new WorldRepository(world);
    const listTrucks = repo.listTrucks.bind(repo);
    repo.listTrucks = () => {
      (context.wallClock as FixedClock).advanceMinutes(0.002);
      return listTrucks();
    };
    const fleet = await connectTestClient({ ...context, repo });

    await fleet.call('list_trucks');
    expect(context.audit.tail(1)[0]?.durationMs).toBe(120);
  });

  it('gives every call its own request id', async () => {
    const { fleet, rows } = await connect();
    await fleet.call('list_trucks');
    await fleet.call('list_trucks');
    const ids = rows().map((r) => r.requestId);
    expect(new Set(ids).size).toBe(2);
  });

  it('records domain errors, invalid arguments and unknown tools as errors', async () => {
    const { fleet, rows } = await connect();
    await fleet.call('get_truck_status', { truck_id: 'T-99' });
    await fleet.call('get_truck_status', { truck_id: "T-01'; DROP TABLE trucks;--", extra: 1 });
    await fleet.call('launch_missiles', { target: 'everything' });

    expect(rows().map((r) => [r.tool, r.outcome, r.argsRedacted])).toEqual([
      ['get_truck_status', 'error', '{"truck_id":"T-99"}'],
      [
        'get_truck_status',
        'error',
        '{"truck_id":"T-01\'; DROP TABLE trucks;--","_unexpected_arguments":1}',
      ],
      ['unknown', 'error', '{"_unexpected_arguments":1}'],
    ]);
    // The name of a tool that does not exist is client input: it is not stored.
    expect(JSON.stringify(rows())).not.toContain('launch_missiles');
  });

  it('explains invalid arguments to the client without echoing values', async () => {
    const { fleet } = await connect();
    const outcome = await fleet.call('get_truck_status', { truck_id: 'T-1', color: 'red' });
    const { error } = JSON.parse(outcome.text) as { error: { code: string; message: string } };
    expect(error.code).toBe('invalid_arguments');
    expect(error.message).toContain('truck_id');
    expect(error.message.length).toBeLessThanOrEqual(400);
  });

  it('records a call to a tool the client may not use as denied', async () => {
    const { fleet, rows } = await connectProbe(['fleet:read']);
    await fleet.call('probe_note', { alert_id: 'A-001', note: 'let me in' });

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      actor: 'token:tok_test',
      tool: 'probe_note',
      outcome: 'denied',
      argsRedacted: '{"alert_id":"A-001","note":"[redacted: 9 chars]"}',
    });
  });

  it('records unexpected failures as errors, and tells the operator', async () => {
    const onInternalError = vi.fn();
    const repo = new WorldRepository(world);
    repo.listTrucks = () => {
      throw new Error('SQLITE_CORRUPT');
    };
    const { fleet, rows } = await connect({ repo, onInternalError });
    await fleet.call('list_trucks');
    expect(rows()[0]).toMatchObject({ tool: 'list_trucks', outcome: 'error' });
    expect(onInternalError).toHaveBeenCalledWith('list_trucks', expect.any(Error));
  });
});

describe('audit log: redaction', () => {
  it('never stores free text or secrets, only their length', async () => {
    const { fleet, rows } = await connectProbe(['alerts:ack']);
    const note = 'Spoke with driver Alba Arvelo, phone 555-0100';
    const outcome = await fleet.call('probe_note', {
      alert_id: 'A-001',
      note,
      confirmation_token: 'super-secret-token',
    });
    expect(outcome.isError).toBe(false);

    const row = rows()[0];
    expect(row?.argsRedacted).toBe(
      `{"alert_id":"A-001","note":"[redacted: ${String(note.length)} chars]","confirmation_token":"[redacted: 18 chars]"}`,
    );
    expect(JSON.stringify(row)).not.toMatch(/Alba|555-0100|super-secret-token/);
  });

  it('hashes the arguments without the token, so both steps of a confirmation pair up', async () => {
    const { fleet, rows } = await connectProbe(['alerts:ack']);
    await fleet.call('probe_note', { alert_id: 'A-001', note: 'same note' });
    await fleet.call('probe_note', {
      alert_id: 'A-001',
      note: 'same note',
      confirmation_token: 't',
    });
    await fleet.call('probe_note', { alert_id: 'A-001', note: 'another note' });

    const [first, second, third] = rows().map((r) => r.argsHash);
    expect(first).toBe(second);
    expect(third).not.toBe(first);
    expect(first).toBe(hashArgs({ alert_id: 'A-001', note: 'same note' }));
  });
});

describe('audit log: resources and prompts', () => {
  it('records a resource read like a tool call', async () => {
    const { fleet, rows } = await connect();
    await fleet.client.readResource({ uri: `fleet://trucks/${reefer}` });
    await fleet.client.readResource({ uri: 'fleet://alerts/open' });
    await expect(fleet.client.readResource({ uri: 'fleet://trucks/T-99' })).rejects.toThrow();

    expect(rows().map((r) => [r.tool, r.outcome, r.argsRedacted])).toEqual([
      ['resource:truck', 'ok', `{"uri":"fleet://trucks/${reefer}"}`],
      ['resource:open-alerts', 'ok', '{"uri":"fleet://alerts/open"}'],
      ['resource:truck', 'error', '{"uri":"fleet://trucks/T-99"}'],
    ]);
  });

  it('does not keep an oversized URI', async () => {
    const { fleet, rows } = await connect();
    await expect(
      fleet.client.readResource({ uri: `fleet://trucks/${'A'.repeat(200)}` }),
    ).rejects.toThrow();
    expect(rows()[0]).toMatchObject({ outcome: 'error', argsRedacted: '{"uri":"[redacted]"}' });
  });

  it('records a prompt with its arguments', async () => {
    const { fleet, rows } = await connect();
    await fleet.client.getPrompt({ name: 'daily_fleet_briefing' });
    await fleet.client.getPrompt({
      name: 'investigate_temperature_excursion',
      arguments: { truck_id: reefer },
    });
    expect(rows().map((r) => [r.tool, r.outcome, r.argsRedacted])).toEqual([
      ['prompt:daily_fleet_briefing', 'ok', '{}'],
      ['prompt:investigate_temperature_excursion', 'ok', `{"truck_id":"${reefer}"}`],
    ]);
  });

  it('does not record listings or completions: they return the catalogue, not fleet state', async () => {
    const { fleet, rows } = await connect();
    await fleet.client.listTools();
    await fleet.client.listResources();
    await fleet.client.listResourceTemplates();
    await fleet.client.listPrompts();
    await fleet.client.complete({
      ref: { type: 'ref/resource', uri: 'fleet://trucks/{id}' },
      argument: { name: 'id', value: 'T-0' },
    });
    expect(rows()).toEqual([]);
  });
});

describe('audit log: when it cannot be written', () => {
  const brokenAudit = (context: ToolContext): ToolContext => ({
    ...context,
    audit: {
      record: () => {
        throw new Error('SQLITE_FULL: database or disk is full');
      },
      tail: () => [],
    },
  });

  it('fails the tool call instead of answering unrecorded', async () => {
    const onInternalError = vi.fn();
    const fleet = await connectTestClient(
      brokenAudit(testContext({ world, now: NOW, onInternalError })),
    );
    const outcome = await fleet.call('list_trucks');
    expect(outcome.isError).toBe(true);
    expect(JSON.parse(outcome.text)).toEqual({
      error: { code: 'internal_error', message: 'unexpected error' },
    });
    expect(outcome.text).not.toContain('SQLITE');
    expect(onInternalError).toHaveBeenCalledWith('audit_log', expect.any(Error));
  });

  it('fails resource reads and prompts too', async () => {
    const fleet = await connectTestClient(brokenAudit(testContext({ world, now: NOW })));
    await expect(fleet.client.readResource({ uri: 'fleet://alerts/open' })).rejects.toMatchObject({
      code: -32603,
    });
    await expect(fleet.client.getPrompt({ name: 'daily_fleet_briefing' })).rejects.toMatchObject({
      code: -32603,
    });
  });
});
