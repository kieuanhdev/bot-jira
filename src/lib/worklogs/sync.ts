import type { JiraWorklog } from "@/lib/jira/types";
import { mapJiraWorklog, type MappedWorklog } from "./map";
import {
  chunkIds,
  collectChanges,
  initialSince,
  type WorklogChangePage,
} from "./sync-plan";

export type RemoteWorklog = JiraWorklog & {
  issueId?: string;
  issueKey?: string;
};

export type WorklogSyncTransport = {
  updatedSince(since: number): Promise<WorklogChangePage>;
  deletedSince(since: number): Promise<WorklogChangePage>;
  list(ids: number[]): Promise<RemoteWorklog[]>;
  resolveKeys(issueIds: string[]): Promise<Record<string, string>>;
};

export type WorklogSyncPull = {
  upserts: MappedWorklog[];
  deletedIds: string[];
  cursor: string;
  pages: number;
};

const MAX_PAGES = 20;

async function readPages(
  read: (since: number) => Promise<WorklogChangePage>,
  since: number
): Promise<WorklogChangePage[]> {
  const pages: WorklogChangePage[] = [];
  let cursor = since;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await read(cursor);
    pages.push(page);
    cursor = page.until;
    if (page.lastPage) break;
  }
  return pages;
}

export async function pullWorklogChanges(input: {
  transport: WorklogSyncTransport;
  storedCursor: string | null;
  now?: Date;
  knownProjectKeys?: Set<string>;
  userIdByAuthor?: Map<string, string>;
}): Promise<WorklogSyncPull> {
  const now = input.now ?? new Date();
  const since = initialSince(now, input.storedCursor);
  const updatedPages = await readPages((cursor) => input.transport.updatedSince(cursor), since);
  const deletedPages = await readPages((cursor) => input.transport.deletedSince(cursor), since);
  const updated = collectChanges(updatedPages);
  const deleted = collectChanges(deletedPages);
  const chunks = chunkIds(updated.ids);
  const remote: RemoteWorklog[] = [];
  for (const ids of chunks) {
    if (ids.length === 0) continue;
    remote.push(...(await input.transport.list(ids)));
  }

  const missingIds = [
    ...new Set(
      remote
        .filter((item) => !item.issueKey && item.issueId)
        .map((item) => String(item.issueId))
    ),
  ];
  const keys = missingIds.length > 0 ? await input.transport.resolveKeys(missingIds) : {};
  const upserts: MappedWorklog[] = [];
  for (const item of remote) {
    const jiraKey = item.issueKey || (item.issueId ? keys[String(item.issueId)] : "") || "";
    const mapped = mapJiraWorklog(item, {
      jiraKey,
      userId: input.userIdByAuthor?.get(
        item.author?.name || item.author?.key || ""
      ) ?? null,
      source: "sync",
    });
    if (!mapped) continue;
    if (input.knownProjectKeys && input.knownProjectKeys.size > 0 && !input.knownProjectKeys.has(mapped.projectKey)) {
      continue;
    }
    upserts.push(mapped);
  }

  // Advance only as far as both feeds were fully read; the slower feed resumes from here next run.
  const cursor = Math.min(updated.cursor ?? since, deleted.cursor ?? since);
  return {
    upserts,
    deletedIds: deleted.ids.map(String),
    cursor: String(cursor),
    pages: updatedPages.length + deletedPages.length,
  };
}

export function isForbiddenStatus(status: number | null | undefined): boolean {
  return status === 401 || status === 403;
}
