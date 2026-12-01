import { jira } from "@/lib/jira/client";
import { fetchJiraDevStatusDetail } from "@/lib/jira/dev-status";
import { logSwallowed } from "@/lib/logger";

export type IssueCommit = {
  at: Date;
  message: string;
  author: { name?: string; emailAddress?: string };
};

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { at: number; commits: IssueCommit[] }>();

/** Test hook. */
export function clearIssueCommitCache(): void {
  cache.clear();
}

/**
 * Commits Jira Dev-Status links to an issue (Bitbucket Server), cached for 10
 * minutes per issue. Errors resolve to an empty list: commits only improve the
 * suggestions, they never block the form.
 */
export async function fetchIssueCommits(jiraKey: string, now = Date.now()): Promise<IssueCommit[]> {
  const hit = cache.get(jiraKey);
  if (hit && now - hit.at < TTL_MS) return hit.commits;

  let commits: IssueCommit[] = [];
  try {
    const issue = await jira.getIssue(jiraKey, "id");
    if (issue?.id) {
      const detail = await fetchJiraDevStatusDetail(String(issue.id), undefined, 8000);
      for (const repo of detail.repositories ?? []) {
        for (const commit of repo.commits ?? []) {
          const at = commit.authorTimestamp ? new Date(commit.authorTimestamp) : null;
          if (!at || Number.isNaN(at.getTime()) || commit.merge) continue;
          commits.push({ at, message: commit.message ?? "", author: commit.author ?? {} });
        }
      }
    }
  } catch (error) {
    logSwallowed("worklog.fetch_issue_commits", error, { jiraKey });
    commits = [];
  }

  if (cache.size >= MAX_ENTRIES) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(jiraKey, { at: now, commits });
  return commits;
}

/** Run `task` over `items` with at most `limit` in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}
