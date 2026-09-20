import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { truckId } from '../schemas.js';
import { buildTruckStatusView, truckStatusView } from '../views/truck-status.js';

const NAME = 'get_truck_status';

const input = z.strictObject({ truck_id: truckId });
const output = truckStatusView;

export function registerGetTruckStatus(server: McpServer, context: ToolContext): void {
  server.registerTool(
    NAME,
    {
      title: 'Get truck status',
      description:
        'Current state of one truck: position, speed, driver, progress on today’s route and, for refrigerated trucks, the latest temperature reading.',
      inputSchema: input,
      outputSchema: output,
      annotations: READ_ONLY,
    },
    (args) => respond(context, NAME, output, () => buildTruckStatusView(context, args.truck_id)),
  );
}
