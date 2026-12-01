import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, queueMock } = vi.hoisted(() => ({
  prismaMock: {
    issueCache: { findMany: vi.fn() },
    complianceNotice: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    projectMember: { findMany: vi.fn() },
  },
  queueMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/jira/client", () => ({ jira: { addComment: vi.fn() } }));
vi.mock("@/lib/notify/morning-digest-store", () => ({ queueDigestItem: queueMock }));
vi.mock("@/lib/logger", () => ({ logSwallowed: vi.fn() }));
vi.mock("@/lib/worklogs/context", () => ({ loadWorkingCalendar: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/date/working-calendar", () => ({
  isWorkingDay: () => true,
  workDateKey: (d: Date) => d.toISOString().slice(0, 10),
}));
vi.mock("@/lib/issues/standardization", () => ({
  evaluateStandardization: () => ({ status: "incomplete", missing: ["points"] }),
  formatMissingSummary: () => "thiếu points",
}));

import { runStandardizationScan } from "./standardization-scan";

describe("standardization-scan escalation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.issueCache.findMany.mockResolvedValue([{ jiraKey: "A-1", projectKey: "A", type: "Task" }]);
    prismaMock.projectMember.findMany.mockResolvedValue([{ userId: "lead-1" }]);
    prismaMock.complianceNotice.update.mockResolvedValue({});
  });

  it("queues a lead digest item for notices older than 2 working days", async () => {
    prismaMock.complianceNotice.findUnique.mockResolvedValue({
      id: "n1",
      notifiedAt: new Date("2026-12-01T01:00:00Z"),
      escalatedAt: null,
    });
    await runStandardizationScan(new Date("2026-12-04T01:45:00Z"));
    expect(queueMock).toHaveBeenCalledWith(
      "lead-1",
      expect.objectContaining({ section: "lead", kind: "standardization", eventKey: "standardization:A-1:points" })
    );
  });

  it("does not queue for a fresh notice", async () => {
    prismaMock.complianceNotice.findUnique.mockResolvedValue({
      id: "n1",
      notifiedAt: new Date("2026-12-04T00:00:00Z"),
      escalatedAt: null,
    });
    await runStandardizationScan(new Date("2026-12-04T01:45:00Z"));
    expect(queueMock).not.toHaveBeenCalled();
  });
});
