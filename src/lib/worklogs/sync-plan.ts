export type WorklogChange = {
  worklogId: number;
  updatedTime: number;
};

export type WorklogChangePage = {
  values: WorklogChange[];
  since: number;
  until: number;
  lastPage: boolean;
};

export const WORKLOG_LIST_PAGE_SIZE = 1000;
export const WORKLOG_BACKFILL_MS = 60 * 24 * 60 * 60 * 1000;

export function initialSince(now: Date, stored: string | null | undefined): number {
  const parsed = stored ? Number(stored) : NaN;
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return now.getTime() - WORKLOG_BACKFILL_MS;
}

export function nextSince(page: WorklogChangePage): number {
  return page.until;
}

export function chunkIds(ids: number[], size = WORKLOG_LIST_PAGE_SIZE): number[][] {
  const unique = [...new Set(ids)];
  const chunks: number[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }
  return chunks;
}

/** Walk updated/deleted pages until lastPage, keeping the newest cursor. */
export function collectChanges(pages: WorklogChangePage[]): {
  ids: number[];
  cursor: number | null;
} {
  const ids: number[] = [];
  let cursor: number | null = null;
  for (const page of pages) {
    for (const value of page.values) ids.push(value.worklogId);
    cursor = page.until;
    if (page.lastPage) break;
  }
  return { ids, cursor };
}
