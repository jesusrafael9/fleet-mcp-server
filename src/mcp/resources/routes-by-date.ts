import { type McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { eachDate } from '../../domain/dates.js';
import { suggest } from '../completions.js';
import type { ToolContext } from '../context.js';
import { isoDate } from '../schemas.js';
import { buildRoutesView, routesView } from '../views/routes.js';
import { guardResource, JSON_MIME_TYPE, parseVariable, readJson } from './read.js';

const NAME = 'routes-by-date';
const URI_TEMPLATE = 'fleet://routes/{date}';

export function registerRoutesResource(server: McpServer, context: ToolContext): void {
  const template = new ResourceTemplate(URI_TEMPLATE, {
    list: () =>
      guardResource(context, URI_TEMPLATE, () => ({
        resources: eachDate(context.window.firstDate, context.window.lastDate).map((date) => ({
          uri: `fleet://routes/${date}`,
          name: `Routes on ${date}`,
          mimeType: JSON_MIME_TYPE,
        })),
      })),
    complete: {
      date: (value) =>
        suggest(context, value, () => eachDate(context.window.firstDate, context.window.lastDate)),
    },
  });

  server.registerResource(
    NAME,
    template,
    {
      title: 'Routes of a day',
      description:
        'Routes planned for one day (YYYY-MM-DD) with stops, delivery windows, assignments and status. Same content as the list_routes tool.',
      mimeType: JSON_MIME_TYPE,
    },
    (uri, variables) =>
      readJson(context, NAME, uri, routesView, () =>
        buildRoutesView(context, parseVariable(isoDate, variables.date, 'date')),
      ),
  );
}
