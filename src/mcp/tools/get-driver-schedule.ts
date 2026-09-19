import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getDriverSchedule } from '../../domain/queries/drivers.js';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { driverId, idOut, isoWeek } from '../schemas.js';
import { untrusted, UNTRUSTED_TEXT_NOTICE, untrustedNotice } from '../untrusted.js';

const NAME = 'get_driver_schedule';

const input = z.strictObject({ driver_id: driverId, week: isoWeek });

const output = z.object({
  untrusted_text_notice: untrustedNotice,
  driver: z.object({
    id: z.string(),
    license_class: z.string(),
    untrusted_text: z.object({ name: z.string() }),
  }),
  week: z.string(),
  from: z.string(),
  to: z.string(),
  days: z
    .array(
      z.object({
        date: z.string(),
        shift: z.object({ start_at: z.string(), end_at: z.string() }).nullable(),
        routes: z.array(
          z.object({
            id: z.string(),
            truck_id: idOut.nullable(),
            depart_at: z.string(),
            end_at: z.string(),
            delivery_stops: z.number().int(),
          }),
        ),
      }),
    )
    .length(7),
});

export function registerGetDriverSchedule(server: McpServer, context: ToolContext): void {
  server.registerTool(
    NAME,
    {
      title: 'Get driver schedule',
      description:
        'Shifts and assigned routes of one driver for an ISO week, day by day from Monday to Sunday. Days off have no shift.',
      inputSchema: input,
      outputSchema: output,
      annotations: READ_ONLY,
    },
    (args) =>
      respond(context, NAME, output, () => {
        const schedule = getDriverSchedule(context.repo, {
          driverId: args.driver_id,
          week: args.week,
        });
        return {
          untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
          driver: {
            id: schedule.driver.id,
            license_class: schedule.driver.licenseClass,
            untrusted_text: { name: untrusted(schedule.driver.name) },
          },
          week: schedule.week,
          from: schedule.from,
          to: schedule.to,
          days: schedule.days.map((day) => ({
            date: day.date,
            shift: day.shift ? { start_at: day.shift.startAt, end_at: day.shift.endAt } : null,
            routes: day.routes.map((r) => ({
              id: r.id,
              truck_id: r.truckId,
              depart_at: r.departAt,
              end_at: r.endAt,
              delivery_stops: r.deliveryStops,
            })),
          })),
        };
      }),
  );
}
