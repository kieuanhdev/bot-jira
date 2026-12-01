import { prisma } from "@/lib/prisma";
import { jira } from "@/lib/jira/client";
import { workDateKey, type WorkingCalendar } from "@/lib/date/working-calendar";
import { loadWorkingCalendar } from "@/lib/worklogs/context";
import { autoDueComment, dueDateForPoints, isInProgressStatus } from "./auto-due-date";
import { logSwallowed } from "@/lib/logger";
import { loadHistoricalUpper } from "./historical-cycle-time";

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
  // Kanban teams should size Due Date from their own history (P85) once there is enough of it.
  const history = await loadHistoricalUpper(issue.projectKey, issue.points, now).catch((error) => {
    logSwallowed("auto-due-date.history", error, { jiraKey });
    return null;
  });
  const due = dueDateForPoints(workDateKey(now), issue.points, calendar ?? await loadWorkingCalendar(), history?.p85Days);
  if (!due) return false;
  await jira.updateIssue(jiraKey, { dueDate: due });
  await jira.addComment(jiraKey, autoDueComment(due, issue.points, history ?? undefined)).catch((error) => {
    logSwallowed("auto-due-date.comment", error, { jiraKey });
  });
  return true;
}
