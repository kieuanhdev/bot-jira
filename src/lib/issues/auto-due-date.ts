import { DEFAULT_CYCLE_TIME_UPPER_DAYS } from "@/lib/bulk/work-criteria-policy";
import { evaluateDueDateWithDeadline } from "@/lib/bulk/business-days";
import { isFibonacciPoint } from "./fibonacci";
import type { WorkingCalendar } from "@/lib/date/working-calendar";

export function dueDateForPoints(
  plannedStartDate: string,
  points: number | null | undefined,
  calendar?: WorkingCalendar,
  /** Upper cycle time from history (P85); falls back to the baseline table when absent. */
  upperDaysOverride?: number | null
): string | null {
  if (points == null || !isFibonacciPoint(points)) return null;
  const upper = upperDaysOverride ?? DEFAULT_CYCLE_TIME_UPPER_DAYS[points];
  if (upper == null) return null;
  const result = evaluateDueDateWithDeadline({
    plannedStartDate,
    points,
    cycleTimeUpperDays: upper,
    calendar: calendar ? { holidays: calendar.holidays, weekendDays: calendar.weekendDays } : undefined,
  });
  return result.dueDate;
}

export function autoDueComment(dueDate: string, points: number, basis?: { p85Days: number; samples: number }): string {
  if (basis) {
    return `Bot đặt Due Date = ${dueDate} theo SP = ${points} (P85 cycle time lịch sử ${basis.p85Days} ngày làm việc, ${basis.samples} task).`;
  }
  return `Bot đặt Due Date = ${dueDate} theo SP = ${points}.`;
}

export function isInProgressStatus(status: string | null | undefined, category?: string | null): boolean {
  const name = (status ?? "").trim().toLowerCase();
  if (category === "indeterminate" && /progress/.test(name)) return true;
  return name === "in progress" || name === "in-progress" || name === "đang làm";
}
