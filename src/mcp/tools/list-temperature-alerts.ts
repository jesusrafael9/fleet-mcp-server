import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { timestamp } from '../schemas.js';
import { alertsView, buildAlertsView } from '../views/alerts.js';

const NAME = 'list_temperature_alerts';

const input = z.strictObject({
  since: timestamp.optional().describe('Only alerts that started at or after this instant'),
  open_only: z.boolean().optional().describe('Only alerts that have not been acknowledged'),
});
const output = alertsView;

export function registerListTemperatureAlerts(server: McpServer, context: ToolContext): void {
  server.registerTool(
    NAME,
    {
      title: 'List temperature alerts',
      description:
        'Temperature excursions of refrigerated trucks, newest first, with severity, duration and peak. An ongoing excursion reports what has been observed so far. Optional filters: since, open_only.',
      inputSchema: input,
      outputSchema: output,
      annotations: READ_ONLY,
    },
    (args) =>
      respond(context, NAME, output, () =>
        buildAlertsView(context, {
          ...(args.since === undefined ? {} : { since: new Date(args.since) }),
          ...(args.open_only === undefined ? {} : { openOnly: args.open_only }),
        }),
      ),
  );
}
