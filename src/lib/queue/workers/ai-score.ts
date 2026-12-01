import { prisma } from "@/lib/prisma";
import { aiProvider, AI_PROMPT_VERSION } from "@/lib/ai";
import { AiUnavailableError } from "@/lib/ai/provider";
import { buildEstimateInput } from "@/lib/ai/estimation-input";
import { clearAiFailure, notWaitingAfterAiFailure, recordAiFailure } from "@/lib/ai/failures";
import { mapWithConcurrency } from "@/lib/async/concurrency";
import { aiJobLimits } from "@/lib/ai/job-limits";
import { guard, hasLLMConfig, env } from "../guard";
import type { WorkerLog } from "../guard";

export async function runAiScore(now = new Date()): Promise<WorkerLog> {
  if (!env.aiAutoScore) return guard(true, "AI auto-score disabled (AI_AUTO_SCORE=false)");
  if (!hasLLMConfig()) return guard(hasLLMConfig(), `LLM provider "${env.llmProvider}" not configured`);

  const { loadSyncPolicy } = await import("@/lib/jira/sync-features");
  const policy = await loadSyncPolicy();
  const disabledProjects = policy.disabledKeys("aiScore");
  const { batchSize, concurrency } = aiJobLimits();

  // Issues that have no AI estimate yet, no story points set (already pointed
  // tasks need no estimate; users can still request one manually), and are not in Done.
  const candidates = await prisma.issueCache.findMany({
    where: {
      aiScore: null,
      points: null,
      status: { not: "Done" },
      ...notWaitingAfterAiFailure("score", now),
      ...(disabledProjects.length > 0 ? { NOT: { projectKey: { in: disabledProjects } } } : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: batchSize,
  });

  let scored = 0;
  const errors: string[] = [];
  await mapWithConcurrency(candidates, concurrency, async (issue) => {
    try {
      const input = await buildEstimateInput({
        key: issue.jiraKey,
        summary: issue.summary,
        description: issue.description,
        type: issue.type,
        priority: issue.priority,
        labels: issue.labels,
        projectKey: issue.projectKey,
      });
      const result = await aiProvider.estimate(input);
      await prisma.aiScore.upsert({
        where: { jiraKey: issue.jiraKey },
        update: {
          points: result.suggestedPoints,
          confidence: result.confidence,
          reasoning: result.reasoning,
          risks: result.risks,
          missingInformation: result.missingInformation,
          similarTasks: result.similarTasks,
          model: aiProvider.name,
          promptVersion: AI_PROMPT_VERSION,
          scoredAt: new Date(),
        },
        create: {
          jiraKey: issue.jiraKey,
          points: result.suggestedPoints,
          confidence: result.confidence,
          reasoning: result.reasoning,
          risks: result.risks,
          missingInformation: result.missingInformation,
          similarTasks: result.similarTasks,
          model: aiProvider.name,
          promptVersion: AI_PROMPT_VERSION,
        },
      });
      await clearAiFailure("score", issue.jiraKey);
      scored++;
    } catch (e) {
      await recordAiFailure("score", issue.jiraKey, e, now);
      // M7-03/DoD: AI failures must NOT be persisted as real estimates. Log
      // and skip so the next run can retry; nothing fake is written to Jira.
      if (e instanceof AiUnavailableError) {
        errors.push(`${issue.jiraKey}: ai-unavailable (${e.message})`);
      } else {
        errors.push(`${issue.jiraKey}: ${(e as Error).message}`);
      }
    }
  });
  return { ok: true, stats: { scored, candidates: candidates.length }, errors };
}
