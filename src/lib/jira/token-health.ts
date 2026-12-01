import { jiraWith, JiraRequestError, type JiraAuth } from "./client";
import { logSwallowed } from "@/lib/logger";

/**
 * "invalid" only when Jira rejects the credential (401/403). Network errors,
 * timeouts, 429 and 5xx are "unknown" so a Jira outage never looks like a
 * dead token.
 */
export type JiraTokenValidity = "valid" | "invalid" | "unknown";

export async function checkJiraTokenValidity(auth: JiraAuth): Promise<JiraTokenValidity> {
  try {
    await jiraWith(auth).me();
    return "valid";
  } catch (error) {
    if (error instanceof JiraRequestError && (error.status === 401 || error.status === 403)) {
      return "invalid";
    }
    return "unknown";
  }
}

export type ExpiringJiraToken = { id: string; name: string; expiringAt: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Personal access tokens of the user that expire within `withinDays` (after
 * `now`), soonest first. Jira does not say which token made the request, so
 * every expiring token is returned. Any failure (Jira without the PAT API,
 * basic auth, network) yields an empty list.
 */
export async function listExpiringJiraTokens(
  auth: JiraAuth,
  now: Date,
  withinDays = 7
): Promise<ExpiringJiraToken[]> {
  if (auth.authMode !== "Bearer") return [];
  let tokens: unknown;
  try {
    tokens = await jiraWith(auth).listPersonalAccessTokens();
  } catch (error) {
    logSwallowed("jira.listPersonalAccessTokens", error);
    return [];
  }
  if (!Array.isArray(tokens)) return [];

  const until = now.getTime() + withinDays * DAY_MS;
  const expiring: ExpiringJiraToken[] = [];
  for (const token of tokens as Array<Record<string, unknown>>) {
    if (!token || typeof token.expiringAt !== "string") continue;
    const expiringAt = new Date(token.expiringAt);
    const time = expiringAt.getTime();
    if (Number.isNaN(time) || time <= now.getTime() || time > until) continue;
    expiring.push({
      id: String(token.id ?? ""),
      name: typeof token.name === "string" && token.name.trim() ? token.name.trim() : "(không tên)",
      expiringAt,
    });
  }
  return expiring.toSorted((a, b) => a.expiringAt.getTime() - b.expiringAt.getTime());
}
