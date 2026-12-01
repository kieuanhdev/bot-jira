import { APP_TIMEZONE, addDaysToKey, isDateKey, toDateKey, type DateKey } from "@/lib/date";

export type WorkingCalendar = {
  holidays: string[];
  weekendDays: number[];
};

export const DEFAULT_WEEKEND_DAYS = [0, 6];

/** Penalty date from the worklog standard. Before this instant, blocks are warnings. */
export const WORKLOG_BLOCK_START = new Date("2026-11-30T00:00:00+07:00");

export function parseHolidayList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter((part) => isDateKey(part));
}

export function weekdayOfKey(key: DateKey): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isWeekend(key: DateKey, weekendDays: number[] = DEFAULT_WEEKEND_DAYS): boolean {
  return weekendDays.includes(weekdayOfKey(key));
}

export function isWorkingDay(
  key: DateKey,
  calendar: WorkingCalendar = { holidays: [], weekendDays: DEFAULT_WEEKEND_DAYS }
): boolean {
  if (!isDateKey(key)) return false;
  if (isWeekend(key, calendar.weekendDays)) return false;
  return !calendar.holidays.includes(key);
}

/** The previous calendar date that is a working day. Monday returns Friday unless that Friday is a holiday. */
export function previousWorkingDay(
  key: DateKey,
  calendar: WorkingCalendar = { holidays: [], weekendDays: DEFAULT_WEEKEND_DAYS }
): DateKey {
  let cursor = addDaysToKey(key, -1);
  for (let i = 0; i < 21; i++) {
    if (isWorkingDay(cursor, calendar)) return cursor;
    cursor = addDaysToKey(cursor, -1);
  }
  return cursor;
}

export function workDateKey(instant: Date, tz: string = APP_TIMEZONE): DateKey {
  return toDateKey(instant, tz);
}

export function allowedLogDates(
  now: Date,
  calendar: WorkingCalendar = { holidays: [], weekendDays: DEFAULT_WEEKEND_DAYS },
  tz: string = APP_TIMEZONE
): { today: DateKey; previous: DateKey } {
  const today = workDateKey(now, tz);
  return { today, previous: previousWorkingDay(today, calendar) };
}

export type EnforcementMode = "warn" | "block";

export function resolveEnforcementMode(
  now: Date = new Date(),
  override: string | null | undefined = process.env.WORKLOG_ENFORCEMENT
): EnforcementMode {
  const value = override?.trim().toLowerCase();
  if (value === "warn" || value === "block") return value;
  return now.getTime() >= WORKLOG_BLOCK_START.getTime() ? "block" : "warn";
}

/** Add `days` working days to a start date. `days` of 1 returns the next working day. */
export function addWorkingDays(
  start: DateKey,
  days: number,
  calendar: WorkingCalendar = { holidays: [], weekendDays: DEFAULT_WEEKEND_DAYS }
): DateKey {
  const whole = Math.max(0, Math.ceil(days));
  let cursor = start;
  let left = whole;
  while (left > 0) {
    cursor = addDaysToKey(cursor, 1);
    if (isWorkingDay(cursor, calendar)) left -= 1;
  }
  return cursor;
}

/**
 * The last `count` working days ending at `end` (inclusive when `end` is itself
 * a working day), oldest first. Weekends and holidays are skipped.
 */
export function recentWorkingDays(
  end: DateKey,
  count: number,
  calendar: WorkingCalendar = { holidays: [], weekendDays: DEFAULT_WEEKEND_DAYS }
): DateKey[] {
  const days: DateKey[] = [];
  let cursor = isWorkingDay(end, calendar) ? end : previousWorkingDay(end, calendar);
  while (days.length < count) {
    days.push(cursor);
    cursor = previousWorkingDay(cursor, calendar);
  }
  return days.reverse();
}
