import type { KnownBranchPr } from "./types";
import { MANUAL_LINK_SOURCES } from "./link-discovery";

/**
 * How often a repo is re-read in full (all pull requests, not just the open
 * ones). Between full runs `check-branches` trusts what it stored for closed PRs.
 */
export const FULL_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** IntegrationCursor scope prefix; one row per repo records its last full read. */
export const FULL_SYNC_SCOPE_PREFIX = "branches-full:";

export function isFullSyncDue(input: {
  lastFullSyncAt: Date | null;
  /** Whether the repo already has branch rows; without any, there is nothing to reuse. */
  hasLiveRows: boolean;
  now: Date;
}): boolean {
  if (!input.hasLiveRows || !input.lastFullSyncAt) return true;
  return input.now.getTime() - input.lastFullSyncAt.getTime() >= FULL_SYNC_INTERVAL_MS;
}

export type BranchRowFields = {
  latestCommitSha: string | null;
  lastCommitAt: Date | null;
  prId: number | null;
  prTitle: string | null;
  prUrl: string | null;
  prState: string | null;
  prDestinationBranch: string | null;
  prUpdatedAt: Date | null;
  merged: boolean;
  jiraKey: string | null;
  linkSource: string | null;
  linkConfidence: number | null;
  linkState: string;
  suggestedJiraKey: string | null;
};

export type BranchRowNext = Omit<BranchRowFields, "lastCommitAt"> & {
  /** Undefined when Bitbucket gave no date; the stored value is then left alone. */
  lastCommitAt: Date | undefined;
};

function sameTime(a: Date | null, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/**
 * True when writing `next` would not change the stored row, so the sync can
 * skip the upsert and only refresh `lastSeenAt`/`checkedAt`.
 */
export function isBranchRowUnchanged(
  existing: (BranchRowFields & { deletedAt: Date | null }) | undefined,
  next: BranchRowNext
): boolean {
  if (!existing || existing.deletedAt) return false;
  if (next.lastCommitAt && !sameTime(existing.lastCommitAt, next.lastCommitAt)) return false;
  return (
    existing.latestCommitSha === next.latestCommitSha &&
    existing.prId === next.prId &&
    existing.prTitle === next.prTitle &&
    existing.prUrl === next.prUrl &&
    existing.prState === next.prState &&
    existing.prDestinationBranch === next.prDestinationBranch &&
    sameTime(existing.prUpdatedAt, next.prUpdatedAt) &&
    existing.merged === next.merged &&
    existing.jiraKey === next.jiraKey &&
    existing.linkSource === next.linkSource &&
    existing.linkConfidence === next.linkConfidence &&
    existing.linkState === next.linkState &&
    existing.suggestedJiraKey === next.suggestedJiraKey
  );
}

/**
 * Whether `upsertBranchLink` would write anything for this branch↔task pair.
 * Mirrors its no-op rules so unchanged branches can skip those queries.
 */
export function linkWriteNeeded(
  existing: { linkState: string; linkSource: string | null; linkConfidence: number | null } | undefined,
  candidate: { source: string; confidence: number }
): boolean {
  if (!existing) return true;
  if (existing.linkState !== "confirmed") return false;
  if (MANUAL_LINK_SOURCES.has(existing.linkSource ?? "")) return false;
  return !(existing.linkSource === candidate.source && existing.linkConfidence === candidate.confidence);
}

export function knownPrFrom(row: {
  prId: number | null;
  prState: string | null;
  prTitle: string | null;
  prUrl: string | null;
  prDestinationBranch: string | null;
  prUpdatedAt: Date | null;
  merged: boolean;
}): KnownBranchPr {
  return {
    prId: row.prId,
    prState: row.prState,
    prTitle: row.prTitle,
    prUrl: row.prUrl,
    prDestinationBranch: row.prDestinationBranch,
    prUpdatedAt: row.prUpdatedAt,
    merged: row.merged,
  };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}
