import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from '../context.js';
import { alertsView, buildAlertsView } from '../views/alerts.js';
import { JSON_MIME_TYPE, readJson } from './read.js';

const NAME = 'open-alerts';
const URI = 'fleet://alerts/open';

export function registerOpenAlertsResource(server: McpServer, context: ToolContext): void {
  server.registerResource(
    NAME,
    URI,
    {
      title: 'Open temperature alerts',
      description:
        'Temperature alerts that have not been acknowledged, newest first. Same content as the list_temperature_alerts tool with open_only.',
      mimeType: JSON_MIME_TYPE,
    },
    (uri) =>
      readJson(context, NAME, uri, alertsView, () => buildAlertsView(context, { openOnly: true })),
  );
}
