import { prisma } from "@/lib/prisma";
import { bitbucket, isBitbucketPermissionError } from "@/lib/bitbucket/client";
import {
  resolveBranchLink,
  extractJiraKeys,
  isSystemOrReleaseBranch,
  discoverBranchLinks,
} from "@/lib/bitbucket/branch-linker";
import { recomputePrimaryLink, upsertBranchLink } from "@/lib/bitbucket/branch-links";
import { mapWithConcurrency } from "@/lib/async/concurrency";
import {
  FULL_SYNC_SCOPE_PREFIX,
  chunk,
  isBranchRowUnchanged,
  isFullSyncDue,
  knownPrFrom,
  linkWriteNeeded,
} from "@/lib/bitbucket/branch-sync";
import { guard } from "../guard";
import type { WorkerLog } from "../guard";

const ROW_SELECT = {
  id: true,
  branch: true,
  jiraKey: true,
  linkSource: true,
  linkConfidence: true,
  linkState: true,
  suggestedJiraKey: true,
  latestCommitSha: true,
  lastCommitAt: true,
  prId: true,
  prTitle: true,
  prUrl: true,
  prState: true,
  prDestinationBranch: true,
  prUpdatedAt: true,
  merged: true,
  deletedAt: true,
} as const;

/** Keeps `IN (...)` lists well below the database parameter limit. */
const ID_CHUNK = 2000;

export async function runCheckBranches(): Promise<WorkerLog> {
  const { getSystemBitbucketCreds } = await import("@/lib/bitbucket/client");
  const creds = await getSystemBitbucketCreds();
  if (!creds) return guard(false, "Bitbucket not configured in env or user settings");
  const errors: string[] = [];
  let checked = 0;
  let deleted = 0;
  let skippedUnauthorized = 0;
  let unchanged = 0;
  let fullSyncs = 0;
  const runStartedAt = new Date();

  const { loadSyncPolicy } = await import("@/lib/jira/sync-features");
  const policy = await loadSyncPolicy();
  const disabledProjects = policy.disabledKeys("devStatus");

  // Load known active issues for candidate resolution
  const activeIssues = await prisma.issueCache.findMany({
    where: {
      ...(disabledProjects.length > 0 ? { NOT: { projectKey: { in: disabledProjects } } } : {}),
    },
    select: { jiraKey: true },
  });
  const validKeys = new Set(activeIssues.map((i) => i.jiraKey));

  const fullSyncRows = await prisma.integrationCursor.findMany({
    where: { integration: "bitbucket", scope: { startsWith: FULL_SYNC_SCOPE_PREFIX } },
    select: { scope: true, lastSuccessAt: true },
  });
  const lastFullSync = new Map(
    fullSyncRows.map((r) => [r.scope.slice(FULL_SYNC_SCOPE_PREFIX.length), r.lastSuccessAt])
  );

  const repos = await bitbucket.allRepos();
  const repoResults = await mapWithConcurrency(repos, 3, async (repo) => {
    let repoChecked = 0;
    let repoDeleted = 0;
    let repoSkippedUnauthorized = 0;
    let repoUnchanged = 0;
    let repoFullSync = false;
    let repoError: string | null = null;
    const syncStartedAt = new Date();
    let repoSuccess = false;

    try {
      const existingRows = await prisma.branchInfo.findMany({ where: { repo }, select: ROW_SELECT });
      const existingByBranch = new Map(existingRows.map((r) => [r.branch, r]));

      // Between full runs only open PRs are fetched; closed ones keep what is stored.
      repoFullSync = isFullSyncDue({
        lastFullSyncAt: lastFullSync.get(repo) ?? null,
        hasLiveRows: existingRows.some((r) => !r.deletedAt),
        now: syncStartedAt,
      });
      const status = repoFullSync
        ? await bitbucket.branchStatus(repo)
        : await bitbucket.branchStatusIncremental(
            repo,
            new Map(existingRows.map((r) => [r.branch, knownPrFrom(r)]))
          );
      const branchNames = status.map((s) => s.branch.name);

      // Jira-comment placeholders for these branch names, in one query per chunk.
      const placeholdersByBranch = new Map<string, { id: string; suggestedJiraKey: string | null }[]>();
      for (const names of chunk(branchNames, ID_CHUNK)) {
        const found = await prisma.branchInfo.findMany({
          where: { branch: { in: names }, repo: { startsWith: "jira-comment:" }, deletedAt: null },
          select: { id: true, branch: true, suggestedJiraKey: true },
        });
        for (const p of found) {
          placeholdersByBranch.set(p.branch, [...(placeholdersByBranch.get(p.branch) ?? []), p]);
        }
      }

      // Existing branch↔task links, to skip writes that upsertBranchLink would turn into no-ops.
      const linksByBranchId = new Map<string, Map<string, { linkState: string; linkSource: string | null; linkConfidence: number | null }>>();
      for (const ids of chunk(existingRows.map((r) => r.id), ID_CHUNK)) {
        const links = await prisma.branchIssueLink.findMany({
          where: { branchId: { in: ids } },
          select: { branchId: true, jiraKey: true, linkState: true, linkSource: true, linkConfidence: true },
        });
        for (const l of links) {
          const forBranch = linksByBranchId.get(l.branchId) ?? new Map();
          forBranch.set(l.jiraKey, l);
          linksByBranchId.set(l.branchId, forBranch);
        }
      }
      const unchangedIds: string[] = [];

      for (const s of status) {
        const existing = existingByBranch.get(s.branch.name);

        let commitMessages: string[] | undefined = undefined;
        const branchKeys = extractJiraKeys(s.branch.name);
        const prKeys = s.prTitle ? extractJiraKeys(s.prTitle) : [];
        if (
          branchKeys.length === 0 &&
          prKeys.length === 0 &&
          !isSystemOrReleaseBranch(s.branch.name) &&
          s.branch.latestCommit &&
          (!existing?.jiraKey || existing.linkSource === "commit_message")
        ) {
          try {
            const commit = await bitbucket.getCommit(repo, s.branch.latestCommit);
            if (commit?.message) {
              commitMessages = [commit.message];
            }
          } catch {
            // ignore commit fetch error
          }
        }

        let linkRes = resolveBranchLink({
          branch: s.branch.name,
          prTitle: s.prTitle,
          commitMessages,
          existingJiraKey: existing?.jiraKey,
          existingLinkSource: existing?.linkSource,
          existingLinkState: existing?.linkState,
          validJiraKeys: validKeys,
        });

        // Never invent an issue: a key that is not in IssueCache yet becomes a suggestion,
        // and is promoted to a confirmed link on a later run once the issue is synced.
        if (linkRes.jiraKey && !validKeys.has(linkRes.jiraKey)) {
          linkRes = {
            jiraKey: null,
            linkSource: linkRes.linkSource,
            linkConfidence: linkRes.linkConfidence,
            linkState: "suggested",
            suggestedJiraKey: linkRes.jiraKey,
            reason: `Task ${linkRes.jiraKey} chưa có trong bộ nhớ đệm Jira`,
          };
        }

        // Adopt a suggestion parsed from a Jira comment for the same branch name.
        const placeholders = placeholdersByBranch.get(s.branch.name) ?? [];
        if (placeholders.length > 0) {
          const hint = placeholders.find((p) => p.suggestedJiraKey && validKeys.has(p.suggestedJiraKey));
          if (!linkRes.jiraKey && !linkRes.suggestedJiraKey && linkRes.linkState === "unlinked" && hint) {
            linkRes = {
              jiraKey: null,
              linkSource: "comment",
              linkConfidence: 60,
              linkState: "suggested",
              suggestedJiraKey: hint.suggestedJiraKey,
            };
          }
          // The real Bitbucket row supersedes the comment placeholder.
          await prisma.branchInfo.updateMany({
            where: { id: { in: placeholders.map((p) => p.id) } },
            data: { deletedAt: new Date() },
          });
        }

        const next = {
          latestCommitSha: s.branch.latestCommit ?? null,
          lastCommitAt: s.branch.latestCommitDate ? new Date(s.branch.latestCommitDate) : undefined,
          prId: s.prId ?? s.pr?.id ?? null,
          prTitle: s.prTitle ?? null,
          prUrl: s.prUrl ?? null,
          prState: s.prState ?? null,
          prDestinationBranch: s.prDestinationBranch ?? null,
          prUpdatedAt: s.prUpdatedAt ?? null,
          merged: s.merged,
          jiraKey: linkRes.jiraKey ?? null,
          linkSource: linkRes.linkSource ?? null,
          linkConfidence: linkRes.linkConfidence ?? null,
          linkState: linkRes.linkState,
          suggestedJiraKey: linkRes.suggestedJiraKey ?? null,
        };

        // Nothing changed since the last run: skip the upsert and only refresh lastSeenAt/checkedAt.
        const rowUnchanged = existing !== undefined && isBranchRowUnchanged(existing, next);
        let row: { id: string; linkState: string };
        if (rowUnchanged) {
          row = existing;
          unchangedIds.push(existing.id);
          repoUnchanged++;
        } else {
          const data = {
            ...next,
            lastCommitAt: next.lastCommitAt,
            lastSeenAt: syncStartedAt,
            deletedAt: null,
            checkedAt: new Date(),
          };
          row = await prisma.branchInfo.upsert({
            where: { repo_branch: { repo, branch: s.branch.name } },
            update: data,
            create: { repo, branch: s.branch.name, ...data },
          });
        }

        // A branch may deliver several tasks: link every known key from the
        // branch name / PR title, plus the resolved primary. Per-pair decisions
        // (unlinked / rejected) and manual links are respected by upsertBranchLink.
        if (row.linkState !== "manual_unlinked" && row.linkState !== "rejected") {
          const candidates = discoverBranchLinks({
            branch: s.branch.name,
            prTitle: s.prTitle,
            resolvedPrimary: linkRes,
            validKeys,
            maxLinks: 5,
          });
          const knownLinks = linksByBranchId.get(row.id);
          let wroteLink = false;
          for (const cand of candidates) {
            // For an unchanged row, skip pairs that upsertBranchLink would leave as they are.
            if (rowUnchanged && !linkWriteNeeded(knownLinks?.get(cand.jiraKey), cand)) continue;
            await upsertBranchLink(row.id, cand.jiraKey, cand);
            wroteLink = true;
          }
          if (!rowUnchanged || wroteLink) await recomputePrimaryLink(row.id);
        }
        repoChecked++;
      }
      for (const ids of chunk(unchangedIds, ID_CHUNK)) {
        await prisma.branchInfo.updateMany({
          where: { id: { in: ids } },
          data: { lastSeenAt: syncStartedAt, checkedAt: new Date() },
        });
      }
      if (repoFullSync) {
        await prisma.integrationCursor.upsert({
          where: { integration_scope: { integration: "bitbucket", scope: `${FULL_SYNC_SCOPE_PREFIX}${repo}` } },
          update: { lastSuccessAt: new Date() },
          create: { integration: "bitbucket", scope: `${FULL_SYNC_SCOPE_PREFIX}${repo}`, lastSuccessAt: new Date() },
        });
      }
      repoSuccess = true;
    } catch (e) {
      if (isBitbucketPermissionError(e)) {
        repoSkippedUnauthorized++;
        console.warn(`[check-branches] Bỏ qua repo ${repo}: không có quyền truy cập (401/403)`);
      } else {
        repoError = `${repo}: ${(e as Error).message}`;
      }
    }

    // Only mark deleted branches if the repo fetched successfully without error
    if (repoSuccess) {
      const deleteResult = await prisma.branchInfo.updateMany({
        where: {
          repo,
          deletedAt: null,
          OR: [
            { lastSeenAt: { lt: syncStartedAt } },
            { lastSeenAt: null },
          ],
        },
        data: { deletedAt: syncStartedAt },
      });
      repoDeleted += deleteResult.count;
    }

    return {
      checked: repoChecked,
      deleted: repoDeleted,
      skippedUnauthorized: repoSkippedUnauthorized,
      unchanged: repoUnchanged,
      fullSync: repoFullSync,
      error: repoError,
    };
  });

  for (const r of repoResults) {
    checked += r.checked;
    deleted += r.deleted;
    skippedUnauthorized += r.skippedUnauthorized;
    unchanged += r.unchanged;
    if (r.fullSync) fullSyncs += 1;
    if (r.error) errors.push(r.error);
  }

  // Update integration cursor
  await prisma.integrationCursor.upsert({
    where: {
      integration_scope: {
        integration: "bitbucket",
        scope: "branches",
      },
    },
    update: {
      lastStartedAt: runStartedAt,
      lastSuccessAt: errors.length === 0 ? new Date() : undefined,
      lastErrorAt: errors.length > 0 ? new Date() : undefined,
      lastError: errors.length > 0 ? errors.join("; ").slice(0, 500) : null,
      stats: { checked, deleted, skippedUnauthorized, unchanged, fullSyncs, errorsCount: errors.length },
    },
    create: {
      integration: "bitbucket",
      scope: "branches",
      lastStartedAt: runStartedAt,
      lastSuccessAt: errors.length === 0 ? new Date() : null,
      lastErrorAt: errors.length > 0 ? new Date() : null,
      lastError: errors.length > 0 ? errors.join("; ").slice(0, 500) : null,
      stats: { checked, deleted, skippedUnauthorized, unchanged, fullSyncs, errorsCount: errors.length },
    },
  });

  return { ok: errors.length === 0, stats: { checked, deleted, skippedUnauthorized, unchanged, fullSyncs }, errors: errors.length > 0 ? errors : undefined };
}
