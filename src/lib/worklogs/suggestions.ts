import { prisma } from "@/lib/prisma";
import { APP_TIMEZONE, zonedMidnight } from "@/lib/date";
import { allowedLogDates, workDateKey } from "@/lib/date/working-calendar";
import { jiraUsernameAliases } from "@/lib/user-creds";
import { loadWorkingCalendar } from "./context";
import { dayTargets, isFullLeave, leaveKind, leaveOffSeconds, type LeaveKind } from "./policy";
import { fetchIssueCommits, mapLimit } from "./commits";
import {
  SOURCE_LABELS,
  activityWeight,
  commitAuthorNames,
  draftDescription,
  isOwnCommit,
  secondsToJiraDuration,
  splitHours,
  type SuggestionActivity,
  type SuggestionSource,
} from "./suggest";

/** Tasks whose commits are looked up in Jira per page load (each costs two Jira calls, cached 10 min). */
const COMMIT_LOOKUP_LIMIT = 15;
const COMMIT_CONCURRENCY = 4;

export type SuggestionItem = {
  jiraKey: string;
  summary: string;
  status: string;
  statusCategory: string;
  sources: SuggestionSource[];
  sourceLabels: string[];
  estimate: {
    originalSeconds: number | null;
    remainingSeconds: number | null;
    spentSeconds: number | null;
    mineSeconds: number;
    points: number | null;
  };
  loggedOnDaySeconds: number;
  suggestedSeconds: number;
  suggestedTimeSpent: string;
  suggestedComment: string;
  commits: Array<{ at: string; message: string }>;
};

export type SuggestionsPayload = {
  workDate: string;
  allowedDates: { today: string; previous: string };
  loggedSeconds: number;
  targetSeconds: number;
  minSeconds: number;
  budgetSeconds: number;
  onLeave: boolean;
  /** Leave declared for this day, if any, so the page can offer to undo it. */
  leave: LeaveKind | null;
  leaveOffSeconds: number;
  items: SuggestionItem[];
};

function dayWindow(workDate: string): { start: Date; end: Date } {
  const [year, month, day] = workDate.split("-").map(Number);
  const start = zonedMidnight(year, month, day, APP_TIMEZONE);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/**
 * Everything the end-of-day form needs for one day: which tasks the user
 * touched (commits, PRs, transitions, comments, In Progress, worklogs), each
 * task's estimate numbers, a drafted description and a share of the hours
 * still owed. Nothing is submitted; the user reviews and sends.
 */
export async function buildWorklogSuggestions(
  userId: string,
  requestedDate: string | null,
  now = new Date()
): Promise<SuggestionsPayload> {
  return (await collectWorklogSuggestions(userId, requestedDate, now)).payload;
}

/**
 * Same as `buildWorklogSuggestions`, plus the raw per-task activity (commit
 * messages, PR titles, comment bodies) the payload leaves out. Server-only:
 * used to give the AI the day's evidence.
 */
export async function collectWorklogSuggestions(
  userId: string,
  requestedDate: string | null,
  now = new Date()
): Promise<{ payload: SuggestionsPayload; activities: SuggestionActivity[] }> {
  const calendar = await loadWorkingCalendar();
  const allowedDates = allowedLogDates(now, calendar);
  const workDate =
    requestedDate === allowedDates.previous || requestedDate === allowedDates.today
      ? requestedDate
      : workDateKey(now);
  const { start, end } = dayWindow(workDate);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { jiraUsername: true, displayName: true, email: true },
  });
  const aliases = jiraUsernameAliases(user?.jiraUsername);
  const commentAuthors = [...new Set([...aliases, user?.displayName ?? ""].filter(Boolean))];
  const hasJira = aliases.length > 0;

  const [inProgress, transitions, comments, branchLinks, dayLogs, common, leave] = await Promise.all([
    hasJira
      ? prisma.issueCache.findMany({
          // Only tasks that entered In Progress by the end of the viewed day: a task
          // started today must not show up when looking at an earlier day.
          where: {
            deletedAt: null,
            assigneeJira: { in: aliases },
            status: { contains: "Progress", mode: "insensitive" },
            OR: [{ statusChangedAt: null }, { statusChangedAt: { lt: end } }],
          },
          select: { jiraKey: true },
          take: 20,
        })
      : [],
    hasJira
      ? prisma.issueTransitionEvent.findMany({
          where: { assigneeJira: { in: aliases }, occurredAt: { gte: start, lt: end } },
          select: { jiraKey: true },
          take: 30,
        })
      : [],
    commentAuthors.length > 0
      ? prisma.commentCache.findMany({
          where: { author: { in: commentAuthors }, createdAt: { gte: start, lt: end } },
          select: { jiraKey: true, body: true },
          take: 30,
        })
      : [],
    hasJira
      ? prisma.branchIssueLink.findMany({
          where: {
            linkState: "confirmed",
            issue: { assigneeJira: { in: aliases } },
            branch: {
              OR: [
                { lastCommitAt: { gte: start, lt: end } },
                { prUpdatedAt: { gte: start, lt: end } },
              ],
            },
          },
          select: { jiraKey: true, branch: { select: { prTitle: true } } },
          take: 30,
        })
      : [],
    prisma.worklog.findMany({
      where: { userId, workDate, deletedAt: null },
      select: { jiraKey: true, timeSpentSeconds: true },
    }),
    prisma.sprintCommonIssue.findMany({
      where: { active: true },
      select: { jiraKey: true },
      take: 30,
    }),
    prisma.leaveDay.findUnique({ where: { userId_date: { userId, date: workDate } } }),
  ]);

  const activities = new Map<string, SuggestionActivity>();
  const touch = (jiraKey: string, source: SuggestionSource) => {
    const key = jiraKey.toUpperCase();
    const current = activities.get(key) ?? { jiraKey: key, sources: [], commits: [], prTitles: [], comments: [] };
    if (!current.sources.includes(source)) current.sources.push(source);
    activities.set(key, current);
    return current;
  };
  for (const row of inProgress) touch(row.jiraKey, "in_progress");
  for (const row of transitions) touch(row.jiraKey, "transition");
  for (const row of comments) touch(row.jiraKey, "comment").comments.push(row.body);
  for (const row of branchLinks) {
    const activity = touch(row.jiraKey, "pull_request");
    if (row.branch?.prTitle) activity.prTitles.push(row.branch.prTitle);
  }
  const loggedByKey = new Map<string, number>();
  for (const row of dayLogs) {
    touch(row.jiraKey, "logged");
    loggedByKey.set(row.jiraKey, (loggedByKey.get(row.jiraKey) ?? 0) + row.timeSpentSeconds);
  }
  for (const row of common) touch(row.jiraKey, "sprint_common");

  // Commits: only for tasks the user actually works on, not shared sprint issues.
  const names = commitAuthorNames({ aliases, displayName: user?.displayName, email: user?.email });
  const commitKeys = [...activities.values()]
    .filter((activity) => activity.sources.some((source) => source !== "sprint_common"))
    .map((activity) => activity.jiraKey)
    .slice(0, COMMIT_LOOKUP_LIMIT);
  const commitLists = hasJira ? await mapLimit(commitKeys, COMMIT_CONCURRENCY, (key) => fetchIssueCommits(key)) : [];
  commitKeys.forEach((key, index) => {
    const own = (commitLists[index] ?? []).filter(
      (commit) => commit.at >= start && commit.at < end && isOwnCommit(commit.author, names)
    );
    if (own.length === 0) return;
    const activity = touch(key, "commit");
    activity.commits.push(...own.map((commit) => ({ at: commit.at, message: commit.message })));
  });

  const keys = [...activities.keys()];
  const [issues, mine] = await Promise.all([
    prisma.issueCache.findMany({
      where: { jiraKey: { in: keys } },
      select: {
        jiraKey: true,
        summary: true,
        status: true,
        statusCategory: true,
        originalEstimateSeconds: true,
        remainingEstimateSeconds: true,
        timeSpent: true,
        points: true,
      },
    }),
    prisma.worklog.groupBy({
      by: ["jiraKey"],
      where: { userId, jiraKey: { in: keys }, deletedAt: null },
      _sum: { timeSpentSeconds: true },
    }),
  ]);
  const issueByKey = new Map(issues.map((issue) => [issue.jiraKey, issue]));
  const mineByKey = new Map(mine.map((row) => [row.jiraKey, row._sum.timeSpentSeconds ?? 0]));

  const onLeave = isFullLeave(leave);
  const { minSeconds, targetSeconds } = dayTargets(leave);
  const loggedSeconds = dayLogs.reduce((sum, row) => sum + row.timeSpentSeconds, 0);
  const budgetSeconds = onLeave ? 0 : Math.max(0, targetSeconds - loggedSeconds);

  const weights = [...activities.values()].map((activity) => ({
    jiraKey: activity.jiraKey,
    // Done issues and shared sprint issues get no automatic hours.
    weight: issueByKey.get(activity.jiraKey)?.statusCategory === "done" ? 0 : activityWeight(activity),
  }));
  const split = splitHours(weights, budgetSeconds);

  const items: SuggestionItem[] = [...activities.values()].map((activity) => {
    const issue = issueByKey.get(activity.jiraKey);
    const suggestedSeconds = split.get(activity.jiraKey) ?? 0;
    return {
      jiraKey: activity.jiraKey,
      summary: issue?.summary ?? "",
      status: issue?.status ?? "",
      statusCategory: issue?.statusCategory ?? "unknown",
      sources: activity.sources,
      sourceLabels: activity.sources.map((source) => SOURCE_LABELS[source]),
      estimate: {
        originalSeconds: issue?.originalEstimateSeconds ?? null,
        remainingSeconds: issue?.remainingEstimateSeconds ?? null,
        spentSeconds: issue?.timeSpent ?? null,
        mineSeconds: mineByKey.get(activity.jiraKey) ?? 0,
        points: issue?.points ?? null,
      },
      loggedOnDaySeconds: loggedByKey.get(activity.jiraKey) ?? 0,
      suggestedSeconds,
      suggestedTimeSpent: secondsToJiraDuration(suggestedSeconds),
      suggestedComment: draftDescription(activity),
      commits: [...activity.commits]
        .sort((a, b) => a.at.getTime() - b.at.getTime())
        .slice(0, 10)
        .map((commit) => ({ at: commit.at.toISOString(), message: commit.message.split(/\r?\n/)[0] ?? "" })),
    };
  });

  const rank = (item: SuggestionItem) =>
    item.suggestedSeconds > 0 ? 0 : item.sources.includes("logged") ? 1 : item.sources.includes("sprint_common") ? 3 : 2;
  items.sort((a, b) => rank(a) - rank(b) || b.suggestedSeconds - a.suggestedSeconds || a.jiraKey.localeCompare(b.jiraKey));

  const payload: SuggestionsPayload = {
    workDate,
    allowedDates,
    loggedSeconds,
    targetSeconds,
    minSeconds,
    budgetSeconds,
    onLeave,
    leave: leaveKind(leave),
    leaveOffSeconds: leaveOffSeconds(leave),
    items,
  };
  const order = new Map(items.map((item, index) => [item.jiraKey, index]));
  const sortedActivities = [...activities.values()].sort(
    (a, b) => (order.get(a.jiraKey) ?? 0) - (order.get(b.jiraKey) ?? 0)
  );
  return { payload, activities: sortedActivities };
}
