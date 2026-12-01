import type { JiraWorklog } from "@/lib/jira/types";
import { mapJiraWorklog, type MappedWorklog } from "./map";
import { chunkIds, initialSince, type WorklogChangePage } from "./sync-plan";

export type RemoteWorklog = JiraWorklog & {
  issueId?: string;
  issueKey?: string;
};

export type WorklogSyncTransport = {
  updatedSince(since: number): Promise<WorklogChangePage>;
  deletedSince(since: number): Promise<WorklogChangePage>;
  list(ids: number[]): Promise<RemoteWorklog[]>;
  /** Issue id -> issue key. Ids Jira cannot return (deleted, no permission) are left out. */
  resolveKeys(issueIds: string[]): Promise<Record<string, string>>;
};

export type WorklogFeed = "updated" | "deleted";

export type WorklogSyncSink = {
  saveUpserts(rows: MappedWorklog[]): Promise<void>;
  saveDeleted(ids: string[]): Promise<number>;
  saveCursor(feed: WorklogFeed, cursor: number): Promise<void>;
};

export type WorklogSyncResult = {
  upserted: number;
  deleted: number;
  pages: number;
  /** False when the time budget or page cap ran out; the next run resumes from the saved cursors. */
  caughtUp: boolean;
};

export const MAX_PAGES_PER_RUN = 50;
/** Stop starting new pages after this long, well inside the job's 300 s expiry. */
export const DEFAULT_TIME_BUDGET_MS = 200_000;

/**
 * Walk Jira's deleted and updated worklog feeds page by page. Each page is
 * written and its cursor saved before the next one is read, so a run that
 * stops early (time budget, page cap, crash) keeps everything done so far and
 * the next run continues from there instead of restarting the backfill.
 */
export async function syncWorklogFeeds(input: {
  transport: WorklogSyncTransport;
  sink: WorklogSyncSink;
  cursors: { updated: string | null; deleted: string | null };
  now?: Date;
  knownProjectKeys?: Set<string>;
  userIdByAuthor?: Map<string, string>;
  timeBudgetMs?: number;
  clock?: () => number;
}): Promise<WorklogSyncResult> {
  const now = input.now ?? new Date();
  const clock = input.clock ?? Date.now;
  const deadline = clock() + (input.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS);
  const result: WorklogSyncResult = { upserted: 0, deleted: 0, pages: 0, caughtUp: true };
  const outOfBudget = () => result.pages >= MAX_PAGES_PER_RUN || clock() >= deadline;

  // Deletions are cheap (ids only), so they go first and never starve behind a long backfill.
  let cursor = initialSince(now, input.cursors.deleted ?? input.cursors.updated);
  for (;;) {
    if (outOfBudget()) {
      result.caughtUp = false;
      return result;
    }
    const page = await input.transport.deletedSince(cursor);
    result.pages += 1;
    result.deleted += await input.sink.saveDeleted(page.values.map((value) => String(value.worklogId)));
    cursor = page.until;
    await input.sink.saveCursor("deleted", cursor);
    if (page.lastPage) break;
  }

  cursor = initialSince(now, input.cursors.updated);
  for (;;) {
    if (outOfBudget()) {
      result.caughtUp = false;
      return result;
    }
    const page = await input.transport.updatedSince(cursor);
    result.pages += 1;
    const rows = await loadPage(page, input);
    if (rows.length > 0) await input.sink.saveUpserts(rows);
    result.upserted += rows.length;
    cursor = page.until;
    await input.sink.saveCursor("updated", cursor);
    if (page.lastPage) break;
  }
  return result;
}

async function loadPage(
  page: WorklogChangePage,
  input: {
    transport: WorklogSyncTransport;
    knownProjectKeys?: Set<string>;
    userIdByAuthor?: Map<string, string>;
  }
): Promise<MappedWorklog[]> {
  const remote: RemoteWorklog[] = [];
  for (const ids of chunkIds(page.values.map((value) => value.worklogId))) {
    if (ids.length > 0) remote.push(...(await input.transport.list(ids)));
  }

  const missingIds = [
    ...new Set(remote.filter((item) => !item.issueKey && item.issueId).map((item) => String(item.issueId))),
  ];
  const keys = missingIds.length > 0 ? await input.transport.resolveKeys(missingIds) : {};

  const rows: MappedWorklog[] = [];
  for (const item of remote) {
    const jiraKey = item.issueKey || (item.issueId ? keys[String(item.issueId)] : "") || "";
    const mapped = mapJiraWorklog(item, {
      jiraKey,
      userId: input.userIdByAuthor?.get(item.author?.name || item.author?.key || "") ?? null,
      source: "sync",
    });
    if (!mapped) continue;
    if (input.knownProjectKeys && input.knownProjectKeys.size > 0 && !input.knownProjectKeys.has(mapped.projectKey)) {
      continue;
    }
    rows.push(mapped);
  }
  return rows;
}

export function isForbiddenStatus(status: number | null | undefined): boolean {
  return status === 401 || status === 403;
}
