import { prisma } from "@/lib/prisma";
import { listActiveProjects } from "@/lib/jira/project-catalog";
import { jiraUsernameAliases } from "@/lib/user-creds";
import { APP_TIMEZONE, toDateKey, zonedParts } from "@/lib/date";
import { previousWorkingDay, recentWorkingDays } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "@/lib/worklogs/context";
import { loadProjectTeams } from "@/lib/worklogs/team";
import { isExcludedLeaderboardUser } from "@/lib/leaderboard/calculator";
import { calculateViolations, VIOLATION_KINDS } from "./calculator";
import type { ViolationAccess } from "./access";
import type { ViolationKind, ViolationRange, ViolationsResponse } from "./types";

const EXCLUDED_MOBILE_PROJECTS = new Set(["EPB"]);
const WEEK_WORKING_DAYS = 5;

export function parseViolationRange(value: string | null | undefined): ViolationRange {
  return value === "month" ? "month" : "week";
}

export async function getViolationsData(
  access: ViolationAccess,
  range: ViolationRange,
  now: Date = new Date()
): Promise<ViolationsResponse> {
  const today = toDateKey(now, APP_TIMEZONE);
  const calendar = await loadWorkingCalendar();

  // The window stops at the last finished working day: today's log is still in progress.
  const worklogTo = previousWorkingDay(today, calendar);
  let worklogFrom: string;
  let periodLabel: string;
  if (range === "month") {
    const { year, month } = zonedParts(now, APP_TIMEZONE);
    worklogFrom = `${year}-${String(month).padStart(2, "0")}-01`;
    periodLabel = `Tháng ${month}/${year}`;
  } else {
    worklogFrom = recentWorkingDays(worklogTo, WEEK_WORKING_DAYS, calendar)[0];
    periodLabel = `${WEEK_WORKING_DAYS} ngày làm việc gần nhất`;
  }
  if (worklogFrom > worklogTo) worklogFrom = worklogTo;

  // Project scope.
  const activeKeys = (await listActiveProjects())
    .map(({ key }) => key.trim().toUpperCase())
    .filter((key) => !EXCLUDED_MOBILE_PROJECTS.has(key));
  const projectKeys =
    access.scope === "all"
      ? activeKeys
      : access.projectKeys.filter((key) => activeKeys.includes(key));

  // Members: every user with a linked Jira account; leaders see only their project teams.
  let allowedUserIds: Set<string> | null = null;
  if (access.scope === "projects") {
    const teams = projectKeys.length ? await loadProjectTeams(projectKeys) : [];
    allowedUserIds = new Set(teams.map((member) => member.userId));
  }
  const dbUsers = await prisma.user.findMany({
    where: {
      jiraUsername: { not: null },
      ...(allowedUserIds ? { id: { in: [...allowedUserIds] } } : {}),
    },
    select: { id: true, displayName: true, jiraUsername: true, role: true },
  });
  // Admins, leads and project leaders are the ones reading this board; they are never listed.
  const leaderIds = new Set(
    (await prisma.projectMember.findMany({ where: { role: "leader" }, select: { userId: true } })).map(
      (row) => row.userId
    )
  );
  const users = dbUsers
    .filter(
      (user) =>
        user.role !== "admin" &&
        user.role !== "lead" &&
        !leaderIds.has(user.id) &&
        !isExcludedLeaderboardUser(user.jiraUsername)
    )
    .map((user) => ({
      id: user.id,
      displayName: user.displayName,
      jiraUsername: user.jiraUsername,
      aliases: jiraUsernameAliases(user.jiraUsername).map((alias) => alias.toLowerCase()),
    }));
  const userIds = users.map((user) => user.id);
  const aliases = [...new Set(users.flatMap((user) => user.aliases))];

  const [issues, worklogs, leaves] =
    users.length === 0 || projectKeys.length === 0
      ? [[], [], []]
      : await Promise.all([
          prisma.issueCache.findMany({
            where: {
              deletedAt: null,
              projectKey: { in: projectKeys },
              statusCategory: { not: "done" },
              assigneeJira: { in: aliases, mode: "insensitive" },
            },
            select: {
              jiraKey: true,
              projectKey: true,
              summary: true,
              type: true,
              status: true,
              statusCategory: true,
              assigneeJira: true,
              dueDate: true,
              statusChangedAt: true,
              updatedAt: true,
              points: true,
            },
            take: 5000,
          }),
          prisma.worklog.groupBy({
            by: ["userId", "workDate"],
            where: {
              userId: { in: userIds },
              workDate: { gte: worklogFrom, lte: worklogTo },
              deletedAt: null,
            },
            _sum: { timeSpentSeconds: true },
          }),
          prisma.leaveDay.findMany({
            where: { userId: { in: userIds }, date: { gte: worklogFrom, lte: worklogTo } },
            select: { userId: true, date: true, half: true },
          }),
        ]);

  const loggedSeconds = new Map<string, number>();
  for (const row of worklogs) {
    if (row.userId) loggedSeconds.set(`${row.userId}:${row.workDate}`, row._sum.timeSpentSeconds ?? 0);
  }

  const members = calculateViolations({
    users,
    issues,
    loggedSeconds,
    leaves,
    calendar,
    worklogFrom,
    worklogTo,
    today,
    toKey: (value) => toDateKey(value, APP_TIMEZONE),
  });

  const totals = Object.fromEntries(VIOLATION_KINDS.map((kind) => [kind, 0])) as Record<ViolationKind, number>;
  for (const member of members) {
    for (const kind of VIOLATION_KINDS) totals[kind] += member.counts[kind];
  }

  return {
    range,
    periodLabel,
    worklogFrom,
    worklogTo,
    generatedAt: now.toISOString(),
    scope: access.scope,
    scopeProjects: projectKeys,
    summary: { members: users.length, violators: members.length, totals },
    members,
  };
}
