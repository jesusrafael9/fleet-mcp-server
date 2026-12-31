/**
 * Scripted MCP client that walks through the scenario of the spec against a
 * running HTTP server: detect an alert, investigate, propose a reassignment,
 * confirm it. It plays the part of an agent, but with no model: every decision
 * below is plain code over what the tools return.
 *
 *   FLEET_MCP_TOKEN=<token> npm run demo
 *
 * Environment:
 *   FLEET_MCP_URL             MCP endpoint (default http://localhost:3400/mcp)
 *   FLEET_MCP_TOKEN           token with fleet:read fleet:write alerts:ack
 *   FLEET_MCP_READONLY_TOKEN  optional token with fleet:read only, to show least privilege
 *
 * The output of this script is what docs/demo.md shows. Tokens are never printed whole.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

const url = process.env.FLEET_MCP_URL ?? 'http://localhost:3400/mcp';
const DAY_MS = 86_400_000;

// What the client reads from each response. Unknown fields are ignored.
const alertList = z.object({
  as_of: z.string(),
  untrusted_text_notice: z.string(),
  alerts: z.array(
    z.object({
      id: z.string(),
      truck_id: z.string(),
      severity: z.string(),
      started_at: z.string(),
      ended_at: z.string().nullable(),
      ongoing: z.boolean(),
      duration_min: z.number(),
      peak_c: z.number(),
      acknowledged: z.boolean(),
      acknowledged_by: z.string().nullable(),
      untrusted_text: z.object({ note: z.string().nullable(), ack_note: z.string().nullable() }),
    }),
  ),
});
const routeList = z.object({
  date: z.string(),
  routes: z.array(
    z.object({
      id: z.string(),
      status: z.string(),
      requires_refrigeration: z.boolean(),
      truck_id: z.string().nullable(),
      driver_id: z.string().nullable(),
    }),
  ),
});
const truckList = z.object({
  trucks: z.array(z.object({ id: z.string(), status: z.string(), refrigerated: z.boolean() })),
});
const truckStatus = z.object({
  as_of: z.string(),
  status: z.string(),
  truck: z.object({ id: z.string(), target_range_c: z.unknown() }),
  last_temperature: z.unknown(),
});
const history = z.object({
  resolution: z.string(),
  bucket_minutes: z.number(),
  point_count: z.number(),
  points: z.array(z.object({ ts: z.string(), min_c: z.number(), max_c: z.number() })),
});
const confirmation = z.looseObject({
  status: z.string(),
  summary: z.string(),
  confirmation_token: z.string().optional(),
});

type Alert = z.infer<typeof alertList>['alerts'][number];
type Route = z.infer<typeof routeList>['routes'][number];

const section = (title: string): void => {
  console.log(`\n## ${title}\n`);
};

/** Secrets are shortened wherever they would be printed. */
const shorten = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_key, v: unknown) =>
      typeof v === 'string' && v.startsWith('cfm_') ? `${v.slice(0, 12)}…` : v,
    ),
  );

const show = (label: string, value: unknown): void => {
  console.log(`${label} ${JSON.stringify(shorten(value))}`);
};

async function connect(token: string, name: string): Promise<Client> {
  const client = new Client({ name, version: '0.1.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

interface Reply {
  ok: boolean;
  data: unknown;
}

/** Calls a tool, prints the call, and returns its structured result or its error. */
async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Reply> {
  show(`→ ${name}`, args);
  const result = await client.callTool({ name, arguments: args });
  if (result.isError === true) {
    const [block] = result.content as { type: string; text?: string }[];
    const data: unknown = JSON.parse(block?.text ?? '{}');
    show('← error', data);
    return { ok: false, data };
  }
  return { ok: true, data: result.structuredContent };
}

const listRoutes = async (client: Client, date: string): Promise<Route[]> =>
  routeList.parse((await call(client, 'list_routes', { date })).data).routes;

async function main(): Promise<void> {
  const token = process.env.FLEET_MCP_TOKEN;
  if (token === undefined || token === '') {
    throw new Error('set FLEET_MCP_TOKEN to an API token of the server (see README)');
  }

  section('Connect');
  const client = await connect(token, 'demo-dispatcher');
  const server = client.getServerVersion();
  console.log(`connected to ${server?.name ?? '?'} ${server?.version ?? '?'} at ${url}`);
  console.log(`server instructions: ${client.getInstructions() ?? ''}`);
  const { tools } = await client.listTools();
  console.log(`tools offered to this token (${String(tools.length)}):`);
  for (const tool of tools) {
    const kind = tool.annotations?.readOnlyHint === true ? 'read ' : 'write';
    console.log(`  ${kind}  ${tool.name}`);
  }

  section('1. Detect: open temperature alerts');
  const open = alertList.parse(
    (await call(client, 'list_temperature_alerts', { open_only: true })).data,
  );
  console.log(`← as_of ${open.as_of} (simulated time), ${String(open.alerts.length)} open alerts`);
  console.log(`← untrusted_text_notice: ${open.untrusted_text_notice}`);
  for (const a of open.alerts) {
    show('  ', {
      id: a.id,
      truck_id: a.truck_id,
      severity: a.severity,
      ongoing: a.ongoing,
      duration_min: a.duration_min,
      peak_c: a.peak_c,
      untrusted_text: a.untrusted_text,
    });
  }

  section('2. Investigate: which critical alert puts a planned route at risk');
  const today = open.as_of.slice(0, 10);
  const nextDays = [1, 2, 3, 4].map((n) =>
    new Date(Date.parse(today) + n * DAY_MS).toISOString().slice(0, 10),
  );
  const reefers = truckList.parse(
    (await call(client, 'list_trucks', { refrigerated: true })).data,
  ).trucks;
  show('← refrigerated trucks', reefers);

  const criticalAlerts = open.alerts.filter((a) => a.severity === 'critical');
  const troubled = new Set(criticalAlerts.map((a) => a.truck_id));
  let plan: { alert: Alert; route: Route; date: string; replacement: string } | undefined;
  for (const date of nextDays) {
    const routes = await listRoutes(client, date);
    const busy = new Set(routes.map((r) => r.truck_id));
    // A replacement must be out of the workshop, free that day and without a critical alert of its own.
    const free = reefers.filter(
      (t) => t.status !== 'maintenance' && !busy.has(t.id) && !troubled.has(t.id),
    );
    show(
      `← ${date}: refrigerated trucks that are free and have no open critical alert`,
      free.map((t) => t.id),
    );
    for (const alert of criticalAlerts) {
      const route = routes.find(
        (r) => r.truck_id === alert.truck_id && r.status === 'planned' && r.driver_id !== null,
      );
      const replacement = free[0]?.id;
      if (route && replacement !== undefined) plan ??= { alert, route, date, replacement };
    }
    if (plan) break;
  }
  if (!plan) throw new Error('no critical alert with a planned route and a free truck was found');
  const { alert, route, date, replacement } = plan;
  show('chosen alert', { id: alert.id, truck_id: alert.truck_id, severity: alert.severity });
  show('route at risk', route);

  const status = truckStatus.parse(
    (await call(client, 'get_truck_status', { truck_id: alert.truck_id })).data,
  );
  show('←', status);
  const from = new Date(Date.parse(alert.started_at) - 30 * 60_000).toISOString();
  const to = new Date(Date.parse(alert.ended_at ?? alert.started_at) + 30 * 60_000).toISOString();
  const series = history.parse(
    (await call(client, 'get_temperature_history', { truck_id: alert.truck_id, from, to })).data,
  );
  show('←', {
    resolution: series.resolution,
    point_count: series.point_count,
    lowest_c: Math.min(...series.points.map((p) => p.min_c)),
    highest_c: Math.max(...series.points.map((p) => p.max_c)),
    first: series.points[0]?.ts,
    last: series.points.at(-1)?.ts,
  });

  section('3. Propose: the first call changes nothing');
  const args = { route_id: route.id, truck_id: replacement, driver_id: route.driver_id };
  const proposal = confirmation.parse((await call(client, 'assign_route', args)).data);
  show('←', proposal);
  const stillPlanned = (await listRoutes(client, date)).find((r) => r.id === route.id);
  show('← the route is unchanged', stillPlanned);

  section('4. A token only works for the arguments it was issued for');
  await call(client, 'assign_route', {
    ...args,
    truck_id: alert.truck_id,
    confirmation_token: proposal.confirmation_token,
  });

  section('5. Confirm: same arguments plus the token');
  const confirmed = { ...args, confirmation_token: proposal.confirmation_token };
  const executed = await call(client, 'assign_route', confirmed);
  show('←', executed.data);

  section('6. Retry the confirmation: same result, no second effect');
  const retried = await call(client, 'assign_route', confirmed);
  show('←', retried.data);
  console.log(
    `identical to the first result: ${String(JSON.stringify(retried.data) === JSON.stringify(executed.data))}`,
  );
  show(
    '← the route now',
    (await listRoutes(client, date)).find((r) => r.id === route.id),
  );

  section('7. Acknowledge the alert, also in two steps');
  const ackArgs = {
    alert_id: alert.id,
    note: `Route ${route.id} moved to ${replacement}; ${alert.truck_id} goes to the workshop.`,
  };
  const ackProposal = confirmation.parse((await call(client, 'acknowledge_alert', ackArgs)).data);
  show('←', ackProposal);
  const acknowledged = await call(client, 'acknowledge_alert', {
    ...ackArgs,
    confirmation_token: ackProposal.confirmation_token,
  });
  show('←', acknowledged.data);
  const after = alertList.parse((await call(client, 'list_temperature_alerts', {})).data);
  show(
    '← the alert as any reader sees it now',
    after.alerts.find((a) => a.id === alert.id),
  );
  await client.close();

  const readOnlyToken = process.env.FLEET_MCP_READONLY_TOKEN;
  if (readOnlyToken !== undefined && readOnlyToken !== '') {
    section('8. Least privilege: a token with fleet:read only');
    const reader = await connect(readOnlyToken, 'demo-reader');
    const offered = (await reader.listTools()).tools.map((t) => t.name);
    console.log(`tools offered to this token (${String(offered.length)}): ${offered.join(', ')}`);
    await call(reader, 'assign_route', args);
    await reader.close();
  }

  section('9. No token, no service');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  console.log(`POST ${url} without Authorization → HTTP ${String(response.status)}`);
  console.log(await response.text());
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
