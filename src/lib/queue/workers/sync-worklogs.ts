import { prisma } from "@/lib/prisma";
import { jira, JiraRequestError } from "@/lib/jira/client";
import type { WorkerLog } from "../guard";
import { loadAuthorUserMap, markWorklogsDeleted, upsertMappedWorklog } from "@/lib/worklogs/persist";
import { mapJiraWorklog } from "@/lib/worklogs/map";
import { isForbiddenStatus, pullWorklogChanges, type RemoteWorklog } from "@/lib/worklogs/sync";
import type { WorklogChangePage } from "@/lib/worklogs/sync-plan";

const CURSOR = { integration: "jira", scope: "worklogs" } as const;

function asPage(raw: {
  values?: Array<{ worklogId: number; updatedTime: number }>;
  since?: number;
  until?: number;
  lastPage?: boolean;
}, since: number): WorklogChangePage {
  return {
    values: raw.values ?? [],
    since: raw.since ?? since,
    until: raw.until ?? since,
    lastPage: raw.lastPage !== false,
  };
}

function asList(raw: RemoteWorklog[] | { worklogs?: RemoteWorklog[] }): RemoteWorklog[] {
  return Array.isArray(raw) ? raw : raw.worklogs ?? [];
}

export async function runSyncWorklogs(now = new Date()): Promise<WorkerLog> {
  const cursorRow = await prisma.integrationCursor.findUnique({
    where: { integration_scope: CURSOR },
  });
  const projects = await prisma.jiraProject.findMany({
    where: { active: true, syncEnabled: true },
    select: { key: true },
  });
  const knownProjectKeys = new Set(projects.map((project) => project.key.toUpperCase()));
  const users = await loadAuthorUserMap();

  try {
    const pulled = await pullWorklogChanges({
      storedCursor: cursorRow?.cursor ?? null,
      now,
      knownProjectKeys,
      userIdByAuthor: users,
      transport: {
        updatedSince: async (since) => asPage(await jira.getUpdatedWorklogs(since), since),
        deletedSince: async (since) => asPage(await jira.getDeletedWorklogs(since), since),
        list: async (ids) => asList(await jira.listWorklogsByIds(ids) as RemoteWorklog[] | { worklogs?: RemoteWorklog[] }),
        resolveKeys: async (issueIds) => {
          const keys: Record<string, string> = {};
          for (const issueId of issueIds) {
            const issue = await jira.getIssue(issueId, "summary").catch(() => null);
            if (issue?.key) keys[issueId] = issue.key;
          }
          return keys;
        },
      },
    });
    for (const row of pulled.upserts) await upsertMappedWorklog(row);
    const deleted = await markWorklogsDeleted(pulled.deletedIds);
    await prisma.integrationCursor.upsert({
      where: { integration_scope: CURSOR },
      create: { ...CURSOR, cursor: pulled.cursor, lastSuccessAt: now },
      update: { cursor: pulled.cursor, lastSuccessAt: now, lastError: null },
    });
    return { ok: true, stats: { upserted: pulled.upserts.length, deleted, pages: pulled.pages, mode: "updated" } };
  } catch (error) {
    if (!(error instanceof JiraRequestError) || !isForbiddenStatus(error.status)) {
      await prisma.integrationCursor.upsert({
        where: { integration_scope: CURSOR },
        create: { ...CURSOR, lastErrorAt: now, lastError: (error as Error).message },
        update: { lastErrorAt: now, lastError: (error as Error).message },
      }).catch(() => null);
      return { ok: false, errors: [(error as Error).message] };
    }
  }

  const since = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const issues = await prisma.issueCache.findMany({
    where: {
      deletedAt: null,
      updatedAt: { gte: since },
      ...(knownProjectKeys.size > 0 ? { projectKey: { in: [...knownProjectKeys] } } : {}),
    },
    select: { jiraKey: true },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  let upserted = 0;
  for (const issue of issues) {
    const page = await jira.getWorklogs(issue.jiraKey).catch(() => null);
    for (const worklog of page?.worklogs ?? []) {
      const mapped = mapJiraWorklog(worklog, {
        jiraKey: issue.jiraKey,
        userId: users.get(worklog.author?.name || worklog.author?.key || "") ?? null,
        source: "sync",
      });
      if (!mapped) continue;
      await upsertMappedWorklog(mapped);
      upserted += 1;
    }
  }
  return { ok: true, stats: { upserted, deleted: 0, pages: issues.length, mode: "fallback" } };
}
