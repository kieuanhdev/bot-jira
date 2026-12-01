import { describe, expect, it, vi } from "vitest";
import { buildQueueDefinitions, JOB_NAMES } from "./job-names";
import { buildScheduleDefinitions, formatCronSchedule, getJobSchedules, pollCron, registerSchedules } from "./schedules";

describe("queue registry contract", () => {
  it("keeps the complete ordered job catalog and queue options", () => {
    expect(buildQueueDefinitions({
      jiraSyncExpireSeconds: 900,
      jiraHeartbeatSeconds: 30,
    })).toEqual([
      { name: "poll-jira-dispatch", createOptions: { policy: "singleton" }, updateOptions: { notify: true, expireInSeconds: 60 } },
      { name: "poll-jira-project", createOptions: { policy: "stately" }, updateOptions: { notify: true, expireInSeconds: 900, heartbeatSeconds: 30 } },
      { name: "poll-jira", createOptions: { policy: "singleton" }, updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "poll-watched-issues", createOptions: { policy: "singleton" }, updateOptions: { notify: true, expireInSeconds: 30 } },
      { name: "refresh-board-membership", updateOptions: { notify: true, expireInSeconds: 180 } },
      { name: "check-branches", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "sync-dev-status", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "parse-comment-branches", updateOptions: { notify: true, expireInSeconds: 120 } },
      { name: "poll-pr-comments", updateOptions: { notify: true, expireInSeconds: 900 } },
      { name: "ai-score", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "ai-type-check", updateOptions: { notify: true, expireInSeconds: 600 } },
      { name: "sentry-import", updateOptions: { notify: true, expireInSeconds: 120 } },
      { name: "stale-detect", updateOptions: { notify: true, expireInSeconds: 1800 } },
      { name: "bulk-op", updateOptions: { notify: true, expireInSeconds: 3600 } },
      { name: "process-webhook", updateOptions: { notify: true, expireInSeconds: 120 } },
      { name: "deliver-notifications", updateOptions: { notify: true, expireInSeconds: 60 } },
      { name: "health-alert", updateOptions: { notify: true, expireInSeconds: 60 } },
      { name: "capture-project-report-snapshots", updateOptions: { notify: true, expireInSeconds: 1800 } },
      { name: "detect-people-fields", updateOptions: { notify: true, expireInSeconds: 1800 } },
      { name: "reconcile-deleted-issues", updateOptions: { notify: true, expireInSeconds: 900 } },
      { name: "notify-unmerged-prs", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "sync-worklogs", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "worklog-reminder-eod", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "worklog-review-morning", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "worklog-escalate", updateOptions: { notify: true, expireInSeconds: 180 } },
      { name: "morning-digest", updateOptions: { notify: true, expireInSeconds: 300 } },
      { name: "standardization-scan", updateOptions: { notify: true, expireInSeconds: 600 } },
      { name: "prune-retention", updateOptions: { notify: true, expireInSeconds: 1800 } },
    ]);
    expect(JOB_NAMES).toHaveLength(28);
  });
});

describe("queue expiry vs schedule expiry", () => {
  // A run started by hand (admin Run, manual refresh) uses the queue's expiry, so it
  // must be at least as long as the one the scheduled run is given.
  it("never expires a manual run sooner than the scheduled run of the same job", () => {
    const queueExpiry = new Map(
      buildQueueDefinitions({ jiraSyncExpireSeconds: 900, jiraHeartbeatSeconds: 30 }).map((q) => [
        q.name,
        q.updateOptions.expireInSeconds,
      ])
    );
    for (const schedule of buildScheduleDefinitions(5 * 60_000)) {
      expect(
        queueExpiry.get(schedule.name),
        `${schedule.name}: queue expiry is shorter than its scheduled expiry`
      ).toBeGreaterThanOrEqual(schedule.options.expireInSeconds ?? 0);
    }
  });
});

describe("queue schedule contract", () => {
  it("keeps cron, singleton, expiry, and retry options unchanged", () => {
    expect(buildScheduleDefinitions(5 * 60_000)).toEqual([
      { name: "poll-jira-dispatch", cron: "*/5 * * * *", options: { singletonSeconds: 55, expireInSeconds: 60, retryLimit: 2, retryDelay: 5 } },
      { name: "check-branches", cron: "*/5 * * * *", options: { singletonSeconds: 240, expireInSeconds: 300, retryLimit: 2, retryDelay: 30 } },
      { name: "sync-dev-status", cron: "*/5 * * * *", options: { singletonSeconds: 240, expireInSeconds: 300, retryLimit: 1, retryDelay: 30 } },
      { name: "parse-comment-branches", cron: "*/5 * * * *", options: { singletonSeconds: 240, expireInSeconds: 120, retryLimit: 2, retryDelay: 30 } },
      { name: "poll-pr-comments", cron: "*/15 * * * *", options: { singletonSeconds: 840, expireInSeconds: 900, retryLimit: 1, retryDelay: 30 } },
      { name: "ai-score", cron: "*/10 * * * *", options: { singletonSeconds: 540, expireInSeconds: 300, retryLimit: 2, retryDelay: 30 } },
      { name: "ai-type-check", cron: "*/30 * * * *", options: { singletonSeconds: 1500, expireInSeconds: 600, retryLimit: 1, retryDelay: 60 } },
      { name: "sentry-import", cron: "*/5 * * * *", options: { singletonSeconds: 240, expireInSeconds: 120, retryLimit: 3, retryDelay: 30, retryBackoff: true } },
      { name: "stale-detect", cron: "30 8 * * 1-5", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 1800, retryLimit: 2, retryDelay: 60 } },
      { name: "deliver-notifications", cron: "* * * * *", options: { singletonSeconds: 55, expireInSeconds: 60, retryLimit: 3, retryDelay: 15, retryBackoff: true } },
      { name: "health-alert", cron: "* * * * *", options: { singletonSeconds: 55, expireInSeconds: 60, retryLimit: 2, retryDelay: 10 } },
      { name: "capture-project-report-snapshots", cron: "15 0 * * *", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 1800, retryLimit: 2, retryDelay: 60 } },
      { name: "detect-people-fields", cron: "30 1 * * *", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 1800, retryLimit: 2, retryDelay: 60 } },
      { name: "reconcile-deleted-issues", cron: "*/20 * * * *", options: { singletonSeconds: 1140, expireInSeconds: 900, retryLimit: 1, retryDelay: 60 } },
      { name: "notify-unmerged-prs", cron: "20 17 * * 1-5", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 300, retryLimit: 2, retryDelay: 60 } },
      { name: "sync-worklogs", cron: "*/10 * * * *", options: { singletonSeconds: 540, expireInSeconds: 300, retryLimit: 1, retryDelay: 30 } },
      { name: "worklog-reminder-eod", cron: "30 17 * * 1-5", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 300, retryLimit: 1, retryDelay: 60 } },
      { name: "worklog-review-morning", cron: "30 9 * * 1-5", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 300, retryLimit: 1, retryDelay: 60 } },
      { name: "worklog-escalate", cron: "35 9 * * 1-5", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 180, retryLimit: 1, retryDelay: 60 } },
      { name: "morning-digest", cron: "40 9 * * 1-5", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 300, retryLimit: 1, retryDelay: 60 } },
      { name: "standardization-scan", cron: "45 8 * * 1-5", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 600, retryLimit: 1, retryDelay: 60 } },
      { name: "prune-retention", cron: "10 3 * * *", options: { tz: "Asia/Ho_Chi_Minh", singletonSeconds: 3600, expireInSeconds: 1800, retryLimit: 1, retryDelay: 300 } },
    ]);
  });

  it("preserves the bounded Jira poll cron conversion", () => {
    expect(pollCron(1)).toBe("* * * * *");
    expect(pollCron(90_000)).toBe("*/2 * * * *");
    expect(pollCron(90 * 60_000)).toBe("*/59 * * * *");
  });

  it("still registers every schedule when legacy unscheduling fails", async () => {
    const boss = {
      unschedule: vi.fn().mockRejectedValue(new Error("legacy schedule missing")),
      schedule: vi.fn().mockResolvedValue(undefined),
    };

    await registerSchedules(boss, 5 * 60_000);

    expect(boss.unschedule).toHaveBeenCalledWith("poll-jira");
    expect(boss.schedule).toHaveBeenCalledTimes(22);
    expect(boss.schedule).toHaveBeenNthCalledWith(
      1,
      "poll-jira-dispatch",
      "*/5 * * * *",
      null,
      { singletonSeconds: 55, expireInSeconds: 60, retryLimit: 2, retryDelay: 5 }
    );
  });

  it("formats cron expressions into readable Vietnamese text", () => {
    expect(formatCronSchedule("* * * * *")).toBe("Mỗi phút");
    expect(formatCronSchedule("*/5 * * * *")).toBe("5 phút/lần");
    expect(formatCronSchedule("*/20 * * * *")).toBe("20 phút/lần");
    expect(formatCronSchedule("15 0 * * *")).toBe("Hằng ngày 00:15");
    expect(formatCronSchedule("30 1 * * *")).toBe("Hằng ngày 01:30");
    expect(formatCronSchedule("20 17 * * *")).toBe("Hằng ngày 17:20");
    expect(formatCronSchedule("30 8 * * 1-5")).toBe("T2-T6 08:30");
  });

  it("generates schedule map including event-based jobs", () => {
    const map = getJobSchedules(60_000);
    expect(map["poll-jira-dispatch"]).toEqual({ cron: "* * * * *", label: "Mỗi phút" });
    expect(map["check-branches"]).toEqual({ cron: "*/5 * * * *", label: "5 phút/lần" });
    expect(map["notify-unmerged-prs"]).toEqual({ cron: "20 17 * * 1-5", label: "T2-T6 17:20" });
    expect(map["poll-watched-issues"]).toEqual({ cron: "", label: "Theo sự kiện" });
    expect(map["process-webhook"]).toEqual({ cron: "", label: "Theo sự kiện" });
  });
});
