import { z } from 'zod';
import { READ_ONLY } from '../respond.js';
import { isoDate } from '../schemas.js';
import { defineTool, ok } from '../tool.js';
import { buildRoutesView, routesView } from '../views/routes.js';

const NAME = 'list_routes';

const input = z.strictObject({ date: isoDate });
const output = routesView;

export const listRoutesTool = defineTool({
  name: NAME,
  scope: 'fleet:read',
  title: 'List routes',
  description:
    'Routes planned for one day with their stops, delivery windows, assigned truck and driver, and status (unassigned, planned, in_progress or completed).',
  input,
  output,
  annotations: READ_ONLY,
  run: (context, args) => ok(buildRoutesView(context, args.date)),
});
