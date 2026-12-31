import { z } from 'zod';
import { READ_ONLY } from '../respond.js';
import { truckId } from '../schemas.js';
import { defineTool, ok } from '../tool.js';
import { buildTruckStatusView, truckStatusView } from '../views/truck-status.js';

const NAME = 'get_truck_status';

const input = z.strictObject({ truck_id: truckId });
const output = truckStatusView;

export const getTruckStatusTool = defineTool({
  name: NAME,
  scope: 'fleet:read',
  title: 'Get truck status',
  description:
    'Current state of one truck: position, speed, driver, progress on today’s route and, for refrigerated trucks, the latest temperature reading.',
  input,
  output,
  annotations: READ_ONLY,
  run: (context, args) => ok(buildTruckStatusView(context, args.truck_id)),
});
