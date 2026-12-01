import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, queueMock } = vi.hoisted(() => ({
  prismaMock: {
    issueCache: { findMany: vi.fn() },
    commentCache: { findFirst: vi.fn() },
    worklog: { findFirst: vi.fn() },
    issueTransitionEvent: { findFirst: vi.fn() },
    complianceNotice: { findUnique: vi.fn(), create: vi.fn() },
    projectMember: { findMany: vi.fn() },
  },
  queueMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/notify/morning-digest-store", () => ({ queueDigestItem: queueMock }));
vi.mock("@/lib/worklogs/context", () => ({ loadWorkingCalendar: vi.fn().mockResolvedValue({ holidays: new Set(), workdays: new Set() }) }));
vi.mock("@/lib/date/working-calendar", () => ({ isWorkingDay: () => true, workDateKey: () => "2026-12-04" }));
vi.mock("@/lib/issues/activity-stale", () => ({ isActivityStale: () => true, latestActivity: () => null }));

import { runActivityStaleScan } from "./activity-stale";

describe("activity-stale scan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.issueCache.findMany.mockResolvedValue([
      { jiraKey: "A-1", projectKey: "A", assigneeJira: "x", summary: "Do thing" },
    ]);
    prismaMock.commentCache.findFirst.mockResolvedValue(null);
    prismaMock.worklog.findFirst.mockResolvedValue(null);
    prismaMock.issueTransitionEvent.findFirst.mockResolvedValue(null);
    prismaMock.complianceNotice.findUnique.mockResolvedValue(null);
    prismaMock.complianceNotice.create.mockResolvedValue({});
    prismaMock.projectMember.findMany.mockResolvedValue([{ userId: "lead-1" }, { userId: "lead-2" }]);
  });

  it("queues one lead digest item per leader instead of notifying directly", async () => {
    await runActivityStaleScan(new Date("2026-12-04T01:30:00Z"));
    expect(queueMock).toHaveBeenCalledTimes(2);
    expect(queueMock).toHaveBeenCalledWith(
      "lead-1",
      expect.objectContaining({ section: "lead", kind: "activity_stale", eventKey: "activity-stale:A-1" })
    );
  });

  it("does not queue when the notice already exists", async () => {
    prismaMock.complianceNotice.findUnique.mockResolvedValue({ id: "n" });
    await runActivityStaleScan(new Date("2026-12-04T01:30:00Z"));
    expect(queueMock).not.toHaveBeenCalled();
  });
});
