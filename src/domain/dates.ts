import { InvalidWeekError } from './errors.js';
import type { IsoDate } from './types.js';

const DAY_MS = 86_400_000;
const ISO_WEEK = /^(\d{4})-W(\d{2})$/;

export const toIsoDate = (instant: Date): IsoDate => instant.toISOString().slice(0, 10);

/** The dates from `from` to `to`, both included. */
export function eachDate(from: IsoDate, to: IsoDate): IsoDate[] {
  const dates: IsoDate[] = [];
  for (let ms = Date.parse(from); ms <= Date.parse(to); ms += DAY_MS) {
    dates.push(toIsoDate(new Date(ms)));
  }
  return dates;
}

/** Monday and Sunday of an ISO 8601 week such as `2026-W02`. */
export function isoWeekToRange(week: string): { from: IsoDate; to: IsoDate } {
  const match = ISO_WEEK.exec(week);
  if (!match) throw new InvalidWeekError();
  const year = Number(match[1]);
  const weekNumber = Number(match[2]);
  if (weekNumber < 1 || weekNumber > 53) throw new InvalidWeekError();

  // ISO week 1 is the week that contains January 4th.
  const jan4 = Date.UTC(year, 0, 4);
  const daysSinceMonday = (new Date(jan4).getUTCDay() + 6) % 7;
  const mondayMs = jan4 - daysSinceMonday * DAY_MS + (weekNumber - 1) * 7 * DAY_MS;

  // A week belongs to the year of its Thursday: this rejects week 53 in 52-week years.
  if (new Date(mondayMs + 3 * DAY_MS).getUTCFullYear() !== year) throw new InvalidWeekError();

  return { from: toIsoDate(new Date(mondayMs)), to: toIsoDate(new Date(mondayMs + 6 * DAY_MS)) };
}

/** ISO 8601 week of an instant (UTC), e.g. `2026-W02`. A week belongs to the year of its Thursday. */
export function toIsoWeek(instant: Date): string {
  const dayMs = Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate());
  const daysSinceMonday = (new Date(dayMs).getUTCDay() + 6) % 7;
  const thursdayMs = dayMs + (3 - daysSinceMonday) * DAY_MS;
  const year = new Date(thursdayMs).getUTCFullYear();
  const week = Math.floor((thursdayMs - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1;
  return `${String(year)}-W${String(week).padStart(2, '0')}`;
}
