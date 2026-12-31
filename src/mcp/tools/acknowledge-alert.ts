import { z } from 'zod';
import {
  acknowledgeAlert,
  planAlertAcknowledgement,
} from '../../domain/commands/acknowledge-alert.js';
import type { AlertReport } from '../../domain/queries/temperature.js';
import { confirmationFields, twoStep, WRITES } from '../confirm.js';
import { alertId, confirmationToken, idOut, timestampOut } from '../schemas.js';
import { defineTool } from '../tool.js';
import { MAX_UNTRUSTED_TEXT_LENGTH } from '../untrusted.js';

const NAME = 'acknowledge_alert';

const input = z.strictObject({
  alert_id: alertId,
  note: z
    .string()
    .max(MAX_UNTRUSTED_TEXT_LENGTH)
    .refine((text) => text.trim() !== '', 'must not be empty')
    .describe('What was checked or done about the alert. Stored as data, shown as untrusted text'),
  confirmation_token: confirmationToken.optional(),
});

const output = z.object({
  ...confirmationFields,
  alert_id: z.string(),
  truck_id: z.string(),
  severity: z.enum(['warning', 'critical']),
  ongoing: z.boolean(),
  acknowledged_at: timestampOut.nullable().describe('Simulated time; null until executed'),
  acknowledged_by: idOut.nullable(),
});

const details = (alert: AlertReport, at: string | null, by: string | null) => ({
  alert_id: alert.id,
  truck_id: alert.truckId,
  severity: alert.severity,
  ongoing: alert.ongoing,
  acknowledged_at: at,
  acknowledged_by: by,
});

// Summaries are built from ids, dates and lengths only: the note itself is
// free text and is never repeated back as part of a trusted field.
const describe = (alert: AlertReport): string =>
  `alert ${alert.id} on truck ${alert.truckId} (${alert.severity}, ` +
  `${alert.ongoing ? 'still ongoing' : 'ended'}, started ${alert.startedAt})`;

export const acknowledgeAlertTool = defineTool({
  name: NAME,
  scope: 'alerts:ack',
  title: 'Acknowledge alert',
  description:
    'Marks a temperature alert as acknowledged, with a note. The first call changes nothing: it returns a summary and a confirmation_token. Call again with the same arguments plus the token to execute, after the user approves the summary.',
  input,
  output,
  annotations: { ...WRITES, destructiveHint: false },
  sensitiveArgs: ['note', 'confirmation_token'],
  run: (context, args) =>
    twoStep({
      context,
      tool: NAME,
      args,
      stored: output,
      propose: () => {
        const alert = planAlertAcknowledgement(context.repo, context.clock.now(), args.alert_id);
        return {
          summary: `Will acknowledge ${describe(alert)} with a note of ${String(args.note.length)} characters.`,
          details: details(alert, null, null),
        };
      },
      execute: () => {
        const { alert, acknowledgement } = acknowledgeAlert(context.repo, context.clock.now(), {
          alertId: args.alert_id,
          note: args.note,
          by: context.principal.actor,
        });
        return {
          summary: `Acknowledged ${describe(alert)}.`,
          details: details(alert, acknowledgement.at, acknowledgement.by),
        };
      },
    }),
});
