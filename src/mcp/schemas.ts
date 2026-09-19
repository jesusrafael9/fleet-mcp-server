import { z } from 'zod';

/** Input building blocks shared by several tools. Formats are strict on purpose. */
export const truckId = z
  .string()
  .regex(/^T-\d{2}$/)
  .describe('Truck id, e.g. "T-04"');

export const driverId = z
  .string()
  .regex(/^D-\d{2}$/)
  .describe('Driver id, e.g. "D-03"');

// Timestamps and dates are checked with `refine` so the published JSON Schema
// stays a plain described string instead of carrying Zod's very long regex.
const isTimestamp = (value: string): boolean =>
  z.iso.datetime({ offset: true }).safeParse(value).success;
const isDate = (value: string): boolean => z.iso.date().safeParse(value).success;

export const timestamp = z
  .string()
  .max(40)
  .refine(isTimestamp, 'must be an ISO 8601 timestamp with time zone')
  .describe('ISO 8601 timestamp with time zone, e.g. "2026-01-06T10:00:00Z"');

export const isoDate = z
  .string()
  .max(10)
  .refine(isDate, 'must be a date formatted as YYYY-MM-DD')
  .describe('Date as YYYY-MM-DD');

export const isoWeek = z
  .string()
  .regex(/^\d{4}-W\d{2}$/)
  .describe('ISO 8601 week, e.g. "2026-W02"');

export const truckStatus = z.enum(['en_route', 'idle', 'maintenance']);

export const temperatureRange = z.object({ min: z.number(), max: z.number() });
