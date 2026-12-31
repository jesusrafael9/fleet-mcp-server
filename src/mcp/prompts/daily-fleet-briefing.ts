import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { toIsoDate } from '../../domain/dates.js';
import type { ToolContext } from '../context.js';
import { guard } from '../guard.js';
import { GROUND_RULES, promptAudit, userPrompt } from './shared.js';

const NAME = 'daily_fleet_briefing';
const DESCRIPTION =
  'Morning briefing for a fleet operations manager: fleet status, today’s routes and open temperature alerts, gathered with the read tools.';

export function registerDailyFleetBriefing(server: McpServer, context: ToolContext): void {
  server.registerPrompt(NAME, { title: 'Daily fleet briefing', description: DESCRIPTION }, () =>
    guard(
      context,
      NAME,
      () => {
        const now = context.clock.now();
        const today = toIsoDate(now);
        return userPrompt(DESCRIPTION, [
          'Prepare the daily briefing for the fleet operations manager.',
          `The simulated current time is ${now.toISOString()}; today is ${today}.`,
          [
            'Gather the facts in this order:',
            '1. list_trucks: how many trucks are en_route, idle and in maintenance.',
            `2. list_routes with date ${today}: progress of today’s routes, and which ones are unassigned and whether they require refrigeration.`,
            '3. list_temperature_alerts with open_only true: alerts that nobody has acknowledged yet.',
            '4. get_truck_status for each truck with an open critical alert: where it is now and its latest temperature.',
          ].join('\n'),
          [
            'Then write the briefing with these sections, in short bullet points:',
            '- Fleet at a glance',
            '- Routes today (in progress, completed, not started, unassigned)',
            '- Cold chain (open alerts by severity, ongoing excursions first)',
            '- Needs attention (at most five items, most urgent first)',
          ].join('\n'),
          GROUND_RULES,
        ]);
      },
      promptAudit(NAME, {}),
    ),
  );
}
