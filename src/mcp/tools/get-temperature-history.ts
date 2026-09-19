import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getTemperatureHistory,
  MAX_HISTORY_POINTS,
  MAX_HISTORY_RANGE_DAYS,
} from '../../domain/queries/temperature.js';
import type { ToolContext } from '../context.js';
import { READ_ONLY, respond } from '../respond.js';
import { temperatureRange, timestamp, truckId } from '../schemas.js';

const NAME = 'get_temperature_history';

const input = z.strictObject({
  truck_id: truckId,
  from: timestamp,
  to: timestamp,
});

const output = z.object({
  as_of: z.string(),
  truck_id: z.string(),
  target_range_c: temperatureRange,
  from: z.string(),
  to: z.string(),
  resolution: z.enum(['raw', 'aggregated']),
  bucket_minutes: z.number().int(),
  point_count: z.number().int().max(MAX_HISTORY_POINTS),
  points: z
    .array(
      z.object({
        ts: z.string(),
        avg_c: z.number(),
        min_c: z.number(),
        max_c: z.number(),
        samples: z.number().int(),
      }),
    )
    .max(MAX_HISTORY_POINTS),
});

export function registerGetTemperatureHistory(server: McpServer, context: ToolContext): void {
  server.registerTool(
    NAME,
    {
      title: 'Get temperature history',
      description: `Temperature readings of a refrigerated truck between two instants (at most ${String(MAX_HISTORY_RANGE_DAYS)} days). Returns at most ${String(MAX_HISTORY_POINTS)} points; longer series are aggregated into buckets that keep min and max.`,
      inputSchema: input,
      outputSchema: output,
      annotations: READ_ONLY,
    },
    (args) =>
      respond(context, NAME, output, () => {
        const now = context.clock.now();
        const history = getTemperatureHistory(context.repo, now, {
          truckId: args.truck_id,
          from: new Date(args.from),
          to: new Date(args.to),
        });
        return {
          as_of: now.toISOString(),
          truck_id: history.truckId,
          target_range_c: { min: history.targetRange.minC, max: history.targetRange.maxC },
          from: history.from,
          to: history.to,
          resolution: history.resolution,
          bucket_minutes: history.bucketMinutes,
          point_count: history.points.length,
          points: history.points.map((p) => ({
            ts: p.ts,
            avg_c: p.avgC,
            min_c: p.minC,
            max_c: p.maxC,
            samples: p.samples,
          })),
        };
      }),
  );
}
