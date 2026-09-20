import { z } from 'zod';
import { listRoutes } from '../../domain/queries/routes.js';
import type { ToolContext } from '../context.js';
import { idOut } from '../schemas.js';
import { untrusted, UNTRUSTED_TEXT_NOTICE, untrustedNotice } from '../untrusted.js';

/** Payload shared by the `list_routes` tool and the `fleet://routes/{date}` resource. */
export const routesView = z.object({
  as_of: z.string(),
  untrusted_text_notice: untrustedNotice,
  date: z.string(),
  count: z.number().int(),
  routes: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['unassigned', 'planned', 'in_progress', 'completed']),
      requires_refrigeration: z.boolean(),
      truck_id: idOut.nullable(),
      driver_id: idOut.nullable(),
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

export function buildRoutesView(context: ToolContext, date: string): z.input<typeof routesView> {
  const now = context.clock.now();
  const routes = listRoutes(context.repo, now, date);
  return {
    as_of: now.toISOString(),
    untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
    date,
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
}
