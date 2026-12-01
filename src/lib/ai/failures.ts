import { prisma } from "@/lib/prisma";
import { sanitizeAiErrorMessage } from "./sanitizer";

/** Background AI jobs that remember per-issue failures. */
export type AiJobKind = "score" | "type-check";

/** First retry waits this long; each further failure doubles it. */
export const AI_FAILURE_BASE_DELAY_MS = 30 * 60_000;
/** The wait never grows past a day, so a task that was fixed is picked up again. */
export const AI_FAILURE_MAX_DELAY_MS = 24 * 60 * 60_000;
const MAX_ERROR_LENGTH = 500;

/** How long to wait after the `failCount`-th failure in a row. */
export function aiFailureDelayMs(failCount: number): number {
  const exponent = Math.max(0, failCount - 1);
  return Math.min(AI_FAILURE_BASE_DELAY_MS * 2 ** exponent, AI_FAILURE_MAX_DELAY_MS);
}

/**
 * IssueCache filter that leaves out issues still waiting after a failed `kind`
 * job, so one task the model cannot handle does not take a batch slot every run.
 */
export function notWaitingAfterAiFailure(kind: AiJobKind, now: Date) {
  return { aiFailures: { none: { kind, nextAttemptAt: { gt: now } } } };
}

/** Count one more failure for the issue and push its next attempt back. Never throws. */
export async function recordAiFailure(
  kind: AiJobKind,
  jiraKey: string,
  error: unknown,
  now = new Date()
): Promise<void> {
  const raw = error instanceof Error ? error.message : String(error);
  const lastError = sanitizeAiErrorMessage(raw).slice(0, MAX_ERROR_LENGTH);
  try {
    const previous = await prisma.aiFailure.findUnique({
      where: { kind_jiraKey: { kind, jiraKey } },
      select: { failCount: true },
    });
    const failCount = (previous?.failCount ?? 0) + 1;
    const nextAttemptAt = new Date(now.getTime() + aiFailureDelayMs(failCount));
    await prisma.aiFailure.upsert({
      where: { kind_jiraKey: { kind, jiraKey } },
      update: { failCount, lastError, lastAttemptAt: now, nextAttemptAt },
      create: { kind, jiraKey, failCount, lastError, lastAttemptAt: now, nextAttemptAt },
    });
  } catch {
    // Bookkeeping only: losing it means the issue is simply retried next run.
  }
}

/** Forget earlier failures once the job succeeded for the issue. Never throws. */
export async function clearAiFailure(kind: AiJobKind, jiraKey: string): Promise<void> {
  await prisma.aiFailure.deleteMany({ where: { kind, jiraKey } }).catch(() => null);
}
