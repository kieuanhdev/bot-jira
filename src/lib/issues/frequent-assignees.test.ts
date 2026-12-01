import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findUser: vi.fn(), groupBy: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: mocks.findUser }, issueCache: { groupBy: mocks.groupBy } },
}));

import { _clearFrequentAssigneesCache, getFrequentAssignees } from "./frequent-assignees";

describe("getFrequentAssignees", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _clearFrequentAssigneesCache();
    mocks.findUser.mockResolvedValue({ jiraUsername: "me_mb" });
  });

  it("returns [] when the user has no jira username", async () => {
    mocks.findUser.mockResolvedValue({ jiraUsername: null });
    expect(await getFrequentAssignees("u1", "PAY")).toEqual([]);
    expect(mocks.groupBy).not.toHaveBeenCalled();
  });

  it("keeps DB order and excludes the user's own aliases", async () => {
    mocks.groupBy.mockResolvedValue([
      { assigneeJira: "me" },
      { assigneeJira: "bob" },
      { assigneeJira: "alice" },
    ]);
    expect(await getFrequentAssignees("u1", "pay")).toEqual(["bob", "alice"]);
    const where = mocks.groupBy.mock.calls[0][0].where;
    expect(where.projectKey).toBe("PAY");
    expect(where.reporterJira.in).toEqual(expect.arrayContaining(["me", "me_mb"]));
  });

  it("omits the project filter when none is given", async () => {
    mocks.groupBy.mockResolvedValue([]);
    await getFrequentAssignees("u1");
    expect(mocks.groupBy.mock.calls[0][0].where).not.toHaveProperty("projectKey");
  });

  it("caches per user and project", async () => {
    mocks.groupBy.mockResolvedValue([{ assigneeJira: "bob" }]);
    await getFrequentAssignees("u1", "PAY");
    await getFrequentAssignees("u1", "PAY");
    expect(mocks.groupBy).toHaveBeenCalledTimes(1);
  });
});
