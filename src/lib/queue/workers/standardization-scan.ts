import { prisma } from "@/lib/prisma";
import { jira } from "@/lib/jira/client";
import { addDaysToKey } from "@/lib/date";
import { isWorkingDay, workDateKey, type WorkingCalendar } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "@/lib/worklogs/context";
import { evaluateStandardization, formatMissingSummary } from "@/lib/issues/standardization";
import { queueDigestItem } from "@/lib/notify/morning-digest-store";
import { logSwallowed } from "@/lib/logger";
import type { WorkerLog } from "../guard";

const COMMENT_CAP = 40;

function workingDaysBetween(from: string, to: string, calendar: WorkingCalendar): number {
  let count = 0;
  let cursor = addDaysToKey(from, 1);
  while (cursor <= to) {
    if (isWorkingDay(cursor, calendar)) count += 1;
    cursor = addDaysToKey(cursor, 1);
  }
  return count;
}

export async function runStandardizationScan(now = new Date()): Promise<WorkerLog> {
  const calendar = await loadWorkingCalendar();
  const today = workDateKey(now);
  if (!isWorkingDay(today, calendar)) return { ok: true, skipped: true, reason: "not_a_working_day" };
  const issues = await prisma.issueCache.findMany({
    where: { deletedAt: null, statusCategory: { not: "done" } },
    select: {
      jiraKey: true,
      projectKey: true,
      assigneeJira: true,
      points: true,
      originalEstimateSeconds: true,
      timeSpent: true,
      fixVersionIds: true,
      fixVersionNames: true,
      dueDate: true,
      labels: true,
      type: true,
      description: true,
    },
    take: 500,
    orderBy: { updatedAt: "desc" },
  });
  let commented = 0;
  let escalated = 0;
  for (const issue of issues) {
    const result = evaluateStandardization({ ...issue, issueType: issue.type });
    if (result.status !== "incomplete") continue;
    const fingerprint = result.missing.slice().sort().join(",");
    const existing = await prisma.complianceNotice.findUnique({
      where: { kind_jiraKey_fingerprint: { kind: "standardization", jiraKey: issue.jiraKey, fingerprint } },
    });
    if (!existing && commented < COMMENT_CAP) {
      const body = `Chuẩn hoá Jira: ${formatMissingSummary(result.missing)}.`;
      await jira.addComment(issue.jiraKey, body).catch((error) => {
        logSwallowed("standardization-scan.comment", error, { key: issue.jiraKey });
      });
      await prisma.complianceNotice.create({
        data: { kind: "standardization", jiraKey: issue.jiraKey, fingerprint },
      });
      commented += 1;
      continue;
    }
    if (!existing || existing.escalatedAt) continue;
    const age = workingDaysBetween(workDateKey(existing.notifiedAt), today, calendar);
    if (age < 2) continue;
    const leaders = await prisma.projectMember.findMany({
      where: { projectKey: issue.projectKey, role: "leader" },
      select: { userId: true },
    });
    for (const leader of leaders) {
      await queueDigestItem(leader.userId, {
        section: "lead",
        kind: "standardization",
        severity: "warning",
        title: `${issue.jiraKey} chưa đạt chuẩn sau 2 ngày làm việc`,
        body: formatMissingSummary(result.missing),
        link: `/issue/${issue.jiraKey}`,
        eventKey: `standardization:${issue.jiraKey}:${fingerprint}`,
      });
    }
    await prisma.complianceNotice.update({
      where: { id: existing.id },
      data: { escalatedAt: now },
    });
    escalated += 1;
  }
  return { ok: true, stats: { scanned: issues.length, commented, escalated } };
}
