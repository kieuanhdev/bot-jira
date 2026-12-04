import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  inProgress: vi.fn(),
  issues: vi.fn(),
  transitions: vi.fn(),
  comments: vi.fn(),
  branchLinks: vi.fn(),
  worklogs: vi.fn(),
  groupBy: vi.fn(),
  common: vi.fn(),
  leave: vi.fn(),
  commits: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: mocks.user },
    issueCache: {
      findMany: (args: { where: { jiraKey?: unknown } }) => (args.where.jiraKey ? mocks.issues(args) : mocks.inProgress(args)),
    },
    issueTransitionEvent: { findMany: mocks.transitions },
    commentCache: { findMany: mocks.comments },
    branchIssueLink: { findMany: mocks.branchLinks },
    worklog: { findMany: mocks.worklogs, groupBy: mocks.groupBy },
    sprintCommonIssue: { findMany: mocks.common },
    leaveDay: { findUnique: mocks.leave },
  },
}));
vi.mock("./context", () => ({
  loadWorkingCalendar: async () => ({ holidays: [], weekendDays: [0, 6] }),
}));
vi.mock("./commits", () => ({
  fetchIssueCommits: mocks.commits,
  mapLimit: async <T, R>(items: T[], _limit: number, task: (item: T) => Promise<R>) => Promise.all(items.map(task)),
}));

import { buildWorklogSuggestions } from "./suggestions";

// Tuesday 1 Dec 2026, 17:00 Vietnam time.
const now = new Date("2026-12-01T17:00:00+07:00");
const at = (time: string, day = "2026-12-01") => new Date(`${day}T${time}:00+07:00`);

describe("buildWorklogSuggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user.mockResolvedValue({ jiraUsername: "anhnk", displayName: "Nguyễn Kiều Anh", email: "anh@example.com" });
    mocks.inProgress.mockResolvedValue([{ jiraKey: "POS-1" }]);
    mocks.transitions.mockResolvedValue([{ jiraKey: "POS-2" }]);
    mocks.comments.mockResolvedValue([]);
    mocks.branchLinks.mockResolvedValue([]);
    mocks.worklogs.mockResolvedValue([{ jiraKey: "POS-3", timeSpentSeconds: 3600 }]);
    mocks.groupBy.mockResolvedValue([{ jiraKey: "POS-1", _sum: { timeSpentSeconds: 7200 } }]);
    mocks.common.mockResolvedValue([{ jiraKey: "POS-9" }]);
    mocks.leave.mockResolvedValue(null);
    mocks.issues.mockResolvedValue([
      { jiraKey: "POS-1", summary: "Đối soát tồn kho", status: "In Progress", statusCategory: "indeterminate", originalEstimateSeconds: 28800, remainingEstimateSeconds: 10800, timeSpent: 18000 },
      { jiraKey: "POS-2", summary: "Sửa báo cáo", status: "In Review", statusCategory: "indeterminate", originalEstimateSeconds: null, remainingEstimateSeconds: null, timeSpent: null },
      { jiraKey: "POS-3", summary: "Họp", status: "Done", statusCategory: "done", originalEstimateSeconds: null, remainingEstimateSeconds: null, timeSpent: 3600 },
      { jiraKey: "POS-9", summary: "Họp sprint", status: "To Do", statusCategory: "new", originalEstimateSeconds: null, remainingEstimateSeconds: null, timeSpent: null },
    ]);
    mocks.commits.mockImplementation(async (key: string) =>
      key === "POS-1"
        ? [
            { at: at("09:00"), message: "POS-1 add reconciliation endpoint", author: { name: "anhnk" } },
            { at: at("14:00"), message: "POS-1 validate payload", author: { name: "Nguyen Kieu Anh" } },
            { at: at("15:00"), message: "POS-1 teammate work", author: { name: "binhlv" } },
            { at: at("10:00", "2026-11-30"), message: "POS-1 yesterday", author: { name: "anhnk" } },
          ]
        : []
    );
  });

  it("only counts In Progress tasks that started by the end of the viewed day", async () => {
    await buildWorklogSuggestions("u1", "2026-11-30", now);
    const where = mocks.inProgress.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      { statusChangedAt: null },
      { statusChangedAt: { lt: new Date("2026-11-30T17:00:00.000Z") } },
    ]);
  });

  it("keeps only the user's commits from that day and drafts lines with estimates", async () => {
    const result = await buildWorklogSuggestions("u1", null, now);
    expect(result.workDate).toBe("2026-12-01");
    expect(result.loggedSeconds).toBe(3600);
    expect(result.budgetSeconds).toBe(7 * 3600);

    const pos1 = result.items.find((item) => item.jiraKey === "POS-1");
    expect(pos1?.sources).toEqual(["in_progress", "commit"]);
    expect(pos1?.commits.map((commit) => commit.message)).toEqual([
      "POS-1 add reconciliation endpoint",
      "POS-1 validate payload",
    ]);
    expect(pos1?.suggestedComment).toBe("add reconciliation endpoint; validate payload");
    expect(pos1?.estimate).toEqual({ originalSeconds: 28800, remainingSeconds: 10800, spentSeconds: 18000, mineSeconds: 7200, points: null });

    const total = result.items.reduce((sum, item) => sum + item.suggestedSeconds, 0);
    expect(total).toBe(7 * 3600);
    expect(pos1!.suggestedSeconds).toBeGreaterThan(result.items.find((item) => item.jiraKey === "POS-2")!.suggestedSeconds);
    // Done issue and shared sprint issue get no automatic hours; commits are not fetched for the sprint issue.
    expect(result.items.find((item) => item.jiraKey === "POS-3")?.suggestedSeconds).toBe(0);
    expect(result.items.find((item) => item.jiraKey === "POS-9")?.suggestedSeconds).toBe(0);
    expect(mocks.commits).not.toHaveBeenCalledWith("POS-9");
  });

  it("accepts the previous working day and ignores dates outside the allowed two", async () => {
    expect((await buildWorklogSuggestions("u1", "2026-11-30", now)).workDate).toBe("2026-11-30");
    expect((await buildWorklogSuggestions("u1", "2026-11-20", now)).workDate).toBe("2026-12-01");
  });

  it("suggests no hours on a full-day leave", async () => {
    mocks.leave.mockResolvedValue({ half: false });
    const result = await buildWorklogSuggestions("u1", null, now);
    expect(result.onLeave).toBe(true);
    expect(result.leave).toBe("full");
    expect(result.leaveOffSeconds).toBe(8 * 3600);
    expect(result.items.every((item) => item.suggestedSeconds === 0)).toBe(true);
  });

  it("reduces target and budget for early leave", async () => {
    mocks.leave.mockResolvedValue({ half: true, offSeconds: 2 * 3600 });
    const result = await buildWorklogSuggestions("u1", null, now);
    expect(result.onLeave).toBe(false);
    expect(result.leave).toBe("early");
    expect(result.leaveOffSeconds).toBe(2 * 3600);
    expect(result.targetSeconds).toBe(6 * 3600);
    expect(result.minSeconds).toBe(5.25 * 3600);
    // 1h already logged on POS-3, so 5h remaining for the 6h target.
    expect(result.budgetSeconds).toBe(5 * 3600);
  });
});
