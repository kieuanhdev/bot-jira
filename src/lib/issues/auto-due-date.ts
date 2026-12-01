import { DEFAULT_CYCLE_TIME_UPPER_DAYS } from "@/lib/bulk/work-criteria-policy";
import { evaluateDueDateWithDeadline } from "@/lib/bulk/business-days";
import { isFibonacciPoint } from "./fibonacci";
import type { WorkingCalendar } from "@/lib/date/working-calendar";

export function dueDateForPoints(
  plannedStartDate: string,
  points: number | null | undefined,
  calendar?: WorkingCalendar
): string | null {
  if (points == null || !isFibonacciPoint(points)) return null;
  const upper = DEFAULT_CYCLE_TIME_UPPER_DAYS[points];
  if (upper == null) return null;
  const result = evaluateDueDateWithDeadline({
    plannedStartDate,
    points,
    cycleTimeUpperDays: upper,
    calendar: calendar ? { holidays: calendar.holidays, weekendDays: calendar.weekendDays } : undefined,
  });
  return result.dueDate;
}

export function autoDueComment(dueDate: string, points: number): string {
  return `Bot đặt Due Date = ${dueDate} theo SP = ${points}.`;
}

export function isInProgressStatus(status: string | null | undefined, category?: string | null): boolean {
  const name = (status ?? "").trim().toLowerCase();
  if (category === "indeterminate" && /progress/.test(name)) return true;
  return name === "in progress" || name === "in-progress" || name === "đang làm";
}
