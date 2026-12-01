import { percentile } from "@/lib/reports/cycle-time";
import { prisma } from "@/lib/prisma";
import { businessDaysBetween } from "@/lib/stale/business-days";

/** Fewer finished tasks than this and the history is too thin to trust over the baseline table. */
export const MIN_HISTORY_SAMPLES = 10;
const HISTORY_DAYS = 180;
const MAX_ISSUES = 300;

export type HistoricalUpper = { p85Days: number; samples: number };

/** P85 of cycle times (working days), or null when there are not enough samples. */
export function historicalUpperFromCycles(cycleDays: number[]): HistoricalUpper | null {
  const usable = cycleDays.filter((days) => Number.isFinite(days) && days > 0);
  if (usable.length < MIN_HISTORY_SAMPLES) return null;
  const p85 = percentile(usable, 85);
  if (p85 == null) return null;
  return { p85Days: Math.round(p85 * 2) / 2, samples: usable.length };
}

/**
 * Cycle time (first In Progress -> Done, in working days) of tasks with the same
 * points recently finished in the project, from transition events.
 */
export async function loadHistoricalUpper(projectKey: string, points: number, now = new Date()): Promise<HistoricalUpper | null> {
  const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000);
  const done = await prisma.issueCache.findMany({
    where: { deletedAt: null, projectKey, points, statusCategory: "done", completedAt: { gte: since } },
    select: { jiraKey: true },
    orderBy: { completedAt: "desc" },
    take: MAX_ISSUES,
  });
  if (done.length < MIN_HISTORY_SAMPLES) return null;
  const events = await prisma.issueTransitionEvent.findMany({
    where: {
      jiraKey: { in: done.map((issue) => issue.jiraKey) },
      toStatusGroup: { in: ["In Progress", "Done"] },
    },
    select: { jiraKey: true, toStatusGroup: true, occurredAt: true },
    orderBy: { occurredAt: "asc" },
  });
  const firstStart = new Map<string, Date>();
  const lastDone = new Map<string, Date>();
  for (const event of events) {
    if (event.toStatusGroup === "In Progress" && !firstStart.has(event.jiraKey)) firstStart.set(event.jiraKey, event.occurredAt);
    if (event.toStatusGroup === "Done") lastDone.set(event.jiraKey, event.occurredAt);
  }
  const cycles: number[] = [];
  for (const [key, start] of firstStart) {
    const end = lastDone.get(key);
    if (end && end > start) cycles.push(Math.max(1, businessDaysBetween(start, end)));
  }
  return historicalUpperFromCycles(cycles);
}
