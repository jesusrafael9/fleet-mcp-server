import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { isoDate } from '../schemas.js';
import { buildRoutesView, routesView } from '../views/routes.js';

const NAME = 'list_routes';

const input = z.strictObject({ date: isoDate });
const output = routesView;

export function registerListRoutes(server: McpServer, context: ToolContext): void {
  server.registerTool(
    NAME,
    {
      title: 'List routes',
      description:
        'Routes planned for one day with their stops, delivery windows, assigned truck and driver, and status (unassigned, planned, in_progress or completed).',
      inputSchema: input,
      outputSchema: output,
      annotations: READ_ONLY,
    },
    (args) => respond(context, NAME, output, () => buildRoutesView(context, args.date)),
  );
}
