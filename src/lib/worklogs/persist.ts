import { prisma } from "@/lib/prisma";
import { jiraUsernameAliases } from "@/lib/user-creds";
import type { MappedWorklog } from "./map";

/** Jira author alias -> app user id, for every user with a linked Jira account. */
export async function loadAuthorUserMap(): Promise<Map<string, string>> {
  const users = await prisma.user.findMany({
    where: { jiraUsername: { not: null } },
    select: { id: true, jiraUsername: true },
  });
  const map = new Map<string, string>();
  for (const user of users) {
    for (const alias of jiraUsernameAliases(user.jiraUsername)) map.set(alias, user.id);
  }
  return map;
}

export async function upsertMappedWorklog(row: MappedWorklog): Promise<void> {
  await prisma.worklog.upsert({
    where: { id: row.id },
    create: {
      ...row,
      deletedAt: null,
    },
    update: {
      jiraKey: row.jiraKey,
      projectKey: row.projectKey,
      authorJira: row.authorJira,
      // A row without a resolved user must not erase the link set by the app or an earlier sync.
      ...(row.userId ? { userId: row.userId } : {}),
      startedAt: row.startedAt,
      workDate: row.workDate,
      timeSpentSeconds: row.timeSpentSeconds,
      comment: row.comment,
      createdAtJira: row.createdAtJira,
      updatedAtJira: row.updatedAtJira,
      source: row.source,
      deletedAt: null,
      syncedAt: new Date(),
    },
  });
}

export async function markWorklogsDeleted(ids: string[], deletedAt = new Date()): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await prisma.worklog.updateMany({
    where: { id: { in: ids } },
    data: { deletedAt, syncedAt: deletedAt },
  });
  return result.count;
}
