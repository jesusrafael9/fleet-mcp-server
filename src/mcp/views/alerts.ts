import { z } from 'zod';
import { type AlertQuery, listTemperatureAlerts } from '../../domain/queries/temperature.js';
import type { ToolContext } from '../context.js';
import { timestampOut } from '../schemas.js';
import {
  MAX_UNTRUSTED_TEXT_LENGTH,
  untrusted,
  UNTRUSTED_TEXT_NOTICE,
  untrustedNotice,
} from '../untrusted.js';

/** Payload shared by the `list_temperature_alerts` tool and the `fleet://alerts/open` resource. */
export const alertsView = z.object({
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

export function buildAlertsView(
  context: ToolContext,
  query: AlertQuery,
): z.input<typeof alertsView> {
  const now = context.clock.now();
  const alerts = listTemperatureAlerts(context.repo, now, query);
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
}
