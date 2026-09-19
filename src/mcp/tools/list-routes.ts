import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listRoutes } from '../../domain/queries/routes.js';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { isoDate } from '../schemas.js';
import { untrusted, UNTRUSTED_TEXT_NOTICE, untrustedNotice } from '../untrusted.js';

const NAME = 'list_routes';

const input = z.strictObject({ date: isoDate });

const output = z.object({
  as_of: z.string(),
  untrusted_text_notice: untrustedNotice,
  date: z.string(),
  count: z.number().int(),
  routes: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['unassigned', 'planned', 'in_progress', 'completed']),
      requires_refrigeration: z.boolean(),
      truck_id: z.string().nullable(),
      driver_id: z.string().nullable(),
      stops: z.array(
        z.object({
          seq: z.number().int(),
          lat: z.number(),
          lon: z.number(),
          arrive_at: z.string(),
          depart_at: z.string(),
          untrusted_text: z.object({ name: z.string() }),
        }),
      ),
      deliveries: z.array(
        z.object({
          id: z.string(),
          stop_seq: z.number().int(),
          window_start: z.string(),
          window_end: z.string(),
          untrusted_text: z.object({ customer: z.string() }),
        }),
      ),
    }),
  ),
});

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
    (args) =>
      respond(context, NAME, output, () => {
        const now = context.clock.now();
        const routes = listRoutes(context.repo, now, args.date);
        return {
          as_of: now.toISOString(),
          untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
          date: args.date,
          count: routes.length,
          routes: routes.map((r) => ({
            id: r.id,
            status: r.status,
            requires_refrigeration: r.requiresRefrigeration,
            truck_id: r.truckId,
            driver_id: r.driverId,
            stops: r.stops.map((s) => ({
              seq: s.seq,
              lat: s.lat,
              lon: s.lon,
              arrive_at: s.arriveAt,
              depart_at: s.departAt,
              untrusted_text: { name: untrusted(s.name) },
            })),
            deliveries: r.deliveries.map((d) => ({
              id: d.id,
              stop_seq: d.stopSeq,
              window_start: d.windowStart,
              window_end: d.windowEnd,
              untrusted_text: { customer: untrusted(d.customer) },
            })),
          })),
        };
      }),
  );
}
