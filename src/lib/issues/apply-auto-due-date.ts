import { prisma } from "@/lib/prisma";
import { jira } from "@/lib/jira/client";
import { workDateKey, type WorkingCalendar } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "@/lib/worklogs/context";
import { autoDueComment, dueDateForPoints, isInProgressStatus } from "./auto-due-date";
import { logSwallowed } from "@/lib/logger";

function autoDueEnabled(syncFeatures: unknown): boolean {
  if (!syncFeatures || typeof syncFeatures !== "object") return false;
  return (syncFeatures as { autoDueDate?: unknown }).autoDueDate === true;
}

export async function maybeApplyAutoDueDate(
  jiraKey: string,
  toStatus: string,
  now = new Date(),
  calendar?: WorkingCalendar
): Promise<boolean> {
  if (!isInProgressStatus(toStatus)) return false;
  const issue = await prisma.issueCache.findUnique({
    where: { jiraKey },
    select: { projectKey: true, dueDate: true, points: true },
  });
  if (!issue || issue.dueDate || issue.points == null) return false;
  const project = await prisma.jiraProject.findUnique({
    where: { key: issue.projectKey },
    select: { syncFeatures: true },
  });
  if (!autoDueEnabled(project?.syncFeatures)) return false;
  const due = dueDateForPoints(workDateKey(now), issue.points, calendar ?? await loadWorkingCalendar());
  if (!due) return false;
  await jira.updateIssue(jiraKey, { dueDate: due });
  await jira.addComment(jiraKey, autoDueComment(due, issue.points)).catch((error) => {
    logSwallowed("auto-due-date.comment", error, { jiraKey });
  });
  return true;
}
