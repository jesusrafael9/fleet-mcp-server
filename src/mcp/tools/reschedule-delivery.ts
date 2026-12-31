import { z } from 'zod';
import {
  type DeliveryReschedule,
  MAX_WINDOW_HOURS,
  MIN_WINDOW_MINUTES,
  planDeliveryReschedule,
  rescheduleDelivery,
} from '../../domain/commands/reschedule-delivery.js';
import { confirmationFields, twoStep, WRITES } from '../confirm.js';
import { confirmationToken, deliveryId, timestamp } from '../schemas.js';
import { defineTool } from '../tool.js';

const NAME = 'reschedule_delivery';

const input = z.strictObject({
  delivery_id: deliveryId,
  window_start: timestamp,
  window_end: timestamp,
  confirmation_token: confirmationToken.optional(),
});

const output = z.object({
  ...confirmationFields,
  delivery_id: z.string(),
  route_id: z.string(),
  stop_seq: z.number().int(),
  planned_arrival: z.string(),
  window_start: z.object({ from: z.string(), to: z.string() }),
  window_end: z.object({ from: z.string(), to: z.string() }),
  arrival_within_new_window: z.boolean(),
});

const details = (r: DeliveryReschedule) => ({
  delivery_id: r.deliveryId,
  route_id: r.routeId,
  stop_seq: r.stopSeq,
  planned_arrival: r.plannedArrival,
  window_start: { from: r.previousWindowStart, to: r.windowStart },
  window_end: { from: r.previousWindowEnd, to: r.windowEnd },
  arrival_within_new_window: r.arrivalWithinWindow,
});

// Summaries are built from ids and dates only, never from free text in the data.
const describe = (r: DeliveryReschedule): string =>
  `the window of delivery ${r.deliveryId} (route ${r.routeId}, stop ${String(r.stopSeq)}) ` +
  `from ${r.previousWindowStart} – ${r.previousWindowEnd} to ${r.windowStart} – ${r.windowEnd}`;

const fit = (r: DeliveryReschedule): string =>
  r.arrivalWithinWindow
    ? `The planned arrival (${r.plannedArrival}) is inside the new window.`
    : `The planned arrival (${r.plannedArrival}) is outside the new window: the route needs replanning.`;

export const rescheduleDeliveryTool = defineTool({
  name: NAME,
  scope: 'fleet:write',
  title: 'Reschedule delivery',
  description: `Changes the time window of a delivery whose planned arrival has not passed (${String(MIN_WINDOW_MINUTES)} minutes to ${String(MAX_WINDOW_HOURS)} hours, same day). The first call changes nothing: it returns a summary and a confirmation_token. Call again with the same arguments plus the token to execute, after the user approves.`,
  input,
  output,
  annotations: { ...WRITES, destructiveHint: true },
  sensitiveArgs: ['confirmation_token'],
  run: (context, args) => {
    const request = {
      deliveryId: args.delivery_id,
      windowStart: new Date(args.window_start),
      windowEnd: new Date(args.window_end),
    };
    return twoStep({
      context,
      tool: NAME,
      args,
      stored: output,
      propose: () => {
        const planned = planDeliveryReschedule(context.repo, context.clock.now(), request);
        return {
          summary: `Will change ${describe(planned)}. ${fit(planned)}`,
          details: details(planned),
        };
      },
      execute: () => {
        const done = rescheduleDelivery(context.repo, context.clock.now(), request);
        return { summary: `Changed ${describe(done)}. ${fit(done)}`, details: details(done) };
      },
    });
  },
});
