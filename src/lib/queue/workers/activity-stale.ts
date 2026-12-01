import { prisma } from "@/lib/prisma";
import { isActivityStale, latestActivity } from "@/lib/issues/activity-stale";
import { loadWorkingCalendar } from "@/lib/worklogs/context";
import { isWorkingDay, workDateKey } from "@/lib/date/working-calendar";
import { queueDigestItem } from "@/lib/notify/morning-digest-store";
import type { WorkerLog } from "../guard";

export async function runActivityStaleScan(now = new Date()): Promise<WorkerLog> {
  const calendar = await loadWorkingCalendar();
  if (!isWorkingDay(workDateKey(now), calendar)) {
    return { ok: true, skipped: true, reason: "not_a_working_day" };
  }
  const issues = await prisma.issueCache.findMany({
    where: { deletedAt: null, statusCategory: "indeterminate" },
    select: { jiraKey: true, projectKey: true, assigneeJira: true, summary: true },
    take: 300,
  });
  let flagged = 0;
  for (const issue of issues) {
    const [comment, worklog, transition] = await Promise.all([
      prisma.commentCache.findFirst({
        where: { jiraKey: issue.jiraKey },
        orderBy: { updatedAt: "desc" },
        select: { updatedAt: true, createdAt: true },
      }),
      prisma.worklog.findFirst({
        where: { jiraKey: issue.jiraKey, deletedAt: null },
        orderBy: { startedAt: "desc" },
        select: { startedAt: true },
      }),
      prisma.issueTransitionEvent.findFirst({
        where: { jiraKey: issue.jiraKey },
        orderBy: { occurredAt: "desc" },
        select: { occurredAt: true },
      }),
    ]);
    const last = latestActivity([
      comment?.updatedAt ?? comment?.createdAt,
      worklog?.startedAt,
      transition?.occurredAt,
    ]);
    if (!isActivityStale(last, now, 2, calendar)) continue;
    const fingerprint = "inactive-2d";
    const notice = await prisma.complianceNotice.findUnique({
      where: { kind_jiraKey_fingerprint: { kind: "activity_stale", jiraKey: issue.jiraKey, fingerprint } },
    });
    if (notice) continue;
    await prisma.complianceNotice.create({
      data: { kind: "activity_stale", jiraKey: issue.jiraKey, fingerprint },
    });
    const leaders = await prisma.projectMember.findMany({
      where: { projectKey: issue.projectKey, role: "leader" },
      select: { userId: true },
    });
    for (const leader of leaders) {
      await queueDigestItem(leader.userId, {
        section: "lead",
        kind: "activity_stale",
        severity: "warning",
        title: `${issue.jiraKey} không có hoạt động 2 ngày làm việc`,
        body: issue.summary,
        link: `/issue/${issue.jiraKey}`,
        eventKey: `activity-stale:${issue.jiraKey}`,
      });
    }
    flagged += 1;
  }
  return { ok: true, stats: { flagged, scanned: issues.length } };
}
