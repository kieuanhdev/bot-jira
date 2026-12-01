import { addDaysToKey, isDateKey, toDateKey, type DateKey } from "@/lib/date";
import { isWorkingDay, type WorkingCalendar } from "@/lib/date/working-calendar";

const EMPTY_CALENDAR: WorkingCalendar = { holidays: [], weekendDays: [0, 6] };

export function workingDaysSince(
  lastActivity: Date | null,
  now: Date,
  calendar: WorkingCalendar = EMPTY_CALENDAR,
  tz = "Asia/Ho_Chi_Minh"
): number {
  if (!lastActivity) return Number.POSITIVE_INFINITY;
  const from = toDateKey(lastActivity, tz);
  const to = toDateKey(now, tz);
  if (!isDateKey(from) || !isDateKey(to) || from >= to) return 0;
  let count = 0;
  let cursor: DateKey = addDaysToKey(from, 1);
  while (cursor <= to) {
    if (isWorkingDay(cursor, calendar)) count += 1;
    cursor = addDaysToKey(cursor, 1);
  }
  return count;
}

export function isActivityStale(
  lastActivity: Date | null,
  now: Date,
  thresholdWorkingDays = 2,
  calendar: WorkingCalendar = EMPTY_CALENDAR
): boolean {
  return workingDaysSince(lastActivity, now, calendar) >= thresholdWorkingDays;
}

export function latestActivity(dates: Array<Date | null | undefined>): Date | null {
  let latest: Date | null = null;
  for (const value of dates) {
    if (!value) continue;
    if (!latest || value.getTime() > latest.getTime()) latest = value;
  }
  return latest;
}
