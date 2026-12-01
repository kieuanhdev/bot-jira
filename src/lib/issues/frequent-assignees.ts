import { prisma } from "@/lib/prisma";
import { jiraUsernameAliases } from "@/lib/user-creds";

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: string[] }>();

export function _clearFrequentAssigneesCache(): void {
  cache.clear();
}

/**
 * People this user most often assigns tasks to, most frequent first.
 *
 * Approximation: tasks the user reported (created) are grouped by assignee.
 * The user's own aliases are excluded (the pickers already offer "assign to me").
 */
export async function getFrequentAssignees(
  userId: string,
  projectKey?: string | null,
  limit = 10
): Promise<string[]> {
  const project = projectKey?.trim().toUpperCase() || "";
  const cacheKey = `${userId}:${project}:${limit}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { jiraUsername: true },
  });
  const aliases = jiraUsernameAliases(user?.jiraUsername);
  if (aliases.length === 0) return [];

  const own = new Set(aliases.map((a) => a.toLowerCase()));
  const rows = await prisma.issueCache.groupBy({
    by: ["assigneeJira"],
    where: {
      deletedAt: null,
      reporterJira: { in: aliases },
      assigneeJira: { not: null },
      ...(project ? { projectKey: project } : {}),
    },
    _count: { _all: true },
    orderBy: { _count: { assigneeJira: "desc" } },
    // Over-fetch a little so excluding the user's own aliases still fills `limit`.
    take: limit + aliases.length,
  });

  const value = rows
    .map((row) => row.assigneeJira)
    .filter((name): name is string => Boolean(name) && !own.has(name!.toLowerCase()))
    .slice(0, limit);

  if (cache.size > 200) cache.clear();
  cache.set(cacheKey, { at: Date.now(), value });
  return value;
}
