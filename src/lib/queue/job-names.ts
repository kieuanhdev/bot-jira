import type { Queue, UpdateQueueOptions } from "pg-boss";

export const JOB_NAMES = [
  "poll-jira-dispatch",
  "poll-jira-project",
  "poll-jira",
  "poll-watched-issues",
  "refresh-board-membership",
  "check-branches",
  "sync-dev-status",
  "parse-comment-branches",
  "poll-pr-comments",
  "ai-score",
  "ai-type-check",
  "sentry-import",
  "stale-detect",
  "bulk-op",
  "process-webhook",
  "deliver-notifications",
  "health-alert",
  "capture-project-report-snapshots",
  "detect-people-fields",
  "reconcile-deleted-issues",
  "notify-unmerged-prs",
  "sync-worklogs",
  "worklog-reminder-eod",
  "worklog-review-morning",
  "worklog-escalate",
  "morning-digest",
  "standardization-scan",
  "prune-retention",
] as const;

export type JobName = (typeof JOB_NAMES)[number];

export type QueueDefinition = {
  name: JobName;
  createOptions?: Omit<Queue, "name">;
  updateOptions: UpdateQueueOptions;
};

export const QUEUE_EXPIRE_SECONDS: Record<JobName, number | "jira-sync"> = {
  "poll-jira-dispatch": 60,
  "poll-jira-project": "jira-sync",
  "poll-jira": 300,
  "poll-watched-issues": 30,
  "refresh-board-membership": 180,
  "check-branches": 300,
  "sync-dev-status": 300,
  "parse-comment-branches": 120,
  "poll-pr-comments": 900,
  "ai-score": 300,
  "ai-type-check": 600,
  "sentry-import": 120,
  "stale-detect": 1800,
  "bulk-op": 3600,
  "process-webhook": 120,
  "deliver-notifications": 60,
  "health-alert": 60,
  "capture-project-report-snapshots": 1800,
  "detect-people-fields": 1800,
  "reconcile-deleted-issues": 900,
  "notify-unmerged-prs": 300,
  "sync-worklogs": 300,
  "worklog-reminder-eod": 300,
  "worklog-review-morning": 300,
  "worklog-escalate": 180,
  "morning-digest": 300,
  "standardization-scan": 600,
  "prune-retention": 1800,
};

export function getJobExpireSeconds(scope: string, defaultSeconds = 300): number {
  if (scope.startsWith("poll-jira-project")) {
    return 900;
  }
  if (scope.startsWith("refresh-board-membership")) {
    return 180;
  }
  const val = QUEUE_EXPIRE_SECONDS[scope as JobName];
  if (typeof val === "number") return val;
  if (val === "jira-sync") return 900;
  return defaultSeconds;
}

const QUEUE_POLICIES: Partial<Record<JobName, Queue["policy"]>> = {
  "poll-jira-dispatch": "singleton",
  "poll-jira-project": "stately",
  "poll-jira": "singleton",
  "poll-watched-issues": "singleton",
};

export function buildQueueDefinitions(options: {
  jiraSyncExpireSeconds: number;
  jiraHeartbeatSeconds: number;
}): QueueDefinition[] {
  return JOB_NAMES.map((name) => {
    const policy = QUEUE_POLICIES[name];
    const configuredExpire = QUEUE_EXPIRE_SECONDS[name];
    const expireInSeconds = configuredExpire === "jira-sync"
      ? options.jiraSyncExpireSeconds
      : configuredExpire;

    return {
      name,
      ...(policy ? { createOptions: { policy } } : {}),
      updateOptions: {
        notify: true,
        expireInSeconds,
        ...(name === "poll-jira-project" && options.jiraHeartbeatSeconds
          ? { heartbeatSeconds: options.jiraHeartbeatSeconds }
          : {}),
      },
    };
  });
}
