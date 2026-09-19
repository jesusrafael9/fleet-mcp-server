import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listTemperatureAlerts } from '../../domain/queries/temperature.js';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { timestamp, timestampOut } from '../schemas.js';
import {
  MAX_UNTRUSTED_TEXT_LENGTH,
  untrusted,
  UNTRUSTED_TEXT_NOTICE,
  untrustedNotice,
} from '../untrusted.js';

const NAME = 'list_temperature_alerts';

const input = z.strictObject({
  since: timestamp.optional().describe('Only alerts that started at or after this instant'),
  open_only: z.boolean().optional().describe('Only alerts that have not been acknowledged'),
});

const output = z.object({
  as_of: z.string(),
  untrusted_text_notice: untrustedNotice,
  count: z.number().int(),
  alerts: z.array(
    z.object({
      id: z.string(),
      truck_id: z.string(),
      severity: z.enum(['warning', 'critical']),
      started_at: z.string(),
      ended_at: timestampOut.nullable(),
      ongoing: z.boolean(),
      duration_min: z.number().int(),
      peak_c: z.number(),
      max_deviation_c: z.number(),
      acknowledged: z.boolean(),
      untrusted_text: z.object({ note: z.string().max(MAX_UNTRUSTED_TEXT_LENGTH).nullable() }),
    }),
  ),
});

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
      respond(context, NAME, output, () => {
        const now = context.clock.now();
        const alerts = listTemperatureAlerts(context.repo, now, {
          ...(args.since === undefined ? {} : { since: new Date(args.since) }),
          ...(args.open_only === undefined ? {} : { openOnly: args.open_only }),
        });
        return {
          as_of: now.toISOString(),
          untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
          count: alerts.length,
          alerts: alerts.map((a) => ({
            id: a.id,
            truck_id: a.truckId,
            severity: a.severity,
            started_at: a.startedAt,
            ended_at: a.endedAt,
            ongoing: a.ongoing,
            duration_min: a.durationMin,
            peak_c: a.peakC,
            max_deviation_c: a.maxDeviationC,
            acknowledged: a.acknowledged,
            untrusted_text: { note: untrusted(a.note) },
          })),
        };
      }),
  );
}
