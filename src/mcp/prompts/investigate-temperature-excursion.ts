import { completable } from '@modelcontextprotocol/sdk/server/completable.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { toIsoDate, toIsoWeek } from '../../domain/dates.js';
import { NotRefrigeratedError, TruckNotFoundError } from '../../domain/errors.js';
import { suggest } from '../completions.js';
import type { ToolContext } from '../context.js';
import { guard } from '../guard.js';
import { truckId } from '../schemas.js';
import { GROUND_RULES, promptAudit, userPrompt } from './shared.js';

const NAME = 'investigate_temperature_excursion';
const DESCRIPTION =
  'Step-by-step investigation of a temperature excursion on one refrigerated truck: what happened, which deliveries are affected and what to recommend.';

const LOOKBACK_MS = 24 * 3_600_000;

export function registerInvestigateTemperatureExcursion(
  server: McpServer,
  context: ToolContext,
): void {
  server.registerPrompt(
    NAME,
    {
      title: 'Investigate temperature excursion',
      description: DESCRIPTION,
      argsSchema: {
        // Only refrigerated trucks can have an excursion, so only they are suggested.
        // `completable` mutates the schema it receives, so it gets its own copy
        // (`describe` returns a new instance) instead of the shared `truckId`.
        truck_id: completable(truckId.describe('Id of a refrigerated truck, e.g. T-07'), (value) =>
          suggest(context, value, () =>
            context.repo
              .listTrucks()
              .filter((t) => t.refrigerated)
              .map((t) => t.id),
          ),
        ),
      },
    },
    (args) =>
      guard(
        context,
        NAME,
        () => {
          // Fail now rather than three tool calls later.
          const truck = context.repo.getTruck(args.truck_id);
          if (!truck) throw new TruckNotFoundError(args.truck_id);
          if (!truck.tempRange) throw new NotRefrigeratedError(truck.id);

          const now = context.clock.now();
          const today = toIsoDate(now);
          const from = new Date(now.getTime() - LOOKBACK_MS).toISOString();
          // Only the validated id and server-computed dates are interpolated below.
          return userPrompt(DESCRIPTION, [
            `Investigate the temperature behaviour of refrigerated truck ${truck.id}.`,
            `The simulated current time is ${now.toISOString()}; today is ${today}.`,
            [
              'Work through these steps:',
              `1. get_truck_status with truck_id ${truck.id}: target range, latest reading, position and current route.`,
              `2. list_temperature_alerts: keep the alerts of ${truck.id}; note severity, duration, peak and whether any is still ongoing.`,
              `3. get_temperature_history with truck_id ${truck.id}, from ${from}, to ${now.toISOString()}: when the temperature left the range, how fast it moved and whether it recovered. Narrow the range around an excursion if you need more detail.`,
              `4. list_routes with date ${today}: find the route of ${truck.id} and the deliveries that were on board during the excursion, with their time windows.`,
              `5. get_driver_schedule with the driver_id of that route and week ${toIsoWeek(now)}: who was driving and what they have next.`,
            ].join('\n'),
            [
              'Then report:',
              '- Timeline of the excursion (start, peak, end or still ongoing)',
              '- Likely severity for the cargo, given duration and deviation from the target range',
              '- Deliveries and customers affected',
              '- Recommended next steps for the dispatcher, most urgent first',
              '- Open questions that the available data cannot answer',
            ].join('\n'),
            GROUND_RULES,
          ]);
        },
        promptAudit(NAME, { truck_id: args.truck_id }),
      ),
  );
}
