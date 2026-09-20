import { z } from 'zod';
import { getTruckStatus } from '../../domain/queries/trucks.js';
import type { ToolContext } from '../context.js';
import { temperatureRange, truckStatus } from '../schemas.js';
import { untrusted, UNTRUSTED_TEXT_NOTICE, untrustedNotice } from '../untrusted.js';

/** Payload shared by the `get_truck_status` tool and the `fleet://trucks/{id}` resource. */
export const truckStatusView = z.object({
  as_of: z.string(),
  untrusted_text_notice: untrustedNotice,
  truck: z.object({
    id: z.string(),
    plate: z.string(),
    model: z.string(),
    refrigerated: z.boolean(),
    target_range_c: temperatureRange.nullable(),
  }),
  status: truckStatus,
  position: z.object({ lat: z.number(), lon: z.number() }),
  speed_kmh: z.number(),
  driver: z.object({ id: z.string(), untrusted_text: z.object({ name: z.string() }) }).nullable(),
  route: z
    .object({
      id: z.string(),
      state: z.enum(['not_started', 'moving', 'at_stop', 'completed']),
      progress: z.number().min(0).max(1),
      next_stop_seq: z.number().int().nullable(),
    })
    .nullable(),
  last_temperature: z
    .object({ ts: z.string(), celsius: z.number(), in_range: z.boolean() })
    .nullable(),
});

export function buildTruckStatusView(
  context: ToolContext,
  truckId: string,
): z.input<typeof truckStatusView> {
  const now = context.clock.now();
  const report = getTruckStatus(context.repo, now, truckId);
  const range = report.truck.targetRange;
  return {
    as_of: now.toISOString(),
    untrusted_text_notice: UNTRUSTED_TEXT_NOTICE,
    truck: {
      id: report.truck.id,
      plate: report.truck.plate,
      model: report.truck.model,
      refrigerated: report.truck.refrigerated,
      target_range_c: range ? { min: range.minC, max: range.maxC } : null,
    },
    status: report.status,
    position: report.position,
    speed_kmh: report.speedKmh,
    driver: report.driver
      ? { id: report.driver.id, untrusted_text: { name: untrusted(report.driver.name) } }
      : null,
    route: report.route
      ? {
          id: report.route.id,
          state: report.route.state,
          progress: report.route.progress,
          next_stop_seq: report.route.nextStopSeq,
        }
      : null,
    last_temperature: report.lastTemperature
      ? {
          ts: report.lastTemperature.ts,
          celsius: report.lastTemperature.celsius,
          in_range: report.lastTemperature.inRange,
        }
      : null,
  };
}
