import { TZDate } from "@date-fns/tz";
import { prisma } from "@/lib/prisma";
import { APP_TIMEZONE } from "@/lib/date";
import { isWorkingDay, previousWorkingDay, workDateKey } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "@/lib/worklogs/context";
import { formatClock, getDailyTotals } from "@/lib/worklogs/daily";
import { dayTargets, isFullLeave } from "@/lib/worklogs/policy";
import { buildLeadDigest, shouldEscalateMissingLogs, shouldSendWorklogReminder } from "@/lib/worklogs/reminders";
import { notifyUser } from "@/lib/notify";
import { digestItemExists, queueDigestItem } from "@/lib/notify/morning-digest-store";
import { loadProjectTeams, type TeamMember } from "@/lib/worklogs/team";
import { ensureJiraTokenUsable, warnExpiringJiraTokens } from "@/lib/worklogs/token-alerts";
import type { WorkerLog } from "../guard";

function inWindow(now: Date, fromHour: number, toHour: number): boolean {
  const hour = new TZDate(now, APP_TIMEZONE).getHours();
  return hour >= fromHour && hour <= toHour;
}

async function reminderUsers() {
  return prisma.user.findMany({
    where: { jiraTokenEnc: { not: null } },
    select: {
      id: true,
      displayName: true,
      jiraUsername: true,
      jiraUserEnc: true,
      jiraTokenEnc: true,
      jiraAuth: true,
      jiraVerifiedAt: true,
      preferences: { select: { disabledTypes: true } },
    },
  });
}

/**
 * Minimum seconds a user owes for each date: null on a full-day leave, the
 * half-day minimum on a half-day leave, the normal minimum otherwise.
 */
async function minimumsByDate(userIds: string[], dates: string[]): Promise<(userId: string, date: string) => number | null> {
  const leaves = await prisma.leaveDay.findMany({
    where: { userId: { in: userIds }, date: { in: dates } },
    select: { userId: true, date: true, half: true, offSeconds: true },
  });
  const byKey = new Map(leaves.map((leave) => [`${leave.userId}:${leave.date}`, leave]));
  return (userId, date) => {
    const leave = byKey.get(`${userId}:${date}`);
    if (isFullLeave(leave)) return null;
    return dayTargets(leave).minSeconds;
  };
}

export type ReminderRunOptions = {
  /** Manual admin run: ignore the time window and the working-day check. Per-day dedupe still applies. */
  force?: boolean;
};

function remindersEnabled(disabledTypes: string[] | undefined): boolean {
  return !(disabledTypes ?? []).includes("worklog");
}

export async function runWorklogReminderEod(now = new Date(), options: ReminderRunOptions = {}): Promise<WorkerLog> {
  if (!options.force && !inWindow(now, 17, 19)) return { ok: true, skipped: true, reason: "outside_reminder_window" };
  const calendar = await loadWorkingCalendar();
  const today = workDateKey(now);
  if (!options.force && !isWorkingDay(today, calendar)) return { ok: true, skipped: true, reason: "not_a_working_day" };
  let notified = 0;
  let tokenInvalid = 0;
  for (const user of await reminderUsers()) {
    const token = await ensureJiraTokenUsable(user);
    if (!token.usable) {
      if (token.alerted) tokenInvalid += 1;
      continue;
    }
    const totals = await getDailyTotals(user.id, today, today);
    const logged = totals[0]?.seconds ?? 0;
    const leave = await prisma.leaveDay.findUnique({ where: { userId_date: { userId: user.id, date: today } } });
    const eventKey = `worklog-eod:${user.id}:${today}`;
    const already = await prisma.notification.findFirst({ where: { userId: user.id, type: "worklog", eventKey } });
    if (!shouldSendWorklogReminder({
      loggedSeconds: logged,
      halfDay: Boolean(leave?.half),
      leave,
      isWorkingDay: true,
      remindersEnabled: remindersEnabled(user.preferences?.disabledTypes),
      hasJiraCredential: true,
      alreadySent: Boolean(already),
    })) continue;
    await notifyUser(user.id, {
      type: "worklog",
      severity: "warning",
      title: `Hôm nay bạn mới log ${formatClock(logged)}/8h`,
      body: "Mở form log nhanh để ghi nốt trước khi hết ngày.",
      link: "/worklog/today",
      eventKey,
    });
    notified += 1;
  }
  return { ok: true, stats: { notified, tokenInvalid } };
}

export async function runWorklogReviewMorning(now = new Date(), options: ReminderRunOptions = {}): Promise<WorkerLog> {
  if (!options.force && !inWindow(now, 9, 11)) return { ok: true, skipped: true, reason: "outside_reminder_window" };
  const calendar = await loadWorkingCalendar();
  const today = workDateKey(now);
  if (!options.force && !isWorkingDay(today, calendar)) return { ok: true, skipped: true, reason: "not_a_working_day" };
  const previous = previousWorkingDay(today, calendar);
  let reminded = 0;
  let tokenInvalid = 0;
  let tokenExpiring = 0;
  const users = await reminderUsers();
  for (const user of users) {
    const token = await ensureJiraTokenUsable(user);
    if (!token.usable) {
      if (token.alerted) tokenInvalid += 1;
      continue;
    }
    if (token.valid) tokenExpiring += await warnExpiringJiraTokens(user, now);
    const totals = await getDailyTotals(user.id, previous, previous);
    const logged = totals[0]?.seconds ?? 0;
    const leave = await prisma.leaveDay.findUnique({ where: { userId_date: { userId: user.id, date: previous } } });
    if (isFullLeave(leave)) continue;
    const eventKey = `worklog-morning:${user.id}:${previous}`;
    const already = await digestItemExists(user.id, eventKey);
    if (!shouldSendWorklogReminder({
      loggedSeconds: logged,
      halfDay: Boolean(leave?.half),
      leave,
      isWorkingDay: true,
      remindersEnabled: remindersEnabled(user.preferences?.disabledTypes),
      hasJiraCredential: true,
      alreadySent: already,
    })) continue;
    await queueDigestItem(user.id, {
      section: "self",
      kind: "worklog_missing",
      severity: "warning",
      title: `Ngày ${previous} bạn mới log ${formatClock(logged)}`,
      body: "Nhắc lần 2: bổ sung worklog cho ngày làm việc trước.",
      link: "/worklog/today",
      eventKey,
    });
    reminded += 1;
  }

  const leaders = await prisma.projectMember.findMany({
    where: { role: "leader" },
    select: { projectKey: true, userId: true },
  });
  const byProject = new Map<string, string[]>();
  for (const leader of leaders) {
    byProject.set(leader.projectKey, [...(byProject.get(leader.projectKey) ?? []), leader.userId]);
  }
  let digests = 0;
  // Teams are inferred (leaders + board members + current assignees); ProjectMember alone only holds leaders.
  const teams = byProject.size > 0 ? await loadProjectTeams([...byProject.keys()]) : [];
  for (const [projectKey, leaderIds] of byProject) {
    const members = teams.filter((member) => member.projectKey === projectKey);
    const minimumFor = await minimumsByDate(members.map((member) => member.userId), [previous]);
    const rows = [];
    for (const member of members) {
      const min = minimumFor(member.userId, previous);
      if (min === null) continue; // full-day leave: nothing owed
      const totals = await getDailyTotals(member.userId, previous, previous);
      const logged = totals[0]?.seconds ?? 0;
      rows.push({
        name: member.name,
        loggedSeconds: logged,
        minSeconds: min,
        status: logged <= 0 ? "missing" as const : logged < min ? "under" as const : "ok" as const,
      });
    }
    const open = await prisma.issueCache.findMany({
      where: { projectKey, statusCategory: "indeterminate", deletedAt: null, status: { contains: "Progress", mode: "insensitive" } },
      select: { jiraKey: true, assigneeJira: true },
      take: 50,
    });
    const loggedKeys = new Set(
      (await prisma.worklog.findMany({
        where: { projectKey, workDate: previous, deletedAt: null },
        select: { jiraKey: true },
      })).map((row) => row.jiraKey)
    );
    const flags = open.filter((issue) => !loggedKeys.has(issue.jiraKey)).map((issue) => `${issue.jiraKey} (${issue.assigneeJira ?? "chưa giao"})`);
    const [overtime, late] = await Promise.all([
      prisma.worklogRequest.count({ where: { status: "pending", kind: "overtime", jiraKey: { startsWith: `${projectKey}-` } } }),
      prisma.worklogRequest.count({ where: { status: "pending", kind: "late_log", jiraKey: { startsWith: `${projectKey}-` } } }),
    ]);
    const body = buildLeadDigest({
      dateLabel: previous.split("-").reverse().join("/"),
      projectKey,
      members: rows,
      inProgressWithoutLog: flags,
      pendingOvertime: overtime,
      pendingLate: late,
    });
    for (const leaderId of leaderIds) {
      await queueDigestItem(leaderId, {
        section: "lead",
        kind: "worklog_digest",
        severity: "info",
        title: `Worklog ${projectKey} ngày ${previous}`,
        body,
        link: `/worklog/team?date=${previous}&project=${projectKey}`,
        eventKey: `worklog-digest:${projectKey}:${leaderId}:${previous}`,
      });
      digests += 1;
    }
  }
  return { ok: true, stats: { reminded, digests, tokenInvalid, tokenExpiring } };
}

export async function runWorklogEscalate(now = new Date(), options: ReminderRunOptions = {}): Promise<WorkerLog> {
  if (!options.force && !inWindow(now, 9, 11)) return { ok: true, skipped: true, reason: "outside_reminder_window" };
  const calendar = await loadWorkingCalendar();
  const today = workDateKey(now);
  if (!options.force && !isWorkingDay(today, calendar)) return { ok: true, skipped: true, reason: "not_a_working_day" };
  const previous = previousWorkingDay(today, calendar);
  const before = previousWorkingDay(previous, calendar);
  let escalated = 0;
  const users = await reminderUsers();
  // userId -> leaders of every project the user works in (inferred teams, see loadProjectTeams).
  const leadersOf = buildLeadersByUser(await loadProjectTeams(null));
  const minimumFor = await minimumsByDate(users.map((user) => user.id), [before, previous]);
  for (const user of users) {
    const totals = await getDailyTotals(user.id, before, previous);
    const byDate = new Map(totals.map((row) => [row.workDate, row.seconds]));
    const short = [previous, before].filter((date) => {
      const min = minimumFor(user.id, date);
      return min !== null && (byDate.get(date) ?? 0) < min;
    }).length;
    const already = await prisma.worklogFlag.findUnique({
      where: { userId_workDate_kind: { userId: user.id, workDate: previous, kind: "consecutive" } },
      select: { id: true },
    });
    if (!shouldEscalateMissingLogs({ consecutiveShortDays: short, isWorkingDay: true, alreadySent: Boolean(already) })) continue;
    await prisma.worklogFlag.upsert({
      where: { userId_workDate_kind: { userId: user.id, workDate: previous, kind: "consecutive" } },
      create: { userId: user.id, workDate: previous, kind: "consecutive", detail: `${before},${previous}` },
      update: { detail: `${before},${previous}` },
    });
    const targets = [...(leadersOf.get(user.id) ?? [])];
    for (const leaderId of targets) {
      await queueDigestItem(leaderId, {
        section: "lead",
        kind: "worklog_escalate",
        severity: "danger",
        title: `${user.displayName} thiếu log 2 ngày làm việc`,
        body: `Thiếu giờ ngày ${before} và ${previous}.`,
        link: `/worklog/team?date=${previous}`,
        eventKey: `worklog-escalate:${user.id}:${leaderId}:${previous}`,
      });
    }
    escalated += 1;
  }
  return { ok: true, stats: { escalated } };
}

/** For each user, the leaders of every project they belong to, excluding themself. */
export function buildLeadersByUser(team: TeamMember[]): Map<string, Set<string>> {
  const leadersByProject = new Map<string, string[]>();
  for (const member of team) {
    if (member.role === "leader") {
      leadersByProject.set(member.projectKey, [...(leadersByProject.get(member.projectKey) ?? []), member.userId]);
    }
  }
  const result = new Map<string, Set<string>>();
  for (const member of team) {
    const set = result.get(member.userId) ?? new Set<string>();
    for (const leaderId of leadersByProject.get(member.projectKey) ?? []) {
      if (leaderId !== member.userId) set.add(leaderId);
    }
    result.set(member.userId, set);
  }
  return result;
}
