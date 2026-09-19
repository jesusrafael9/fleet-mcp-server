import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listTrucks } from '../../domain/queries/trucks.js';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { truckStatus } from '../schemas.js';

const NAME = 'list_trucks';

const input = z.strictObject({
  status: truckStatus.optional().describe('Only trucks in this status'),
  refrigerated: z.boolean().optional().describe('Only refrigerated (true) or dry (false) trucks'),
});

const output = z.object({
  as_of: z.string(),
  count: z.number().int(),
  trucks: z.array(
    z.object({
      id: z.string(),
      plate: z.string(),
      model: z.string(),
      refrigerated: z.boolean(),
      status: truckStatus,
      route_id: z.string().nullable(),
      driver_id: z.string().nullable(),
    }),
  ),
});

export function registerListTrucks(server: McpServer, context: ToolContext): void {
  server.registerTool(
    NAME,
    {
      title: 'List trucks',
      description:
        'Lists the trucks of the fleet with their current status (en_route, idle or maintenance) and today’s route and driver ids. Optional filters: status, refrigerated.',
      inputSchema: input,
      outputSchema: output,
      annotations: READ_ONLY,
    },
    (args) =>
      respond(context, NAME, output, () => {
        const now = context.clock.now();
        const filter = {
          ...(args.status === undefined ? {} : { status: args.status }),
          ...(args.refrigerated === undefined ? {} : { refrigerated: args.refrigerated }),
        };
        const trucks = listTrucks(context.repo, now, filter);
        return {
          as_of: now.toISOString(),
          count: trucks.length,
          trucks: trucks.map((t) => ({
            id: t.id,
            plate: t.plate,
            model: t.model,
            refrigerated: t.refrigerated,
            status: t.status,
            route_id: t.routeId,
            driver_id: t.driverId,
          })),
        };
      }),
  );
}
