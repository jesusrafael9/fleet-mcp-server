import { describe, expect, it } from 'vitest';
import { isoWeekToRange, toIsoWeek } from '../../src/domain/dates.js';
import { InvalidWeekError } from '../../src/domain/errors.js';

describe('isoWeekToRange', () => {
  it('maps an ISO week to its Monday-to-Sunday dates', () => {
    expect(isoWeekToRange('2026-W02')).toEqual({ from: '2026-01-05', to: '2026-01-11' });
  });

  it('handles weeks that start in the previous year', () => {
    expect(isoWeekToRange('2026-W01')).toEqual({ from: '2025-12-29', to: '2026-01-04' });
  });

  it('accepts week 53 only in years that have one', () => {
    expect(isoWeekToRange('2026-W53')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(() => isoWeekToRange('2025-W53')).toThrow(InvalidWeekError);
  });

  it('rejects malformed or impossible weeks', () => {
    for (const week of ['2026-W00', '2026-W54', '2026-2', 'W02-2026', '']) {
      expect(() => isoWeekToRange(week), week).toThrow(InvalidWeekError);
    }
  });
});

describe('toIsoWeek', () => {
  it('names the ISO week of a date', () => {
    expect(toIsoWeek(new Date('2026-01-07T10:00:00Z'))).toBe('2026-W02');
    expect(toIsoWeek(new Date('2026-01-11T23:59:59Z'))).toBe('2026-W02');
    expect(toIsoWeek(new Date('2026-01-12T00:00:00Z'))).toBe('2026-W03');
  });

  it('assigns days around New Year to the year that owns their week', () => {
    expect(toIsoWeek(new Date('2025-12-29T00:00:00Z'))).toBe('2026-W01');
    expect(toIsoWeek(new Date('2027-01-03T12:00:00Z'))).toBe('2026-W53');
    expect(toIsoWeek(new Date('2027-01-04T00:00:00Z'))).toBe('2027-W01');
  });

  it('round-trips with isoWeekToRange', () => {
    for (const day of ['2026-01-05', '2026-06-18', '2026-12-31', '2028-02-29']) {
      const { from, to } = isoWeekToRange(toIsoWeek(new Date(`${day}T12:00:00Z`)));
      expect(from <= day && day <= to, day).toBe(true);
    }
  });
});
