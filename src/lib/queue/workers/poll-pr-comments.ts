import { prisma } from "@/lib/prisma";
import { bitbucket, isBitbucketPermissionError, type BbPrActivity, type BbPrComment, type BbPullRequest } from "@/lib/bitbucket/client";
import { notifyPrComment } from "@/lib/bitbucket/notify-pr-comment";
import { findThreadRoot, flattenCommentTree, threadAuthors } from "@/lib/bitbucket/comment-thread";
import { mapWithConcurrency } from "@/lib/async/concurrency";
import { guard } from "../guard";
import type { WorkerLog } from "../guard";

function extractComments(activity: BbPrActivity): BbPrComment[] {
  return activity.comment ? flattenCommentTree(activity.comment) : [];
}

/**
 * Repos scanned at the same time. A full scan covers 80+ repos and used to take
 * 10–15 minutes one repo after another. Each repo has its own cursor and the
 * counters below are only touched between awaits, so repos do not interfere.
 */
export const PR_COMMENT_REPO_CONCURRENCY = 4;

/**
 * Only open pull requests are scanned. Comments on merged or declined PRs are
 * deliberately ignored: nobody needs a notification for a PR that is finished.
 */
export function isPrCandidate(pr: BbPullRequest): boolean {
  return pr.state === "OPEN" || !pr.state;
}

/**
 * Worker that periodically polls Pull Requests across configured Bitbucket
 * repositories, identifies new comments, and sends notifications to the PR
 * author and reviewers.
 *
 * Uses `IntegrationCursor` per repository to track the latest seen comment timestamp
 * so comments are only processed once. On initial run for a repo, it captures the current
 * baseline without firing spam for past comments.
 */
export async function runPollPrComments(): Promise<WorkerLog> {
  const { getSystemBitbucketCreds } = await import("@/lib/bitbucket/client");
  const creds = await getSystemBitbucketCreds();
  if (!creds) {
    return guard(false, "Bitbucket not configured in env or user settings");
  }

  const errors: string[] = [];
  let checkedRepos = 0;
  let checkedPrs = 0;
  let newCommentsNotified = 0;
  let skippedUnauthorizedRepos = 0;

  await mapWithConcurrency(await bitbucket.allRepos(), PR_COMMENT_REPO_CONCURRENCY, async (repo) => {
    checkedRepos++;
    const scope = `pr-comments:${repo}`;

    try {
      const cursorRecord = await prisma.integrationCursor.findUnique({
        where: { integration_scope: { integration: "bitbucket", scope } },
      });

      // Chỉ quét các PR đang mở; PR đã merge/decline không còn cần theo dõi bình luận.
      const prs = await bitbucket.listOpenPullRequests(repo, creds);

      const candidatePrs = prs.filter(isPrCandidate);
      checkedPrs += candidatePrs.length;

      const baselineCursor = cursorRecord?.cursor ? Number(cursorRecord.cursor) : 0;
      let nextCursor = baselineCursor;
      const isInitialRun = !cursorRecord || !cursorRecord.cursor;

      for (const pr of candidatePrs) {
        // Bitbucket tự động cập nhật pr.updatedDate của PR đang mở khi có comment,
        // nên có thể bỏ qua nếu updatedDate <= baselineCursor.
        if (!isInitialRun && baselineCursor > 0 && pr.updatedDate && pr.updatedDate <= baselineCursor) {
          continue;
        }

        try {
          const activities = await bitbucket.listPullRequestActivities(repo, pr.id, creds);
          for (const act of activities) {
            if (act.action !== "COMMENTED") continue;

            const comments = extractComments(act);
            for (const comment of comments) {
              const commentTime = comment.createdDate ?? act.createdDate ?? 0;
              if (commentTime > baselineCursor) {
                nextCursor = Math.max(nextCursor, commentTime);
                if (!isInitialRun) {
                  const root = findThreadRoot(activities, comment.id);
                  const res = await notifyPrComment({
                    repo,
                    pr: {
                      id: pr.id,
                      title: pr.title,
                      branch: pr.fromRef?.branch,
                      url: pr.url,
                      author: pr.author,
                      reviewers: pr.reviewers,
                    },
                    comment,
                    thread: root
                      ? { isReply: root.id !== comment.id, participants: threadAuthors(root) }
                      : undefined,
                  });
                  newCommentsNotified += res.notifiedCount;
                }
              }
            }
          }
        } catch (prErr) {
          if (isBitbucketPermissionError(prErr)) {
            console.warn(`[poll-pr-comments] Bỏ qua activities trên ${repo} PR #${pr.id}: không có quyền truy cập`);
          } else {
            errors.push(`${repo} PR #${pr.id}: ${(prErr as Error).message}`);
          }
        }
      }

      if (isInitialRun && nextCursor === 0) {
        nextCursor = Date.now();
      }

      // Upsert the cursor with latest seen timestamp
      await prisma.integrationCursor.upsert({
        where: { integration_scope: { integration: "bitbucket", scope } },
        create: {
          integration: "bitbucket",
          scope,
          cursor: String(nextCursor),
          lastSuccessAt: new Date(),
          stats: { checkedPrs: candidatePrs.length },
        },
        update: {
          cursor: String(nextCursor),
          lastSuccessAt: new Date(),
          stats: { checkedPrs: candidatePrs.length },
        },
      });
    } catch (repoErr) {
      if (isBitbucketPermissionError(repoErr)) {
        skippedUnauthorizedRepos++;
        console.warn(`[poll-pr-comments] Bỏ qua repo ${repo}: không có quyền truy cập (401/403)`);
      } else {
        errors.push(`${repo}: ${(repoErr as Error).message}`);
      }
    }
  });

  return {
    ok: errors.length === 0,
    errors: errors.length > 0 ? errors : undefined,
    stats: {
      checkedRepos,
      checkedPrs,
      newCommentsNotified,
      skippedUnauthorizedRepos,
    },
  };
}
