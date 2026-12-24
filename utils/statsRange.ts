// The periods the all-stores figures can cover. Pure, so the browser, the
// API route and the check script all work them out the same way.

import {
  addDays,
  addMonths,
  addYears,
  differenceInCalendarDays,
  startOfDay,
} from 'date-fns';
import { utcToZonedTime, zonedTimeToUtc } from 'date-fns-tz';

// Orders are placed on the storefront in Central time, so "today" and "this
// month" are Central ones whoever is looking.
const TIME_ZONE = 'America/Chicago';

export type RangePreset =
  | 'today'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'lastYear'
  | 'all';

export const RANGE_PRESETS: { preset: RangePreset; label: string }[] = [
  { preset: 'today', label: 'Today' },
  { preset: 'last7', label: 'Last 7 days' },
  { preset: 'last30', label: 'Last 30 days' },
  { preset: 'thisMonth', label: 'This month' },
  { preset: 'lastMonth', label: 'Last month' },
  { preset: 'thisYear', label: 'This year' },
  { preset: 'lastYear', label: 'Last year' },
  { preset: 'all', label: 'All time' },
];

export function isRangePreset(value: unknown): value is RangePreset {
  return RANGE_PRESETS.some(option => option.preset === value);
}

export interface StatsRange {
  // The first moment in the period, and the first moment after it. Null on
  // both for all time.
  from: Date | null;
  to: Date | null;
  // What to compare the period with: the one before it, cut to the same
  // length as has gone by of this one, so a month ten days old is set
  // against the first ten days of last month. Null for all time.
  previous: { from: Date; to: Date } | null;
}

// A period picked from the list, or any run of days: both ends included,
// as yyyy-MM-dd in Central time.
export type RangeChoice =
  | { preset: RangePreset }
  | { preset: 'custom'; from: string; to: string };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// The earliest day a period can start on: before Macaport took an order.
// It keeps a half-typed year (0002, 0020, 0202) from being asked for.
export const FIRST_DAY = '2019-01-01';

// The day as Central wall-clock time, or null when it is not a real date.
function parseDay(value: unknown) {
  const match = typeof value === 'string' ? DAY.exec(value) : null;
  if (!match) return null;
  const [year, month, day] = [+match[1], +match[2], +match[3]];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? date
    : null;
}

// Anything stored or sent that is not a period this understands is null.
export function asRangeChoice(value: unknown): RangeChoice | null {
  if (isRangePreset(value)) return { preset: value };
  if (typeof value !== 'object' || value === null) return null;
  const { preset, from, to } = value as Record<string, unknown>;
  if (isRangePreset(preset)) return { preset };
  if (preset !== 'custom') return null;
  const [first, last] = [parseDay(from), parseDay(to)];
  return first && last && first <= last && (from as string) >= FIRST_DAY
    ? { preset: 'custom', from: from as string, to: to as string }
    : null;
}

// Today in Central time, as yyyy-MM-dd.
export function centralDay(date = new Date()) {
  const clock = utcToZonedTime(date, TIME_ZONE);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${clock.getFullYear()}-${two(clock.getMonth() + 1)}-${two(
    clock.getDate()
  )}`;
}

// `from`, `to` and `before` are Central wall-clock times: the period's first
// moment, the first after it, and the first moment of the one before.
function build(from: Date, to: Date, before: Date, now: Date): StatsRange {
  const start = zonedTimeToUtc(from, TIME_ZONE);
  const end = zonedTimeToUtc(to, TIME_ZONE);
  const previousStart = zonedTimeToUtc(before, TIME_ZONE);
  // A finished period is compared with all of the one before it; one still
  // running, with as much of the one before as has gone by of this one. That
  // is measured on the Central clock, so it ends at the same time of day
  // even when the clocks changed in between.
  const clock = utcToZonedTime(now, TIME_ZONE);
  const sameTime = addDays(before, differenceInCalendarDays(clock, from));
  sameTime.setHours(
    clock.getHours(),
    clock.getMinutes(),
    clock.getSeconds(),
    clock.getMilliseconds()
  );
  const previousEnd =
    now.getTime() >= end.getTime()
      ? start
      : new Date(
          Math.max(
            previousStart.getTime(),
            Math.min(
              zonedTimeToUtc(sameTime, TIME_ZONE).getTime(),
              start.getTime()
            )
          )
        );
  return {
    from: start,
    to: end,
    previous: { from: previousStart, to: previousEnd },
  };
}

export function presetRange(preset: RangePreset, now = new Date()): StatsRange {
  if (preset === 'all') return { from: null, to: null, previous: null };

  // Central wall-clock time, held in a Date so date-fns can do the sums.
  const today = startOfDay(utcToZonedTime(now, TIME_ZONE));
  const month = new Date(today.getFullYear(), today.getMonth(), 1);
  const year = new Date(today.getFullYear(), 0, 1);
  const [from, to, before] =
    preset === 'today'
      ? [today, addDays(today, 1), addDays(today, -1)]
      : preset === 'last7'
      ? [addDays(today, -6), addDays(today, 1), addDays(today, -13)]
      : preset === 'last30'
      ? [addDays(today, -29), addDays(today, 1), addDays(today, -59)]
      : preset === 'thisMonth'
      ? [month, addMonths(month, 1), addMonths(month, -1)]
      : preset === 'lastMonth'
      ? [addMonths(month, -1), month, addMonths(month, -2)]
      : preset === 'thisYear'
      ? [year, addYears(year, 1), addYears(year, -1)]
      : [addYears(year, -1), year, addYears(year, -2)];
  return build(from, to, before, now);
}

// Any choice of period. A run of days is compared with the same number of
// days straight before it.
export function choiceRange(choice: RangeChoice, now = new Date()): StatsRange {
  if (choice.preset !== 'custom') return presetRange(choice.preset, now);
  const from = parseDay(choice.from);
  const last = parseDay(choice.to);
  if (!from || !last || from > last) return presetRange('last30', now);
  const to = addDays(last, 1);
  const days = differenceInCalendarDays(to, from);
  return build(from, to, addDays(from, -days), now);
}
