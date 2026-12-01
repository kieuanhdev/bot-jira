import { prisma } from "@/lib/prisma";
import { aiProvider } from "@/lib/ai";
import { generateJson } from "@/lib/ai/generate-json";
import { clearAiFailure, notWaitingAfterAiFailure, recordAiFailure } from "@/lib/ai/failures";
import { AREA_LABELS, buildTypeCheckPrompt, isTypeMismatch, parseTypeCheck, type TypeCheckOutput } from "@/lib/ai/type-check";
import { fetchIssueCommits } from "@/lib/worklogs/commits";
import { notifyUser } from "@/lib/notify";
import { mapWithConcurrency } from "@/lib/async/concurrency";
import { aiJobLimits } from "@/lib/ai/job-limits";
import { guard, hasLLMConfig, env } from "../guard";
import type { WorkerLog } from "../guard";

/** Only recently finished tasks are checked; older ones are history. */
const WINDOW_DAYS = 7;

const NO_EVIDENCE: TypeCheckOutput = {
  claimedArea: "other",
  actualArea: "other",
  confidence: 0,
  reasoning: "Không có commit hoặc PR liên kết để đối chiếu.",
};

/**
 * Ask the LLM whether recently finished tasks were classified correctly
 * (title/type/labels vs. what the commits and PRs really changed) and tell the
 * project leaders about confident mismatches. Off unless AI_TYPE_CHECK=true.
 * Tasks with no commit/PR are recorded without an AI call so they are not retried.
 */
export async function runAiTypeCheck(now = new Date()): Promise<WorkerLog> {
  if (!env.aiTypeCheck) return guard(true, "AI type check disabled (AI_TYPE_CHECK=false)");
  if (!hasLLMConfig()) return guard(hasLLMConfig(), `LLM provider "${env.llmProvider}" not configured`);

  const { loadSyncPolicy } = await import("@/lib/jira/sync-features");
  const disabledProjects = (await loadSyncPolicy()).disabledKeys("aiScore");
  const { batchSize, concurrency } = aiJobLimits();
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);

  const candidates = await prisma.issueCache.findMany({
    where: {
      deletedAt: null,
      statusCategory: "done",
      completedAt: { gte: since },
      aiTypeCheck: null,
      type: { not: "Epic" },
      ...notWaitingAfterAiFailure("type-check", now),
      branchLinks: { some: { linkState: "confirmed" } },
      ...(disabledProjects.length > 0 ? { NOT: { projectKey: { in: disabledProjects } } } : {}),
    },
    select: {
      jiraKey: true,
      projectKey: true,
      summary: true,
      description: true,
      type: true,
      labels: true,
      branchLinks: {
        where: { linkState: "confirmed" },
        select: { branch: { select: { branch: true, prTitle: true } } },
      },
    },
    orderBy: { completedAt: "desc" },
    take: batchSize,
  });

  let checked = 0;
  let mismatches = 0;
  const errors: string[] = [];
  await mapWithConcurrency(candidates, concurrency, async (issue) => {
    try {
      const pullRequests = issue.branchLinks.map((link) => link.branch.prTitle ?? "").filter(Boolean);
      const branches = issue.branchLinks.map((link) => link.branch.branch);
      const commits = (await fetchIssueCommits(issue.jiraKey)).map((commit) => commit.message);

      let result = NO_EVIDENCE;
      let model = "none";
      if (commits.length > 0 || pullRequests.length > 0) {
        result = await generateJson(
          buildTypeCheckPrompt({
            key: issue.jiraKey,
            type: issue.type,
            labels: issue.labels,
            summary: issue.summary,
            description: issue.description,
            commits,
            pullRequests,
            branches,
          }),
          parseTypeCheck
        );
        model = aiProvider.name;
      }

      const mismatch = isTypeMismatch(result);
      await prisma.aiTypeCheck.create({
        data: {
          jiraKey: issue.jiraKey,
          claimedArea: result.claimedArea,
          actualArea: result.actualArea,
          confidence: result.confidence,
          mismatch,
          reasoning: result.reasoning,
          model,
          ...(mismatch ? { notifiedAt: now } : {}),
        },
      });
      await clearAiFailure("type-check", issue.jiraKey);
      checked++;

      if (mismatch) {
        mismatches++;
        await notifyLeaders(issue.projectKey, issue.jiraKey, issue.summary, result);
      }
    } catch (error) {
      await recordAiFailure("type-check", issue.jiraKey, error, now);
      errors.push(`${issue.jiraKey}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  return { ok: true, stats: { checked, mismatches, candidates: candidates.length }, errors };
}

async function notifyLeaders(projectKey: string, jiraKey: string, summary: string, result: TypeCheckOutput): Promise<void> {
  const leaders = await prisma.projectMember.findMany({
    where: { projectKey, role: "leader" },
    select: { userId: true },
  });
  const confidence = Math.round(result.confidence * 100);
  for (const { userId } of leaders) {
    await notifyUser(userId, {
      type: "ai",
      severity: "warning",
      title: `${jiraKey} có thể bị ghi sai loại`,
      body: `“${summary}” ghi là ${AREA_LABELS[result.claimedArea]}, nhưng commit/PR cho thấy là ${AREA_LABELS[result.actualArea]} (độ tin cậy ${confidence}%). ${result.reasoning}`.trim(),
      link: `/issue/${jiraKey}`,
      eventKey: `ai-type-check:${jiraKey}:${userId}`,
    }).catch(() => null);
  }
}
