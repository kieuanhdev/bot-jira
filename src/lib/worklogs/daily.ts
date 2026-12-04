import { prisma } from "@/lib/prisma";
import { APP_TIMEZONE, addDaysToKey, startOfIsoWeekKey } from "@/lib/date";
import { previousWorkingDay, workDateKey } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "./context";
import { dayStatus, dayTargets, formatClock, isFullLeave, type LeaveLike, type PolicyViolation } from "./policy";

export { formatClock };
import { groupActiveEntries, type DailyTotal } from "./map";

export type TodaySummary = {
  workDate: string;
  loggedSeconds: number;
  targetSeconds: number;
  minSeconds: number;
  status: "under" | "ok" | "over";
  halfDay: boolean;
  entries: DailyTotal["entries"];
  yesterday: { workDate: string; loggedSeconds: number; shortfallSeconds: number } | null;
};

async function getDayLeave(userId: string, workDate: string): Promise<LeaveLike> {
  return prisma.leaveDay.findUnique({
    where: { userId_date: { userId, date: workDate } },
  });
}

export async function getDailyTotals(
  userId: string,
  fromDate: string,
  toDate: string
): Promise<DailyTotal[]> {
  const rows = await prisma.worklog.findMany({
    where: {
      userId,
      workDate: { gte: fromDate, lte: toDate },
      deletedAt: null,
    },
    orderBy: { startedAt: "asc" },
  });
  return groupActiveEntries(
    rows.map((row) => ({
      id: row.id,
      jiraKey: row.jiraKey,
      seconds: row.timeSpentSeconds,
      comment: row.comment,
      startedAt: row.startedAt,
      workDate: row.workDate,
      deletedAt: row.deletedAt,
    }))
  );
}

export async function getTodaySummary(userId: string, now = new Date()): Promise<TodaySummary> {
  const workDate = workDateKey(now, APP_TIMEZONE);
  // Monday looks back to Friday (or earlier across holidays), never the weekend.
  const yesterday = previousWorkingDay(workDate, await loadWorkingCalendar());
  const todayLeave = await getDayLeave(userId, workDate);
  const halfDay = Boolean(todayLeave && !isFullLeave(todayLeave));
  const totals = await getDailyTotals(userId, yesterday, workDate);
  const today = totals.find((row) => row.workDate === workDate);
  const previous = totals.find((row) => row.workDate === yesterday);
  const targets = dayTargets(todayLeave);
  const loggedSeconds = today?.seconds ?? 0;
  const previousSeconds = previous?.seconds ?? 0;
  const previousLeave = await prisma.leaveDay.findUnique({
    where: { userId_date: { userId, date: yesterday } },
  });
  const previousMin = isFullLeave(previousLeave) ? 0 : dayTargets(previousLeave).minSeconds;
  return {
    workDate,
    loggedSeconds,
    targetSeconds: targets.targetSeconds,
    minSeconds: targets.minSeconds,
    status: dayStatus(loggedSeconds, todayLeave),
    halfDay,
    entries: today?.entries ?? [],
    yesterday:
      previousSeconds < previousMin
        ? {
            workDate: yesterday,
            loggedSeconds: previousSeconds,
            shortfallSeconds: previousMin - previousSeconds,
          }
        : null,
  };
}

export async function weekDates(now = new Date()): Promise<string[]> {
  const start = startOfIsoWeekKey(now, APP_TIMEZONE);
  return Array.from({ length: 7 }, (_, index) => addDaysToKey(start, index));
}

export type WarningCarrier = { warnings?: PolicyViolation[] };
