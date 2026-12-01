import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findManyIssues: vi.fn(),
  findManyBranchInfo: vi.fn(),
  findUniqueBranchInfo: vi.fn(),
  upsertBranchInfo: vi.fn(),
  updateManyBranchInfo: vi.fn(),
  upsertCursor: vi.fn(),
  findManyCursor: vi.fn(),
  findManyBranchLinks: vi.fn(),
  getSystemBitbucketCreds: vi.fn(),
  allRepos: vi.fn(),
  branchStatus: vi.fn(),
  branchStatusIncremental: vi.fn(),
  getCommit: vi.fn(),
  loadSyncPolicy: vi.fn(),
  upsertBranchLink: vi.fn(),
  recomputePrimaryLink: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    issueCache: {
      findMany: mocks.findManyIssues,
    },
    branchInfo: {
      findMany: mocks.findManyBranchInfo,
      findUnique: mocks.findUniqueBranchInfo,
      upsert: mocks.upsertBranchInfo,
      updateMany: mocks.updateManyBranchInfo,
    },
    integrationCursor: {
      upsert: mocks.upsertCursor,
      findMany: mocks.findManyCursor,
    },
    branchIssueLink: {
      findMany: mocks.findManyBranchLinks,
    },
  },
}));

vi.mock("@/lib/bitbucket/client", () => ({
  bitbucket: {
    allRepos: mocks.allRepos,
    branchStatus: mocks.branchStatus,
    branchStatusIncremental: mocks.branchStatusIncremental,
    getCommit: mocks.getCommit,
  },
  getSystemBitbucketCreds: mocks.getSystemBitbucketCreds,
  isBitbucketPermissionError: (err: unknown) =>
    err instanceof Error && (err.message.includes("401") || err.message.includes("403")),
}));

vi.mock("@/lib/jira/sync-features", () => ({
  loadSyncPolicy: mocks.loadSyncPolicy,
}));

vi.mock("@/lib/bitbucket/branch-links", () => ({
  upsertBranchLink: mocks.upsertBranchLink,
  recomputePrimaryLink: mocks.recomputePrimaryLink,
}));

import { runCheckBranches } from "./check-branches";

describe("runCheckBranches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSystemBitbucketCreds.mockResolvedValue({ user: "bb-sys", token: "tok" });
    mocks.loadSyncPolicy.mockResolvedValue({
      disabledKeys: () => [],
    });
    mocks.findManyIssues.mockResolvedValue([
      { jiraKey: "PROJ-1" },
      { jiraKey: "PROJ-2" },
    ]);
    mocks.findManyBranchInfo.mockResolvedValue([]);
    mocks.findUniqueBranchInfo.mockResolvedValue(null);
    mocks.upsertBranchInfo.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => ({
      id: "branch-row-1",
      ...create,
    }));
    mocks.updateManyBranchInfo.mockResolvedValue({ count: 1 });
    mocks.upsertCursor.mockResolvedValue({});
    mocks.findManyCursor.mockResolvedValue([]);
    mocks.findManyBranchLinks.mockResolvedValue([]);
    mocks.upsertBranchLink.mockResolvedValue(undefined);
    mocks.recomputePrimaryLink.mockResolvedValue(undefined);
  });

  it("returns guard error when Bitbucket credentials are not configured", async () => {
    mocks.getSystemBitbucketCreds.mockResolvedValue(null);

    const res = await runCheckBranches();
    expect(res.ok).toBe(true);
    expect(res.skipped).toBe(true);
    expect(res.reason).toBe("Bitbucket not configured in env or user settings");
    expect(mocks.allRepos).not.toHaveBeenCalled();
  });

  it("syncs branches across multiple repositories and records cursor stats", async () => {
    mocks.allRepos.mockResolvedValue(["PROJ/repo-1", "PROJ/repo-2"]);
    mocks.branchStatus.mockImplementation(async (repo: string) => {
      if (repo === "PROJ/repo-1") {
        return [
          {
            branch: { name: "feature/PROJ-1-login", latestCommit: "sha-1", latestCommitDate: "2026-10-10" },
            merged: false,
          },
        ];
      }
      return [
        {
          branch: { name: "feature/PROJ-2-signup", latestCommit: "sha-2", latestCommitDate: "2026-10-10" },
          merged: true,
        },
      ];
    });

    const res = await runCheckBranches();

    expect(res.ok).toBe(true);
    expect(res.stats!.checked).toBe(2);
    expect(res.stats!.deleted).toBe(2); // 1 per repo from deleteResult.count
    expect(res.stats!.skippedUnauthorized).toBe(0);

    expect(mocks.branchStatus).toHaveBeenCalledWith("PROJ/repo-1");
    expect(mocks.branchStatus).toHaveBeenCalledWith("PROJ/repo-2");
    expect(mocks.upsertBranchInfo).toHaveBeenCalledTimes(2);

    expect(mocks.upsertCursor).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          integration_scope: { integration: "bitbucket", scope: "branches" },
        },
        update: expect.objectContaining({
          stats: expect.objectContaining({ checked: 2, deleted: 2 }),
        }),
      })
    );
  });

  it("skips unauthorized repo gracefully and continues other repos", async () => {
    mocks.allRepos.mockResolvedValue(["PROJ/repo-unauthorized", "PROJ/repo-ok"]);
    mocks.branchStatus.mockImplementation(async (repo: string) => {
      if (repo === "PROJ/repo-unauthorized") {
        throw new Error("Bitbucket branches -> 401: Unauthorized");
      }
      return [
        {
          branch: { name: "feature/PROJ-1-ok", latestCommit: "sha-3" },
          merged: false,
        },
      ];
    });

    const res = await runCheckBranches();

    expect(res.ok).toBe(true);
    expect(res.stats!.skippedUnauthorized).toBe(1);
    expect(res.stats!.checked).toBe(1);
  });

  it("records error when repo fails with unexpected error", async () => {
    mocks.allRepos.mockResolvedValue(["PROJ/repo-failing", "PROJ/repo-ok"]);
    mocks.branchStatus.mockImplementation(async (repo: string) => {
      if (repo === "PROJ/repo-failing") {
        throw new Error("Connection reset by peer");
      }
      return [];
    });

    const res = await runCheckBranches();

    expect(res.ok).toBe(false);
    expect(res.errors).toContain("PROJ/repo-failing: Connection reset by peer");
  });
  describe("incremental runs", () => {
    const recentFullSync = [{ scope: "branches-full:PROJ/repo-1", lastSuccessAt: new Date() }];

    function storedRow(overrides: Record<string, unknown> = {}) {
      return {
        id: "row-1",
        branch: "feature/PROJ-1-login",
        jiraKey: "PROJ-1",
        linkSource: "branch_name",
        linkConfidence: 100,
        linkState: "confirmed",
        suggestedJiraKey: null,
        latestCommitSha: "sha-1",
        lastCommitAt: null,
        prId: 7,
        prTitle: "PROJ-1 login",
        prUrl: "https://bb/pr/7",
        prState: "MERGED",
        prDestinationBranch: "develop",
        prUpdatedAt: new Date("2026-10-09T00:00:00Z"),
        merged: true,
        deletedAt: null,
        ...overrides,
      };
    }

    function statusFor(overrides: Record<string, unknown> = {}) {
      return {
        branch: { name: "feature/PROJ-1-login", latestCommit: "sha-1" },
        prId: 7,
        prTitle: "PROJ-1 login",
        prUrl: "https://bb/pr/7",
        prState: "MERGED",
        prDestinationBranch: "develop",
        prUpdatedAt: new Date("2026-10-09T00:00:00Z"),
        merged: true,
        ...overrides,
      };
    }

    beforeEach(() => {
      mocks.allRepos.mockResolvedValue(["PROJ/repo-1"]);
      mocks.findManyCursor.mockResolvedValue(recentFullSync);
    });

    it("reads only open PRs and hands the stored PR facts to the incremental status", async () => {
      mocks.findManyBranchInfo.mockResolvedValue([storedRow()]);
      mocks.findManyBranchLinks.mockResolvedValue([
        { branchId: "row-1", jiraKey: "PROJ-1", linkState: "confirmed", linkSource: "branch_name", linkConfidence: 95 },
      ]);
      mocks.branchStatusIncremental.mockResolvedValue([statusFor()]);

      const res = await runCheckBranches();

      expect(mocks.branchStatus).not.toHaveBeenCalled();
      const known = mocks.branchStatusIncremental.mock.calls[0][1] as Map<string, { prState: string; prId: number }>;
      expect(known.get("feature/PROJ-1-login")).toMatchObject({ prId: 7, prState: "MERGED" });
      expect(res.stats).toMatchObject({ fullSyncs: 0 });
      expect(mocks.upsertCursor).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: { integration_scope: { integration: "bitbucket", scope: "branches-full:PROJ/repo-1" } },
        })
      );
    });

    it("does not rewrite or relink a branch that has not changed, only refreshes lastSeenAt", async () => {
      mocks.findManyBranchInfo.mockResolvedValue([storedRow()]);
      mocks.findManyBranchLinks.mockResolvedValue([
        { branchId: "row-1", jiraKey: "PROJ-1", linkState: "confirmed", linkSource: "branch_name", linkConfidence: 95 },
      ]);
      mocks.branchStatusIncremental.mockResolvedValue([statusFor()]);

      const res = await runCheckBranches();

      expect(mocks.upsertBranchInfo).not.toHaveBeenCalled();
      expect(mocks.upsertBranchLink).not.toHaveBeenCalled();
      expect(mocks.recomputePrimaryLink).not.toHaveBeenCalled();
      expect(mocks.updateManyBranchInfo).toHaveBeenCalledWith({
        where: { id: { in: ["row-1"] } },
        data: { lastSeenAt: expect.any(Date), checkedAt: expect.any(Date) },
      });
      expect(res.stats).toMatchObject({ checked: 1, unchanged: 1 });
    });

    it("writes a branch whose commit changed", async () => {
      mocks.findManyBranchInfo.mockResolvedValue([storedRow()]);
      mocks.findManyBranchLinks.mockResolvedValue([
        { branchId: "row-1", jiraKey: "PROJ-1", linkState: "confirmed", linkSource: "branch_name", linkConfidence: 95 },
      ]);
      mocks.branchStatusIncremental.mockResolvedValue([
        statusFor({ branch: { name: "feature/PROJ-1-login", latestCommit: "sha-NEW" } }),
      ]);

      const res = await runCheckBranches();

      expect(mocks.upsertBranchInfo).toHaveBeenCalledTimes(1);
      expect(mocks.upsertBranchInfo.mock.calls[0][0].update).toMatchObject({ latestCommitSha: "sha-NEW" });
      expect(res.stats).toMatchObject({ unchanged: 0 });
    });

    it("links a task that an unchanged branch is still missing", async () => {
      mocks.findManyBranchInfo.mockResolvedValue([storedRow()]);
      mocks.findManyBranchLinks.mockResolvedValue([]); // the link row does not exist yet
      mocks.branchStatusIncremental.mockResolvedValue([statusFor()]);

      await runCheckBranches();

      expect(mocks.upsertBranchInfo).not.toHaveBeenCalled();
      expect(mocks.upsertBranchLink).toHaveBeenCalledWith("row-1", "PROJ-1", expect.objectContaining({ source: "branch_name" }));
      expect(mocks.recomputePrimaryLink).toHaveBeenCalledWith("row-1");
    });

    it("loads Jira-comment placeholders once per repo, not once per branch", async () => {
      mocks.findManyBranchInfo.mockResolvedValue([]);
      mocks.branchStatusIncremental.mockResolvedValue([
        statusFor({ branch: { name: "feature/PROJ-1-a", latestCommit: "a" } }),
        statusFor({ branch: { name: "feature/PROJ-2-b", latestCommit: "b" } }),
        statusFor({ branch: { name: "feature/PROJ-1-c", latestCommit: "c" } }),
      ]);
      mocks.findManyCursor.mockResolvedValue([]); // no rows and no cursor: this repo does a full read
      mocks.branchStatus.mockResolvedValue([
        statusFor({ branch: { name: "feature/PROJ-1-a", latestCommit: "a" } }),
        statusFor({ branch: { name: "feature/PROJ-2-b", latestCommit: "b" } }),
        statusFor({ branch: { name: "feature/PROJ-1-c", latestCommit: "c" } }),
      ]);

      await runCheckBranches();

      const placeholderQueries = mocks.findManyBranchInfo.mock.calls.filter(
        ([args]) => (args as { where?: { repo?: unknown } }).where?.repo !== undefined && typeof (args as { where: { repo: unknown } }).where.repo === "object"
      );
      expect(placeholderQueries).toHaveLength(1);
    });

    it("does a full read and records it when the repo was never fully read", async () => {
      mocks.findManyCursor.mockResolvedValue([]);
      mocks.findManyBranchInfo.mockResolvedValue([storedRow()]);
      mocks.branchStatus.mockResolvedValue([statusFor()]);

      const res = await runCheckBranches();

      expect(mocks.branchStatus).toHaveBeenCalledWith("PROJ/repo-1");
      expect(mocks.branchStatusIncremental).not.toHaveBeenCalled();
      expect(res.stats).toMatchObject({ fullSyncs: 1 });
      expect(mocks.upsertCursor).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { integration_scope: { integration: "bitbucket", scope: "branches-full:PROJ/repo-1" } },
        })
      );
    });

    it("does a full read again once the last one is older than the interval", async () => {
      mocks.findManyCursor.mockResolvedValue([
        { scope: "branches-full:PROJ/repo-1", lastSuccessAt: new Date(Date.now() - 7 * 3600_000) },
      ]);
      mocks.findManyBranchInfo.mockResolvedValue([storedRow()]);
      mocks.branchStatus.mockResolvedValue([statusFor()]);

      await runCheckBranches();

      expect(mocks.branchStatus).toHaveBeenCalledTimes(1);
    });
  });
});
