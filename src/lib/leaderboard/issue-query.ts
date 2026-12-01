import type { Prisma } from "@prisma/client";
import type { LeaderboardPeriodBounds } from "./contracts";

const DONE = { statusCategory: { equals: "done", mode: "insensitive" } } satisfies Prisma.IssueCacheWhereInput;

/**
 * Issues the leaderboard needs for a period, so the query never has to cap the
 * result and silently drop points.
 *
 * Mirrors `calculateLeaderboard`: a done issue counts when its completion date
 * (completedAt, else statusChangedAt, else updatedAt, else createdAt — the same
 * order as `resolveCompletionDate`) is inside the period; an open issue counts
 * only for the current period or "all". "All" has no date bound.
 */
export function buildLeaderboardIssueWhere(
  period: Pick<LeaderboardPeriodBounds, "startDate" | "endDate" | "isCurrentPeriod">,
  projectsInScope: string[]
): Prisma.IssueCacheWhereInput {
  const base: Prisma.IssueCacheWhereInput = {
    deletedAt: null,
    projectKey: { in: projectsInScope },
    points: { not: null },
  };
  if (!period.startDate || !period.endDate) return base;

  const range = { gte: period.startDate, lte: period.endDate };
  const doneInPeriod: Prisma.IssueCacheWhereInput = {
    AND: [
      DONE,
      {
        OR: [
          { completedAt: range },
          { completedAt: null, statusChangedAt: range },
          { completedAt: null, statusChangedAt: null, updatedAt: range },
          { completedAt: null, statusChangedAt: null, updatedAt: null, createdAt: range },
        ],
      },
    ],
  };
  const openNow: Prisma.IssueCacheWhereInput = { NOT: DONE };

  return { ...base, OR: period.isCurrentPeriod ? [openNow, doneInPeriod] : [doneInPeriod] };
}
