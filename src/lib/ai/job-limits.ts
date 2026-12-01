import { env } from "@/lib/env";

const MAX_BATCH = 50;
const MAX_CONCURRENCY = 8;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/**
 * Tasks per background AI run and how many LLM calls run at once, from
 * AI_BATCH_SIZE / AI_CONCURRENCY, kept to sane bounds so a typo cannot flood
 * the gateway.
 */
export function aiJobLimits(source: { aiBatchSize: number; aiConcurrency: number } = env): {
  batchSize: number;
  concurrency: number;
} {
  const batchSize = clamp(source.aiBatchSize, 1, MAX_BATCH);
  return { batchSize, concurrency: clamp(source.aiConcurrency, 1, Math.min(MAX_CONCURRENCY, batchSize)) };
}
