import { z } from 'zod';
import {
  assignRoute,
  planRouteAssignment,
  type RouteAssignment,
} from '../../domain/commands/assign-route.js';
import { confirmationFields, twoStep, WRITES } from '../confirm.js';
import { confirmationToken, driverId, idOut, routeId, truckId } from '../schemas.js';
import { defineTool } from '../tool.js';

const NAME = 'assign_route';

const input = z.strictObject({
  route_id: routeId,
  truck_id: truckId,
  driver_id: driverId,
  confirmation_token: confirmationToken.optional(),
});

const output = z.object({
  ...confirmationFields,
  route_id: z.string(),
  date: z.string(),
  requires_refrigeration: z.boolean(),
  truck_id: z.object({ from: idOut.nullable(), to: z.string() }),
  driver_id: z.object({ from: idOut.nullable(), to: z.string() }),
});

const details = (a: RouteAssignment) => ({
  route_id: a.routeId,
  date: a.date,
  requires_refrigeration: a.requiresRefrigeration,
  truck_id: { from: a.previousTruckId, to: a.truckId },
  driver_id: { from: a.previousDriverId, to: a.driverId },
});

// Summaries are built from ids and dates only, never from free text in the data.
const describe = (a: RouteAssignment): string =>
  `route ${a.routeId} (${a.date}${a.requiresRefrigeration ? ', requires refrigeration' : ''}) ` +
  `to truck ${a.truckId} and driver ${a.driverId}`;

const current = (a: RouteAssignment): string =>
  a.previousTruckId === null && a.previousDriverId === null
    ? 'It is unassigned now.'
    : `It replaces truck ${a.previousTruckId ?? 'none'} and driver ${a.previousDriverId ?? 'none'}.`;

export const assignRouteTool = defineTool({
  name: NAME,
  scope: 'fleet:write',
  title: 'Assign route',
  description:
    'Assigns a truck and a driver to a route that has not departed yet. The first call changes nothing: it returns a summary and a confirmation_token. Call again with the same arguments plus the token to execute, after the user approves the summary.',
  input,
  output,
  annotations: { ...WRITES, destructiveHint: true },
  sensitiveArgs: ['confirmation_token'],
  run: (context, args) => {
    const request = { routeId: args.route_id, truckId: args.truck_id, driverId: args.driver_id };
    return twoStep({
      context,
      tool: NAME,
      args,
      stored: output,
      propose: () => {
        const planned = planRouteAssignment(context.repo, context.clock.now(), request);
        return {
          summary: `Will assign ${describe(planned)}. ${current(planned)}`,
          details: details(planned),
        };
      },
      execute: () => {
        const done = assignRoute(context.repo, context.clock.now(), request);
        return { summary: `Assigned ${describe(done)}.`, details: details(done) };
      },
    });
  },
});
