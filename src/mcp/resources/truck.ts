import { type McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { suggest } from '../completions.js';
import type { ToolContext } from '../context.js';
import { truckId } from '../schemas.js';
import { buildTruckStatusView, truckStatusView } from '../views/truck-status.js';
import { guardResource, JSON_MIME_TYPE, parseVariable, readJson } from './read.js';

const NAME = 'truck';
const URI_TEMPLATE = 'fleet://trucks/{id}';

export function registerTruckResource(server: McpServer, context: ToolContext): void {
  const template = new ResourceTemplate(URI_TEMPLATE, {
    list: () =>
      guardResource(context, URI_TEMPLATE, () => ({
        resources: context.repo.listTrucks().map((truck) => ({
          uri: `fleet://trucks/${truck.id}`,
          name: `Truck ${truck.id}`,
          mimeType: JSON_MIME_TYPE,
        })),
      })),
    complete: {
      id: (value) => suggest(context, value, () => context.repo.listTrucks().map((t) => t.id)),
    },
  });

  server.registerResource(
    NAME,
    template,
    {
      title: 'Truck status',
      description:
        'Current state of one truck: position, speed, driver, route progress and latest temperature. Same content as the get_truck_status tool.',
      mimeType: JSON_MIME_TYPE,
    },
    (uri, variables) =>
      readJson(context, NAME, uri, truckStatusView, () =>
        buildTruckStatusView(context, parseVariable(truckId, variables.id, 'truck id')),
      ),
  );
}
