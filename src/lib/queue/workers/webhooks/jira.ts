import { prisma } from "@/lib/prisma";
import { hasJiraCredentials, jira } from "@/lib/jira/client";
import { jiraIssueFieldsForProject } from "@/lib/jira/people-fields";
import { upsertJiraCommentsWithNew, upsertJiraIssue } from "@/lib/issues/cache";
import {
  notifyWatchersOfComment,
  notifyWatchersOfIssueChange,
} from "@/lib/issues/notify-watchers";
import { normalizeStatusToGroup } from "@/lib/reports/status";
import { isJiraNotFound, markIssuesDeleted } from "@/lib/issues/deleted";
import { listSyncDisabledProjectKeys } from "@/lib/jira/project-catalog";
import { logSwallowed } from "@/lib/logger";
import { mapJiraWorklog } from "@/lib/worklogs/map";
import { loadAuthorUserMap, upsertMappedWorklog } from "@/lib/worklogs/persist";
import { maybeApplyAutoDueDate } from "@/lib/issues/apply-auto-due-date";

type JiraChangelogItem = {
  field?: string;
  from?: string;
  to?: string;
  fromString?: string;
  toString?: string;
};

type JiraWebhookPayload = {
  event?: string;
  webhookEvent?: string;
  user?: { name?: string; displayName?: string; accountId?: string };
  issue?: { key?: string; fields?: { updated?: string } };
  comment?: { id?: string };
  changelog?: { id?: string; items?: JiraChangelogItem[] };
  webHookEvent?:
    | string
    | {
        key?: string;
        author?: { name?: string; displayName?: string };
        changelog?: { items?: JiraChangelogItem[] };
      };
};

import { loadSyncPolicy, type SyncPolicy } from "@/lib/jira/sync-features";

/** Refresh a single Jira issue and its comments into the shared cache. */
async function refreshIssue(
  key: string,
  authorName?: string | null,
  policy?: SyncPolicy
): Promise<string[]> {
  const projectKey = key.split("-")[0].toUpperCase();
  const effectivePolicy = policy ?? (await loadSyncPolicy());
  const syncComments = effectivePolicy.isEnabled(projectKey, "comments");
  const shouldNotify = effectivePolicy.isEnabled(projectKey, "notifications");

  const previous = await prisma.issueCache.findUnique({ where: { jiraKey: key } });
  const issue = await jira.getIssue(
    key,
    await jiraIssueFieldsForProject(projectKey, { includeComments: syncComments })
  );
  const { applied, data: current } = await upsertJiraIssue(issue);
  if (applied && shouldNotify) {
    await notifyWatchersOfIssueChange(
      previous,
      { jiraKey: key, ...current },
      { authorName }
    ).catch((err) => {
      logSwallowed("jira_webhook_notify_issue_change", err, { key });
      return null;
    });
  }

  if (syncComments) {
    const { newComments } = await upsertJiraCommentsWithNew(
      key,
      await jira.getComments(key)
    );
    if (shouldNotify) {
      for (const comment of newComments) {
        await notifyWatchersOfComment(
          key,
          comment.author,
          comment.body,
          comment.id
        );
      }
    }
    return newComments.map((comment) => comment.id);
  }

  return [];
}

export async function handleJiraWebhook(
  payload: unknown
): Promise<Record<string, unknown>> {
  const webhook = payload as JiraWebhookPayload;
  const legacyEnvelope =
    typeof webhook.webHookEvent === "object" ? webhook.webHookEvent : undefined;
  const eventName =
    webhook.event ??
    webhook.webhookEvent ??
    (typeof webhook.webHookEvent === "string" ? webhook.webHookEvent : undefined) ??
    "";
  const key = legacyEnvelope?.key ?? webhook.issue?.key;
  const authorName =
    legacyEnvelope?.author?.name ??
    legacyEnvelope?.author?.displayName ??
    webhook.user?.name ??
    webhook.user?.displayName ??
    webhook.user?.accountId ??
    null;
  if (!key) return { skipped: true, reason: "no issue key" };
  if (!(await hasJiraCredentials())) {
    return { skipped: true, reason: "jira not configured" };
  }
  // Admin-disabled projects keep their cached data frozen, webhooks included.
  const syncDisabled = await listSyncDisabledProjectKeys();
  const projectKey = key.split("-")[0].toUpperCase();
  const isSyncDisabled = (issueKey: string) => syncDisabled.has(issueKey.split("-")[0].toUpperCase());
  if (isSyncDisabled(key)) return { skipped: true, reason: "sync_disabled" };

  const policy = await loadSyncPolicy();

  if (eventName.includes("worklog")) {
    const page = await jira.getWorklogs(key).catch((error) => {
      logSwallowed("jira_webhook_worklogs", error, { key });
      return null;
    });
    const authors = await loadAuthorUserMap();
    let saved = 0;
    for (const worklog of page?.worklogs ?? []) {
      const mapped = mapJiraWorklog(worklog, {
        jiraKey: key,
        userId: authors.get(worklog.author?.name || worklog.author?.key || "") ?? null,
        source: "webhook",
      });
      if (!mapped) continue;
      const ok = await upsertMappedWorklog(mapped).then(
        () => true,
        (error) => {
          logSwallowed("jira_webhook_worklog_upsert", error, { key, id: mapped.id });
          return false;
        }
      );
      if (ok) saved += 1;
    }
    return { worklogs: saved, key };
  }

  if (eventName === "jira:issue_deleted") {
    const deleted = await markIssuesDeleted([key]);
    return { deleted: key, rows: deleted };
  }

  if (eventName === "jira:issue_commented" || Boolean(webhook.comment?.id)) {
    if (!policy.isEnabled(projectKey, "comments")) {
      return { skipped: true, reason: "comments_sync_disabled" };
    }

    const shouldNotify = policy.isEnabled(projectKey, "notifications");
    const previous = await prisma.issueCache.findUnique({ where: { jiraKey: key } });
    const issue = await jira.getIssue(
      key,
      await jiraIssueFieldsForProject(projectKey, { includeComments: true })
    );
    const { applied, data: current } = await upsertJiraIssue(issue);
    if (applied && shouldNotify) {
      await notifyWatchersOfIssueChange(
        previous,
        { jiraKey: key, ...current },
        { authorName }
      ).catch((err) => {
        logSwallowed("jira_webhook_legacy_notify_issue_change", err, { key });
        return null;
      });
    }
    const { newComments } = await upsertJiraCommentsWithNew(
      key,
      await jira.getComments(key)
    );
    if (shouldNotify) {
      for (const comment of newComments) {
        await notifyWatchersOfComment(
          comment.jiraKey,
          comment.author,
          comment.body,
          comment.id
        ).catch((err) => {
          logSwallowed("jira_webhook_notify_comment", err, { key, commentId: comment.id });
          return null;
        });
      }
    }
    return { refreshed: key, newComments: newComments.length };
  }

  try {
    await refreshIssue(key, authorName, policy);
  } catch (error) {
    if (isJiraNotFound(error)) {
      return { deleted: key, rows: await markIssuesDeleted([key]) };
    }
    throw error;
  }
  const items = legacyEnvelope?.changelog?.items ?? webhook.changelog?.items ?? [];
  const statusItem = items.find(
    (item) => (item.field ?? "").toLowerCase() === "status"
  );
  if (statusItem) {
    const fromStatus = statusItem.fromString ?? statusItem.from ?? null;
    const toStatus = statusItem.toString ?? statusItem.to ?? "";
    if (toStatus) {
      const projectKey = key.split("-")[0];
      const changelogId = webhook.changelog?.id ?? `${Date.now()}`;
      const eventKey = `${key}:status:${changelogId}:${fromStatus ?? "none"}->${toStatus}`;
      await prisma.issueTransitionEvent.upsert({
        where: { eventKey },
        create: {
          eventKey,
          jiraKey: key,
          projectKey,
          occurredAt: webhook.issue?.fields?.updated
            ? new Date(webhook.issue.fields.updated)
            : new Date(),
          fromStatus,
          toStatus,
          fromStatusGroup: fromStatus ? normalizeStatusToGroup(fromStatus) : null,
          toStatusGroup: normalizeStatusToGroup(toStatus),
          assigneeJira: authorName,
          source: "jira_webhook",
        },
        update: {},
      }).catch((err) => {
        logSwallowed("jira_webhook_transition_upsert", err, { key });
        return null;
      });
      await maybeApplyAutoDueDate(key, toStatus).catch((err) => {
        logSwallowed("jira_webhook_auto_due", err, { key });
        return false;
      });
    }
  }

  const linkItems = items.filter((item) => {
    const field = (item.field ?? "").toLowerCase();
    return field === "link" || field === "issuelinks";
  });
  const otherRefreshed: string[] = [];
  for (const item of linkItems) {
    const text = `${item.fromString ?? ""} ${item.toString ?? ""} ${item.from ?? ""} ${item.to ?? ""}`;
    const matches = text.match(/[A-Z][A-Z0-9]+-\d+/g) ?? [];
    for (const otherKey of matches) {
      if (otherKey !== key && !otherRefreshed.includes(otherKey) && !isSyncDisabled(otherKey)) {
        otherRefreshed.push(otherKey);
        await refreshIssue(otherKey).catch((err) => {
          logSwallowed("jira_webhook_linked_issue_refresh", err, { key, otherKey });
          return null;
        });
      }
    }
  }

  return { refreshed: key, otherRefreshed };
}
