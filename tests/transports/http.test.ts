import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiToken } from '../../src/security/api-tokens.js';
import { RateLimiter } from '../../src/security/rate-limit.js';
import type { Scope } from '../../src/security/scopes.js';
import { generateFleet } from '../../src/simulator/generate.js';
import { createHttpListener, MAX_BODY_BYTES } from '../../src/transports/http-server.js';
import { seededApp, type SeededApp } from '../helpers/app.js';
import { must } from '../helpers/finders.js';

const EPOCH = new Date('2026-01-05T00:00:00.000Z');
const NOW = new Date('2026-01-07T10:00:00.000Z');
const world = generateFleet({ seed: 42, epoch: EPOCH });

interface Running {
  seeded: SeededApp;
  url: string;
  /** Creates an API token and returns it with its id. */
  issue(scopes: readonly Scope[], name?: string): { token: string; id: string };
  logs: string[];
}

const servers: Server[] = [];
const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        }),
    ),
  );
});

/** The real HTTP listener on a free loopback port, over the production wiring in memory. */
async function serve(
  options: { limit?: number; allowedOrigins?: string[] } = {},
): Promise<Running> {
  const seeded = seededApp(world, NOW);
  const logs: string[] = [];
  const limiter = new RateLimiter({
    limit: options.limit ?? 1000,
    windowMs: 60_000,
    clock: seeded.systemClock,
  });
  const server = createServer(
    createHttpListener(seeded.app, {
      limiter,
      allowedOrigins: options.allowedOrigins ?? [],
      log: (message) => logs.push(message),
    }),
  );
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    seeded,
    logs,
    url: `http://127.0.0.1:${String(port)}`,
    issue: (scopes, name = 'test-client') => {
      const { token, record } = createApiToken(
        seeded.app.tokens,
        seeded.systemClock.now(),
        name,
        scopes,
      );
      return { token, id: record.id };
    },
  };
}

/** A real MCP client over Streamable HTTP, as `bounded-agent` or Claude Code would connect. */
async function connect(running: Running, token: string): Promise<Client> {
  const client = new Client({ name: 'http-test', version: '0.0.0' });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${running.url}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'raw', version: '0.0.0' },
  },
};

const LIST_TOOLS = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };

function post(
  running: Running,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${running.url}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

describe('HTTP transport: an MCP client with a valid token', () => {
  it('completes the handshake and uses tools, resources and prompts', async () => {
    const running = await serve();
    const client = await connect(running, running.issue(['fleet:read']).token);

    expect(client.getServerVersion()?.name).toBe('fleet-mcp-server');
    expect(client.getInstructions()).toContain('untrusted_text');
    expect((await client.listTools()).tools).toHaveLength(6);

    const trucks = await client.callTool({ name: 'list_trucks', arguments: {} });
    expect(trucks.structuredContent).toMatchObject({ count: 12, as_of: NOW.toISOString() });

    const { contents } = await client.readResource({ uri: 'fleet://alerts/open' });
    expect(contents[0]).toMatchObject({ mimeType: 'application/json' });
    expect((await client.listPrompts()).prompts).toHaveLength(2);
  });

  it('sees only the tools its token allows', async () => {
    const running = await serve();
    const names = async (scopes: readonly Scope[]): Promise<string[]> => {
      const client = await connect(running, running.issue(scopes).token);
      return (await client.listTools()).tools.map((t) => t.name).sort();
    };
    expect(await names(['alerts:ack'])).toEqual(['acknowledge_alert']);
    expect(await names(['fleet:write'])).toEqual(['assign_route', 'reschedule_delivery']);
    expect(await names(['fleet:read', 'fleet:write', 'alerts:ack'])).toHaveLength(9);
  });

  it('cannot call a tool outside its scopes, and the attempt is recorded under its token id', async () => {
    const running = await serve();
    const { token, id } = running.issue(['fleet:read']);
    const client = await connect(running, token);

    const result = await client.callTool({
      name: 'assign_route',
      arguments: { route_id: 'R-20260108-3', truck_id: 'T-03', driver_id: 'D-08' },
    });
    expect(result.isError).toBe(true);
    expect(running.seeded.contextFor().audit.tail(1)[0]).toMatchObject({
      actor: `token:${id}`,
      tool: 'assign_route',
      outcome: 'denied',
    });
  });

  it('proposes and confirms a change across separate requests', async () => {
    const running = await serve();
    const { token, id } = running.issue(['fleet:read', 'alerts:ack']);
    const client = await connect(running, token);

    const alerts = await client.callTool({
      name: 'list_temperature_alerts',
      arguments: { open_only: true },
    });
    const alert = must(
      (alerts.structuredContent as { alerts: { id: string }[] }).alerts[0],
      'an open alert',
    );
    const args = { alert_id: alert.id, note: 'Checked over HTTP.' };

    const proposal = await client.callTool({ name: 'acknowledge_alert', arguments: args });
    const proposed = proposal.structuredContent as { status: string; confirmation_token: string };
    expect(proposed.status).toBe('confirmation_required');

    // Each request builds its own server: the pending confirmation lives in the database.
    const confirmed = { ...args, confirmation_token: proposed.confirmation_token };
    const executed = await client.callTool({ name: 'acknowledge_alert', arguments: confirmed });
    expect(executed.structuredContent).toMatchObject({
      status: 'executed',
      acknowledged_by: `token:${id}`,
    });
    const again = await client.callTool({ name: 'acknowledge_alert', arguments: confirmed });
    expect(again.structuredContent).toEqual(executed.structuredContent);

    // Another token, even with the same scopes, cannot reuse that confirmation.
    const other = await connect(running, running.issue(['fleet:read', 'alerts:ack']).token);
    const stolen = await other.callTool({ name: 'acknowledge_alert', arguments: confirmed });
    expect(stolen.isError).toBe(true);
    expect(JSON.stringify(stolen.content)).toContain('invalid_confirmation_token');
  });
});

describe('HTTP transport: without a valid token', () => {
  it('lists nothing and executes nothing', async () => {
    const running = await serve();
    const { token, id } = running.issue(['fleet:read']);
    running.seeded.app.tokens.revoke(id);

    const attempts: Record<string, string>[] = [
      {},
      { authorization: 'Bearer nope' },
      { authorization: `Basic ${token}` },
      bearer(`${token.slice(0, -1)}_`),
      bearer(token),
    ];
    for (const headers of attempts) {
      for (const body of [INITIALIZE, LIST_TOOLS]) {
        const response = await post(running, body, headers);
        expect(response.status).toBe(401);
        expect(response.headers.get('www-authenticate')).toBe('Bearer realm="fleet-mcp-server"');
        const text = await response.text();
        expect(JSON.parse(text)).toEqual({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'a valid bearer token is required' },
          id: null,
        });
        expect(text).not.toMatch(/list_trucks|tools|T-0/);
      }
    }
    expect(running.seeded.contextFor().audit.tail(10)).toEqual([]);
  });

  it('makes the SDK client fail to connect', async () => {
    const running = await serve();
    const client = new Client({ name: 'http-test', version: '0.0.0' });
    await expect(
      client.connect(new StreamableHTTPClientTransport(new URL(`${running.url}/mcp`))),
    ).rejects.toThrow();
  });

  it('answers 401 before anything else, whatever the method', async () => {
    const running = await serve();
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const response = await fetch(`${running.url}/mcp`, { method });
      expect(response.status, method).toBe(401);
    }
  });

  it('stops serving a token on the request after it is revoked', async () => {
    const running = await serve();
    const { token, id } = running.issue(['fleet:read']);
    const client = await connect(running, token);
    expect((await client.listTools()).tools).toHaveLength(6);

    running.seeded.app.tokens.revoke(id);
    await expect(client.listTools()).rejects.toThrow();
    expect((await post(running, LIST_TOOLS, bearer(token))).status).toBe(401);
  });
});

describe('HTTP transport: rate limit per token', () => {
  it('answers 429 with Retry-After once a token exceeds its limit, without affecting other tokens', async () => {
    const running = await serve({ limit: 3 });
    const busy = running.issue(['fleet:read'], 'busy').token;
    const quiet = running.issue(['fleet:read'], 'quiet').token;

    const statuses: number[] = [];
    for (let i = 0; i < 5; i++)
      statuses.push((await post(running, LIST_TOOLS, bearer(busy))).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);

    const limited = await post(running, LIST_TOOLS, bearer(busy));
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(await limited.json()).toMatchObject({
      error: { message: 'rate limit exceeded, retry later' },
    });
    expect(running.logs.some((line) => line.startsWith('rate limit reached for token:tok_'))).toBe(
      true,
    );

    expect((await post(running, LIST_TOOLS, bearer(quiet))).status).toBe(200);

    // A minute later the busy token works again.
    running.seeded.systemClock.advanceMinutes(1);
    expect((await post(running, LIST_TOOLS, bearer(busy))).status).toBe(200);
  });

  it('does not let requests without a valid token use up anyone’s quota', async () => {
    const running = await serve({ limit: 2 });
    const { token } = running.issue(['fleet:read']);
    for (let i = 0; i < 10; i++) await post(running, LIST_TOOLS, bearer(`${token.slice(0, -1)}_`));
    expect((await post(running, LIST_TOOLS, bearer(token))).status).toBe(200);
  });
});

describe('HTTP transport: the endpoint itself', () => {
  it('answers tools/list as plain JSON', async () => {
    const running = await serve();
    const response = await post(running, LIST_TOOLS, bearer(running.issue(['alerts:ack']).token));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('mcp-session-id')).toBeNull();
    const body = (await response.json()) as { id: number; result: { tools: { name: string }[] } };
    expect(body.id).toBe(2);
    expect(body.result.tools.map((t) => t.name)).toEqual(['acknowledge_alert']);
  });

  it('only accepts POST on /mcp: there is no stream to open and no session to delete', async () => {
    const running = await serve();
    const headers = bearer(running.issue(['fleet:read']).token);
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const response = await fetch(`${running.url}/mcp`, { method, headers });
      expect(response.status, method).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    }
  });

  it('has a health check that needs no token and reveals nothing', async () => {
    const running = await serve();
    const response = await fetch(`${running.url}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"status":"ok"}');
  });

  it('answers 404 for any other path, with or without a token', async () => {
    const running = await serve();
    const headers = bearer(running.issue(['fleet:read']).token);
    for (const path of ['/', '/mcp/', '/mcp/admin', '/audit', '/healthz/x', '/../etc/passwd']) {
      expect((await fetch(`${running.url}${path}`, { headers })).status, path).toBe(404);
    }
    expect((await fetch(`${running.url}/healthz`, { method: 'POST' })).status).toBe(404);
  });

  it('rejects bodies that are too large or not JSON', async () => {
    const running = await serve();
    const headers = bearer(running.issue(['fleet:read']).token);

    const huge = await post(
      running,
      JSON.stringify({ padding: 'x'.repeat(MAX_BODY_BYTES) }),
      headers,
    );
    expect(huge.status).toBe(413);

    const broken = await post(running, '{"jsonrpc": "2.0", ', headers);
    expect(broken.status).toBe(400);
    expect(await broken.json()).toMatchObject({
      error: { message: 'request body is not valid JSON' },
    });
  });

  it('enforces the size limit on a body sent in chunks, without a declared length', async () => {
    const running = await serve();
    const { token } = running.issue(['fleet:read']);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        `${running.url}/mcp`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      // The server may answer and stop reading before the upload ends.
      req.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE' && error.code !== 'ECONNRESET') reject(error);
      });
      const chunk = 'x'.repeat(64 * 1024);
      req.write('{"padding":"');
      for (let sent = 0; sent <= MAX_BODY_BYTES; sent += chunk.length) req.write(chunk);
      req.end('"}');
    });
    expect(status).toBe(413);
  });

  it('refuses browser origins unless they are explicitly allowed', async () => {
    const running = await serve({ allowedOrigins: ['https://console.example.test'] });
    const headers = bearer(running.issue(['fleet:read']).token);

    const evil = await post(running, LIST_TOOLS, {
      ...headers,
      origin: 'https://evil.example.test',
    });
    expect(evil.status).toBe(403);
    // Even with a valid token: a page on another site must not drive the server.
    expect(await evil.json()).toMatchObject({ error: { message: 'origin not allowed' } });

    const allowed = await post(running, LIST_TOOLS, {
      ...headers,
      origin: 'https://console.example.test',
    });
    expect(allowed.status).toBe(200);
  });

  it('never leaks internals in an error response', async () => {
    const running = await serve();
    const headers = bearer(running.issue(['fleet:read']).token);
    const responses = await Promise.all([
      post(running, 'null', headers),
      post(running, [], headers),
      post(running, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} }, headers),
      post(running, { hello: 'world' }, headers),
    ]);
    for (const response of responses) {
      expect(response.status).toBeGreaterThanOrEqual(200);
      expect(response.status).toBeLessThan(500);
      expect(await response.text()).not.toMatch(/\bat \S+ \(|node_modules|\.ts:\d+|SQLITE/);
    }
  });
});
