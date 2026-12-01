import { describe, it, expect, vi, beforeEach } from "vitest";
import { runPollPrComments, isPrCandidate, PR_COMMENT_REPO_CONCURRENCY } from "./poll-pr-comments";
import { prisma } from "@/lib/prisma";
import { bitbucket, type BbPullRequest, type BbPrActivity } from "@/lib/bitbucket/client";
import { notifyPrComment } from "@/lib/bitbucket/notify-pr-comment";
import * as guardModule from "../guard";
import type { IntegrationCursor } from "@prisma/client";

const cursorRow = (cursor: string) =>
  ({
    id: "cur-1",
    integration: "bitbucket",
    scope: "pr-comments:EPM/easy_pos",
    cursor,
    lastStartedAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    stats: null,
    activeRunToken: null,
    activeRunStartedAt: null,
    activeRunExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }) satisfies IntegrationCursor;

vi.mock("@/lib/prisma", () => ({
  prisma: {
    integrationCursor: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  },
}));

vi.mock("@/lib/bitbucket/client", () => ({
  bitbucket: {
    repos: vi.fn(),
    allRepos: vi.fn(),
    listPullRequests: vi.fn(),
    listOpenPullRequests: vi.fn(),
    listPullRequestActivities: vi.fn(),
  },
  getSystemBitbucketCreds: vi.fn().mockResolvedValue({ user: "sys-user", token: "sys-token" }),
  isBitbucketPermissionError: vi.fn().mockReturnValue(false),
}));

vi.mock("@/lib/bitbucket/notify-pr-comment", () => ({
  notifyPrComment: vi.fn().mockResolvedValue({ notifiedCount: 1, targetUserIds: ["user-1"] }),
}));

describe("isPrCandidate", () => {
  it("includes OPEN pull requests", () => {
    expect(isPrCandidate({ id: 1, state: "OPEN" } as BbPullRequest)).toBe(true);
  });

  it("includes a pull request without a state", () => {
    expect(isPrCandidate({ id: 2 } as BbPullRequest)).toBe(true);
  });

  it.each(["MERGED", "DECLINED"])("ignores %s pull requests, even recent ones by a registered user", (state) => {
    const pr = {
      id: 3,
      state,
      author: { user: { name: "anhnk_mb" } },
      title: "fix EPM-3291",
      updatedDate: Date.now() - 1000,
    } as unknown as BbPullRequest;
    expect(isPrCandidate(pr)).toBe(false);
  });
});

describe("runPollPrComments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(guardModule, "hasBitbucketConfig").mockReturnValue(true);
  });

  it("skips notifications on initial run and sets baseline cursor", async () => {
    vi.mocked(bitbucket.allRepos).mockResolvedValue(["EPM/easy_pos"]);
    vi.mocked(prisma.integrationCursor.findUnique).mockResolvedValue(null);
    const mockPr = { id: 10, title: "Test PR", state: "OPEN", fromRef: { branch: "feat/1" } } satisfies BbPullRequest;
    vi.mocked(bitbucket.listOpenPullRequests).mockResolvedValue([mockPr]);
    vi.mocked(bitbucket.listPullRequestActivities).mockResolvedValue([
      {
        id: 100,
        action: "COMMENTED",
        comment: {
          id: 501,
          text: "Old existing comment",
          createdDate: 10000,
          author: { name: "someone" },
        },
      } satisfies BbPrActivity,
    ]);

    const result = await runPollPrComments();

    expect(result.ok).toBe(true);
    expect(notifyPrComment).not.toHaveBeenCalled(); // No notifications on initial run
    expect(prisma.integrationCursor.upsert).toHaveBeenCalledWith({
      where: { integration_scope: { integration: "bitbucket", scope: "pr-comments:EPM/easy_pos" } },
      create: expect.objectContaining({ cursor: "10000" }),
      update: expect.objectContaining({ cursor: "10000" }),
    });
  });

  it("notifies for comments newer than the existing cursor on an OPEN PR", async () => {
    const now = Date.now();
    vi.mocked(bitbucket.allRepos).mockResolvedValue(["EPM/easy_pos"]);
    vi.mocked(prisma.integrationCursor.findUnique).mockResolvedValue(cursorRow(String(now - 5000)));

    const openPr = {
      id: 21,
      title: "fix EPM-3291",
      state: "OPEN",
      author: { user: { name: "anhnk_mb" } },
      updatedDate: now - 500,
      fromRef: { branch: "feat/payment" },
    } as unknown as BbPullRequest;

    vi.mocked(bitbucket.listOpenPullRequests).mockResolvedValue([openPr]);
    vi.mocked(bitbucket.listPullRequestActivities).mockResolvedValue([
      {
        id: 101,
        action: "COMMENTED",
        comment: {
          id: 352967,
          text: ".",
          createdDate: now - 1000,
          author: { name: "duclm" },
        },
      } satisfies BbPrActivity,
    ]);

    const result = await runPollPrComments();

    expect(result.ok).toBe(true);
    expect(notifyPrComment).toHaveBeenCalledTimes(1);
    expect(notifyPrComment).toHaveBeenCalledWith({
      repo: "EPM/easy_pos",
      pr: expect.objectContaining({ id: 21 }),
      comment: expect.objectContaining({ id: 352967, text: "." }),
      thread: { isReply: false, participants: [{ name: "duclm" }] },
    });

    expect(prisma.integrationCursor.upsert).toHaveBeenCalledWith({
      where: { integration_scope: { integration: "bitbucket", scope: "pr-comments:EPM/easy_pos" } },
      create: expect.objectContaining({ cursor: String(now - 1000) }),
      update: expect.objectContaining({ cursor: String(now - 1000) }),
    });
  });

  it("only asks Bitbucket for open PRs and never reads the activity of a closed one", async () => {
    const now = Date.now();
    vi.mocked(bitbucket.allRepos).mockResolvedValue(["EPM/easy_pos"]);
    vi.mocked(prisma.integrationCursor.findUnique).mockResolvedValue(cursorRow(String(now - 5000)));
    // A closed PR that slipped into the list must still be ignored.
    vi.mocked(bitbucket.listOpenPullRequests).mockResolvedValue([
      { id: 30, state: "MERGED", author: { user: { name: "anhnk_mb" } }, updatedDate: now - 100 } as unknown as BbPullRequest,
    ]);

    const result = await runPollPrComments();

    expect(result.ok).toBe(true);
    expect(bitbucket.listPullRequests).not.toHaveBeenCalled();
    expect(bitbucket.listPullRequestActivities).not.toHaveBeenCalled();
    expect(notifyPrComment).not.toHaveBeenCalled();
    expect(result.stats).toMatchObject({ checkedPrs: 0 });
  });

  it("scans several repos at once, never more than the concurrency limit", async () => {
    const repos = Array.from({ length: 10 }, (_, i) => `EPM/repo-${i}`);
    vi.mocked(bitbucket.allRepos).mockResolvedValue(repos);
    vi.mocked(prisma.integrationCursor.findUnique).mockResolvedValue(null);

    let running = 0;
    let peak = 0;
    vi.mocked(bitbucket.listOpenPullRequests).mockImplementation(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return [];
    });

    const result = await runPollPrComments();

    expect(result.ok).toBe(true);
    expect(result.stats).toMatchObject({ checkedRepos: 10 });
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(PR_COMMENT_REPO_CONCURRENCY);
    expect(prisma.integrationCursor.upsert).toHaveBeenCalledTimes(10);
  });

  it("keeps scanning the other repos when one repo fails", async () => {
    vi.mocked(bitbucket.allRepos).mockResolvedValue(["EPM/broken", "EPM/fine-1", "EPM/fine-2"]);
    vi.mocked(prisma.integrationCursor.findUnique).mockResolvedValue(null);
    vi.mocked(bitbucket.listOpenPullRequests).mockImplementation(async (repo: string) => {
      if (repo === "EPM/broken") throw new Error("Connection reset by peer");
      return [];
    });

    const result = await runPollPrComments();

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(["EPM/broken: Connection reset by peer"]);
    expect(result.stats).toMatchObject({ checkedRepos: 3 });
    expect(prisma.integrationCursor.upsert).toHaveBeenCalledTimes(2);
  });
});
