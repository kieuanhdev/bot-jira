import { prisma } from "@/lib/prisma";
import { jira, JiraRequestError } from "@/lib/jira/client";
import type { WorkerLog } from "../guard";
import { loadAuthorUserMap, markWorklogsDeleted, upsertMappedWorklog } from "@/lib/worklogs/persist";
import { mapJiraWorklog } from "@/lib/worklogs/map";
import { isForbiddenStatus, syncWorklogFeeds, type RemoteWorklog, type WorklogFeed } from "@/lib/worklogs/sync";
import type { WorklogChangePage } from "@/lib/worklogs/sync-plan";

/** One cursor per feed so each resumes on its own; "worklogs" keeps the original row for the updated feed. */
const CURSORS: Record<WorklogFeed, { integration: "jira"; scope: string }> = {
  updated: { integration: "jira", scope: "worklogs" },
  deleted: { integration: "jira", scope: "worklogs-deleted" },
};
const CURSOR = CURSORS.updated;
const KEY_LOOKUP_CHUNK = 100;

/**
 * Resolve issue ids to keys with one JQL search per 100 ids. If Jira rejects a
 * chunk (an id was deleted or is not visible), fall back to one lookup per id
 * for that chunk only.
 */
async function resolveIssueKeys(issueIds: string[]): Promise<Record<string, string>> {
  const keys: Record<string, string> = {};
  for (let i = 0; i < issueIds.length; i += KEY_LOOKUP_CHUNK) {
    const chunk = issueIds.slice(i, i + KEY_LOOKUP_CHUNK);
    const found = await jira
      .searchKeys(`id in (${chunk.join(",")})`, chunk.length)
      .then((result) => result.issues)
      .catch(() => null);
    if (found) {
      for (const issue of found) if (issue.id && issue.key) keys[String(issue.id)] = issue.key;
      continue;
    }
    for (const issueId of chunk) {
      const issue = await jira.getIssue(issueId, "summary").catch(() => null);
      if (issue?.key) keys[issueId] = issue.key;
    }
  }
  return keys;
}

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
  const [updatedRow, deletedRow] = await Promise.all([
    prisma.integrationCursor.findUnique({ where: { integration_scope: CURSORS.updated } }),
    prisma.integrationCursor.findUnique({ where: { integration_scope: CURSORS.deleted } }),
  ]);
  const projects = await prisma.jiraProject.findMany({
    where: { active: true, syncEnabled: true },
    select: { key: true },
  });
  const knownProjectKeys = new Set(projects.map((project) => project.key.toUpperCase()));
  const users = await loadAuthorUserMap();

  try {
    const result = await syncWorklogFeeds({
      cursors: { updated: updatedRow?.cursor ?? null, deleted: deletedRow?.cursor ?? null },
      now,
      knownProjectKeys,
      userIdByAuthor: users,
      transport: {
        updatedSince: async (since) => asPage(await jira.getUpdatedWorklogs(since), since),
        deletedSince: async (since) => asPage(await jira.getDeletedWorklogs(since), since),
        list: async (ids) => asList(await jira.listWorklogsByIds(ids) as RemoteWorklog[] | { worklogs?: RemoteWorklog[] }),
        resolveKeys: resolveIssueKeys,
      },
      sink: {
        saveUpserts: async (rows) => {
          for (const row of rows) await upsertMappedWorklog(row);
        },
        saveDeleted: (ids) => markWorklogsDeleted(ids),
        saveCursor: async (feed, cursor) => {
          const scope = CURSORS[feed];
          await prisma.integrationCursor.upsert({
            where: { integration_scope: scope },
            create: { ...scope, cursor: String(cursor), lastSuccessAt: new Date() },
            update: { cursor: String(cursor), lastSuccessAt: new Date(), lastError: null },
          });
        },
      },
    });
    // caughtUp=false is normal during the first backfill: the next run continues from the saved cursors.
    return { ok: true, stats: { ...result, mode: "updated" } };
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
