import { describe, expect, it } from "vitest";
import {
  FULL_SYNC_INTERVAL_MS,
  chunk,
  isBranchRowUnchanged,
  isFullSyncDue,
  knownPrFrom,
  linkWriteNeeded,
} from "./branch-sync";

const now = new Date("2026-12-01T10:00:00Z");

describe("isFullSyncDue", () => {
  it("is due when the repo has never been fully read", () => {
    expect(isFullSyncDue({ lastFullSyncAt: null, hasLiveRows: true, now })).toBe(true);
  });

  it("is due when the repo has no stored branches to reuse", () => {
    expect(isFullSyncDue({ lastFullSyncAt: now, hasLiveRows: false, now })).toBe(true);
  });

  it("is not due right after a full read", () => {
    expect(isFullSyncDue({ lastFullSyncAt: new Date(now.getTime() - 60_000), hasLiveRows: true, now })).toBe(false);
  });

  it("is due once the interval has passed", () => {
    const last = new Date(now.getTime() - FULL_SYNC_INTERVAL_MS);
    expect(isFullSyncDue({ lastFullSyncAt: last, hasLiveRows: true, now })).toBe(true);
  });
});

const stored = {
  latestCommitSha: "sha-1",
  lastCommitAt: new Date("2026-11-30T00:00:00Z"),
  prId: 7,
  prTitle: "PROJ-1 login",
  prUrl: "http://bb/pr/7",
  prState: "OPEN",
  prDestinationBranch: "develop",
  prUpdatedAt: new Date("2026-11-30T01:00:00Z"),
  merged: false,
  jiraKey: "PROJ-1",
  linkSource: "branch_name",
  linkConfidence: 100,
  linkState: "confirmed",
  suggestedJiraKey: null,
  deletedAt: null,
};
const next = { ...stored, lastCommitAt: new Date("2026-11-30T00:00:00Z") };

describe("isBranchRowUnchanged", () => {
  it("is true when every stored field matches", () => {
    expect(isBranchRowUnchanged(stored, next)).toBe(true);
  });

  it("ignores the commit date when Bitbucket gave none", () => {
    expect(isBranchRowUnchanged(stored, { ...next, lastCommitAt: undefined })).toBe(true);
  });

  it("is false for a new row or a row that was soft-deleted", () => {
    expect(isBranchRowUnchanged(undefined, next)).toBe(false);
    expect(isBranchRowUnchanged({ ...stored, deletedAt: now }, next)).toBe(false);
  });

  it.each([
    ["latestCommitSha", "sha-2"],
    ["prState", "MERGED"],
    ["merged", true],
    ["prTitle", "renamed"],
    ["jiraKey", "PROJ-2"],
    ["linkState", "suggested"],
    ["suggestedJiraKey", "PROJ-9"],
    ["lastCommitAt", new Date("2026-12-01T00:00:00Z")],
    ["prUpdatedAt", new Date("2026-12-01T00:00:00Z")],
  ])("is false when %s changed", (field, value) => {
    expect(isBranchRowUnchanged(stored, { ...next, [field]: value })).toBe(false);
  });
});

describe("linkWriteNeeded", () => {
  const candidate = { source: "branch_name", confidence: 95 };

  it("needs a write when the pair has no link yet", () => {
    expect(linkWriteNeeded(undefined, candidate)).toBe(true);
  });

  it("leaves a rejected or unlinked pair alone", () => {
    expect(linkWriteNeeded({ linkState: "rejected", linkSource: "manual", linkConfidence: 0 }, candidate)).toBe(false);
    expect(linkWriteNeeded({ linkState: "manual_unlinked", linkSource: "manual", linkConfidence: 0 }, candidate)).toBe(false);
  });

  it("never replaces a manual or explicit link", () => {
    expect(linkWriteNeeded({ linkState: "confirmed", linkSource: "manual", linkConfidence: 100 }, candidate)).toBe(false);
    expect(linkWriteNeeded({ linkState: "confirmed", linkSource: "explicit", linkConfidence: 100 }, candidate)).toBe(false);
  });

  it("skips a confirmed link with the same source and confidence", () => {
    expect(linkWriteNeeded({ linkState: "confirmed", linkSource: "branch_name", linkConfidence: 95 }, candidate)).toBe(false);
  });

  it("writes when the confirmed automatic link differs", () => {
    expect(linkWriteNeeded({ linkState: "confirmed", linkSource: "pr_title", linkConfidence: 85 }, candidate)).toBe(true);
  });
});

describe("knownPrFrom and chunk", () => {
  it("copies only the PR facts of a stored row", () => {
    expect(knownPrFrom({ ...stored })).toEqual({
      prId: 7,
      prState: "OPEN",
      prTitle: "PROJ-1 login",
      prUrl: "http://bb/pr/7",
      prDestinationBranch: "develop",
      prUpdatedAt: stored.prUpdatedAt,
      merged: false,
    });
  });

  it("splits a list into chunks", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
  });
});
