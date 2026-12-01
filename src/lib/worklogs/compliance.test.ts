import { describe, expect, it } from "vitest";
import { allowedLogDates, previousWorkingDay, recentWorkingDays, resolveEnforcementMode, workDateKey } from "@/lib/date/working-calendar";
import { groupActiveEntries, mapJiraWorklog } from "./map";
import { applyEnforcement, evaluateWorklogPolicy, hasBlock } from "./policy";
import { chunkIds, collectChanges, initialSince } from "./sync-plan";
import { syncWorklogFeeds, type WorklogSyncSink } from "./sync";
import type { MappedWorklog } from "./map";
import { buildLeadDigest, shouldEscalateMissingLogs, shouldSendWorklogReminder } from "./reminders";
import { isActivityStale } from "@/lib/issues/activity-stale";
import { missingBugSections } from "@/lib/issues/bug-template";
import { dueDateForPoints } from "@/lib/issues/auto-due-date";
import { fibonacciPointError } from "@/lib/issues/fibonacci";
import { agingWip, percentile } from "@/lib/reports/cycle-time";

const monday = new Date("2026-11-30T02:00:00Z"); // Monday 09:00 VN

describe("worklog calendar", () => {
  it("maps 23:30 and 00:15 onto the Vietnam work date", () => {
    expect(workDateKey(new Date("2026-11-30T16:30:00Z"))).toBe("2026-11-30");
    expect(workDateKey(new Date("2026-11-30T17:15:00Z"))).toBe("2026-12-01");
  });

  it("lets Monday log the previous Friday", () => {
    expect(previousWorkingDay("2026-11-30")).toBe("2026-11-27");
    expect(allowedLogDates(monday).previous).toBe("2026-11-27");
  });

  it("skips a holiday when finding the previous working day", () => {
    expect(previousWorkingDay("2026-11-30", { holidays: ["2026-11-27"], weekendDays: [0, 6] })).toBe("2026-11-26");
  });

  it("warns before 30 Nov 2026 and blocks after, unless overridden", () => {
    expect(resolveEnforcementMode(new Date("2026-11-29T00:00:00Z"), "")).toBe("warn");
    expect(resolveEnforcementMode(new Date("2026-11-30T00:00:00+07:00"), "")).toBe("block");
    expect(resolveEnforcementMode(new Date("2026-12-01T00:00:00Z"), "warn")).toBe("warn");
  });
});

describe("recentWorkingDays", () => {
  it("ends today on a working day and skips the weekend", () => {
    expect(recentWorkingDays("2026-12-01", 5)).toEqual([
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-30",
      "2026-12-01",
    ]);
  });

  it("starts from the last working day when the end date is a weekend or holiday", () => {
    expect(recentWorkingDays("2026-11-29", 2)).toEqual(["2026-11-26", "2026-11-27"]);
    expect(recentWorkingDays("2026-12-01", 2, { holidays: ["2026-12-01"], weekendDays: [0, 6] })).toEqual([
      "2026-11-27",
      "2026-11-30",
    ]);
  });
});

describe("worklog policy", () => {
  const base = {
    comment: "Sửa timeout đăng nhập ở màn hình chính",
    startedAt: monday,
    timeSpentSeconds: 2 * 3600,
    now: monday,
    issueKnown: true,
    isAssignee: true,
    isInProgress: true,
    statusCategory: "indeterminate",
  };

  it("only warns about a generic or empty description, and blocks a single log over 8h", () => {
    const generic = evaluateWorklogPolicy({ ...base, comment: "coding" });
    expect(generic.find((item) => item.code === "DESC_GENERIC")?.level).toBe("warn");
    expect(hasBlock(generic)).toBe(false);
    expect(hasBlock(evaluateWorklogPolicy({ ...base, comment: "" }))).toBe(false);
    const huge = evaluateWorklogPolicy({ ...base, timeSpentSeconds: 9 * 3600 });
    expect(huge.some((item) => item.code === "SINGLE_LOG_OVER_8H")).toBe(true);
  });

  it("allows exactly 8h and blocks 17:59 versus 18:01 without OT", () => {
    expect(hasBlock(evaluateWorklogPolicy({ ...base, timeSpentSeconds: 8 * 3600, alreadyLoggedSeconds: 0 }))).toBe(false);
    const before = evaluateWorklogPolicy({ ...base, startedAt: new Date("2026-11-30T10:59:00Z") });
    const after = evaluateWorklogPolicy({ ...base, startedAt: new Date("2026-11-30T11:01:00Z") });
    expect(before.some((item) => item.code === "WEEKEND_OR_AFTER_18H")).toBe(false);
    expect(after.some((item) => item.code === "WEEKEND_OR_AFTER_18H")).toBe(true);
  });

  it("downgrades blocks to warnings in warn mode", () => {
    const violations = applyEnforcement(evaluateWorklogPolicy({ ...base, comment: "" }), "warn");
    expect(hasBlock(violations)).toBe(false);
    expect(violations[0]?.level).toBe("warn");
  });

  it("lets a leader log a done issue and warns when the description repeats", () => {
    const leader = evaluateWorklogPolicy({ ...base, statusCategory: "done", isLeader: true });
    expect(leader.some((item) => item.code === "ISSUE_DONE")).toBe(false);
    const member = evaluateWorklogPolicy({ ...base, statusCategory: "done", isLeader: false });
    expect(member.some((item) => item.code === "ISSUE_DONE")).toBe(true);
    const duplicate = evaluateWorklogPolicy({
      ...base,
      sameDayComments: ["Sửa timeout đăng nhập ở màn hình chính"],
      sameDescriptionDayCount: 2,
    });
    expect(duplicate.map((item) => item.code)).toEqual(expect.arrayContaining(["DUPLICATE", "SAME_DESC_MULTI_DAY"]));
  });
});

describe("worklog sync plan", () => {
  it("backfills 60 days when no cursor is stored and pages ids by 1000", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(initialSince(now, null)).toBe(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    expect(chunkIds([1, 1, 2], 1)).toEqual([[1], [2]]);
    const collected = collectChanges([
      { values: [{ worklogId: 1, updatedTime: 10 }], since: 0, until: 10, lastPage: false },
      { values: [{ worklogId: 2, updatedTime: 20 }], since: 10, until: 20, lastPage: true },
      { values: [{ worklogId: 3, updatedTime: 30 }], since: 20, until: 30, lastPage: true },
    ]);
    expect(collected.ids).toEqual([1, 2]);
    expect(collected.cursor).toBe(20);
  });

  function memorySink() {
    const state = {
      rows: [] as MappedWorklog[],
      deleted: [] as string[],
      cursors: [] as Array<[string, number]>,
    };
    const sink: WorklogSyncSink = {
      saveUpserts: async (rows) => {
        state.rows.push(...rows);
      },
      saveDeleted: async (ids) => {
        state.deleted.push(...ids);
        return ids.length;
      },
      saveCursor: async (feed, cursor) => {
        state.cursors.push([feed, cursor]);
      },
    };
    return { state, sink };
  }

  it("drops worklogs from projects outside the catalog and keeps each feed's own cursor", async () => {
    const { state, sink } = memorySink();
    const result = await syncWorklogFeeds({
      cursors: { updated: "10", deleted: "10" },
      now: monday,
      knownProjectKeys: new Set(["POS"]),
      sink,
      transport: {
        updatedSince: async () => ({ values: [{ worklogId: 5, updatedTime: 11 }, { worklogId: 6, updatedTime: 11 }], since: 10, until: 11, lastPage: true }),
        deletedSince: async () => ({ values: [{ worklogId: 9, updatedTime: 11 }], since: 10, until: 12, lastPage: true }),
        list: async () => [
          {
            id: "5",
            issueKey: "OTHER-1",
            started: "2026-11-30T02:00:00.000+0700",
            timeSpentSeconds: 3600,
            author: { name: "an" },
          },
          {
            id: "6",
            issueId: "100",
            started: "2026-11-30T03:00:00.000+0700",
            timeSpentSeconds: 1800,
            comment: "Viết API đối soát tồn kho",
            author: { name: "an" },
          },
        ],
        resolveKeys: async () => ({ "100": "POS-12" }),
      },
    });
    expect(state.rows.map((row) => row.jiraKey)).toEqual(["POS-12"]);
    expect(state.deleted).toEqual(["9"]);
    expect(state.cursors).toEqual([["deleted", 12], ["updated", 11]]);
    expect(result).toMatchObject({ upserted: 1, deleted: 1, caughtUp: true });
  });

  it("saves each page before reading the next, so a stopped run keeps its progress", async () => {
    const { state, sink } = memorySink();
    let tick = 0;
    const result = await syncWorklogFeeds({
      cursors: { updated: "100", deleted: "100" },
      now: monday,
      sink,
      timeBudgetMs: 3,
      clock: () => tick++,
      transport: {
        updatedSince: async (since) => ({ values: [{ worklogId: since, updatedTime: since }], since, until: since + 10, lastPage: false }),
        deletedSince: async (since) => ({ values: [], since, until: 100, lastPage: true }),
        list: async (ids) => ids.map((id) => ({
          id: String(id),
          issueKey: "POS-1",
          started: "2026-11-30T03:00:00.000+0700",
          timeSpentSeconds: 600,
          author: { name: "an" },
        })),
        resolveKeys: async () => ({}),
      },
    });
    expect(result.caughtUp).toBe(false);
    expect(state.rows.map((row) => row.id)).toEqual(["100"]);
    expect(state.cursors).toEqual([["deleted", 100], ["updated", 110]]);
  });

  it("falls back to the updated cursor for the deleted feed on the first run after upgrade", async () => {
    const { state, sink } = memorySink();
    const seen: number[] = [];
    await syncWorklogFeeds({
      cursors: { updated: "500", deleted: null },
      now: monday,
      sink,
      transport: {
        updatedSince: async (since) => ({ values: [], since, until: since, lastPage: true }),
        deletedSince: async (since) => {
          seen.push(since);
          return { values: [], since, until: since, lastPage: true };
        },
        list: async () => [],
        resolveKeys: async () => ({}),
      },
    });
    expect(seen).toEqual([500]);
    expect(state.cursors).toEqual([["deleted", 500], ["updated", 500]]);
  });

  it("ignores deleted rows when grouping a day", () => {
    const groups = groupActiveEntries([
      { id: "1", jiraKey: "POS-1", seconds: 3600, comment: "a", startedAt: monday, workDate: "2026-11-30", deletedAt: null },
      { id: "2", jiraKey: "POS-1", seconds: 3600, comment: "b", startedAt: monday, workDate: "2026-11-30", deletedAt: monday },
    ]);
    expect(groups).toEqual([
      expect.objectContaining({ workDate: "2026-11-30", seconds: 3600 }),
    ]);
  });
});

describe("worklog reminders and the other standards", () => {
  it("skips a reminder on a holiday, without a token, or when already sent", () => {
    expect(shouldSendWorklogReminder({
      loggedSeconds: 0,
      isWorkingDay: false,
      remindersEnabled: true,
      hasJiraCredential: true,
      alreadySent: false,
    })).toBe(false);
    expect(shouldSendWorklogReminder({
      loggedSeconds: 0,
      isWorkingDay: true,
      remindersEnabled: true,
      hasJiraCredential: false,
      alreadySent: false,
    })).toBe(false);
    expect(shouldSendWorklogReminder({
      loggedSeconds: 4 * 3600,
      isWorkingDay: true,
      remindersEnabled: false,
      hasJiraCredential: true,
      alreadySent: false,
    })).toBe(false);
    expect(shouldEscalateMissingLogs({ consecutiveShortDays: 2, isWorkingDay: true, alreadySent: true })).toBe(false);
    expect(shouldEscalateMissingLogs({ consecutiveShortDays: 2, isWorkingDay: true, alreadySent: false })).toBe(true);
  });

  it("formats the lead digest", () => {
    const text = buildLeadDigest({
      dateLabel: "28/11",
      projectKey: "POS",
      members: [
        { name: "An", loggedSeconds: 8 * 3600, minSeconds: 7 * 3600, status: "ok" },
        { name: "Bình", loggedSeconds: 6.5 * 3600, minSeconds: 7 * 3600, status: "under" },
        { name: "Cường", loggedSeconds: 0, minSeconds: 7 * 3600, status: "missing" },
      ],
      inProgressWithoutLog: ["POS-123 (Cường)"],
      pendingOvertime: 1,
      pendingLate: 2,
    });
    expect(text).toContain("Đủ giờ: 1/3");
    expect(text).toContain("Chưa log: Cường");
    expect(text).toContain("OT chờ duyệt: 1");
  });

  it("flags a bug template, a non-fibonacci point, and two idle working days", () => {
    expect(missingBugSections({ type: "Bug", description: "App crashes", priority: "High" })).toEqual(
      expect.arrayContaining(["Severity", "Env", "Steps"])
    );
    expect(fibonacciPointError(21)).toBeTruthy();
    expect(fibonacciPointError(13)).toBeNull();
    expect(isActivityStale(new Date("2026-11-26T02:00:00Z"), monday, 2)).toBe(true);
    expect(percentile([1, 2, 3, 4, 10], 90)).toBe(10);
    expect(agingWip([1, 4, 12])["11+"]).toBe(1);
  });

  it("sets a due date from story points using working days", () => {
    expect(dueDateForPoints("2026-11-30", 1)).toBe("2026-11-30");
  });
});

describe("mapJiraWorklog", () => {
  it("keeps the author and the Vietnam work date", () => {
    const mapped = mapJiraWorklog(
      {
        id: "9",
        started: "2026-11-30T23:30:00.000+0700",
        timeSpentSeconds: 1800,
        comment: "Rà log đối soát",
        author: { name: "an" },
        created: "2026-11-30T23:40:00.000+0700",
        updated: "2026-11-30T23:40:00.000+0700",
      },
      { jiraKey: "pos-1", source: "app", userId: "u1" }
    );
    expect(mapped).toMatchObject({
      id: "9",
      jiraKey: "POS-1",
      projectKey: "POS",
      authorJira: "an",
      userId: "u1",
      workDate: "2026-11-30",
      source: "app",
    });
  });
});
