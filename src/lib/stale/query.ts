import { prisma } from "@/lib/prisma";
import { listActiveProjects } from "@/lib/jira/project-catalog";
import { jiraUsernameAliases } from "@/lib/user-creds";
import { resolveAllowedProjects, resolveScopedProjects } from "./params";
import { computeStaleInsights } from "./calculator";
import type {
  StaleApiResponse,
  StaleIssueRecord,
  StaleQueryParams,
} from "./types";

/**
 * Fetch active, non-done, non-deleted issues for the given project scope.
 */
export async function fetchStaleIssues(projects: string[]): Promise<StaleIssueRecord[]> {
  const where = {
    deletedAt: null as null,
    projectKey: { in: projects },
    statusCategory: { not: "done" },
  };

  const issues = await prisma.issueCache.findMany({
    where,
    omit: { raw: true, description: true },
    orderBy: { updatedAt: "desc" },
    take: 2000,
  });

  return issues as unknown as StaleIssueRecord[];
}

/**
 * Descriptions are omitted from the bulk fetch to keep it light. The
 * standardization check only runs on the viewer's own issues, so load those,
 * with the AI's suggested points to offer when the estimate is missing.
 */
async function attachOwnDescriptions(issues: StaleIssueRecord[], aliases: string[]): Promise<void> {
  const lowered = new Set(aliases.map((alias) => alias.toLowerCase()));
  if (lowered.size === 0) return;
  const mine = issues.filter((issue) => lowered.has((issue.assigneeJira ?? "").toLowerCase()));
  if (mine.length === 0) return;
  const rows = await prisma.issueCache.findMany({
    where: { jiraKey: { in: mine.map((issue) => issue.jiraKey) } },
    select: { jiraKey: true, description: true, aiScore: { select: { points: true } } },
  });
  const byKey = new Map(rows.map((row) => [row.jiraKey, row]));
  for (const issue of mine) {
    const row = byKey.get(issue.jiraKey);
    issue.description = row?.description ?? null;
    issue.aiPoints = row?.aiScore?.points ?? null;
  }
}

export interface StaleUserContext {
  id: string;
  jiraUsername?: string | null;
}

/**
 * Execute the stale query for an authenticated user and parsed query parameters.
 */
export async function executeStaleQuery(
  user: StaleUserContext,
  params: StaleQueryParams,
  now?: Date,
): Promise<StaleApiResponse> {
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { boardProjects: true, jiraUsername: true },
  });

  const myUsername = dbUser?.jiraUsername || user.jiraUsername || null;
  const myAliases = jiraUsernameAliases(myUsername);

  const activeCatalog = await listActiveProjects();
  const activeCatalogKeys = new Set(activeCatalog.map((p) => p.key));

  const allowedProjects = resolveAllowedProjects(
    dbUser?.boardProjects ?? [],
    activeCatalog,
  );

  const scopedProjects = resolveScopedProjects(
    params,
    allowedProjects,
    activeCatalogKeys,
  );

  const issues = await fetchStaleIssues(scopedProjects);
  await attachOwnDescriptions(issues, myAliases);

  return computeStaleInsights(issues, {
    allowedProjects,
    params,
    myUsername,
    myAliases,
    now,
  });
}

/**
 * Executes the stale query and serializes the result to exact JSON shape (Dates as ISO strings).
 * Used by both Route Handler and Server Component prefetching.
 */
export async function getStaleData(
  user: StaleUserContext,
  params: StaleQueryParams,
  now?: Date,
): Promise<StaleApiResponse> {
  const data = await executeStaleQuery(user, params, now);
  return JSON.parse(JSON.stringify(data)) as StaleApiResponse;
}

