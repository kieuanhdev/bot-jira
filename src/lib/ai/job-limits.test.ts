import { describe, expect, it } from "vitest";
import { aiJobLimits } from "./job-limits";

describe("aiJobLimits", () => {
  it("uses the configured values", () => {
    expect(aiJobLimits({ aiBatchSize: 12, aiConcurrency: 3 })).toEqual({ batchSize: 12, concurrency: 3 });
  });

  it("keeps values within bounds", () => {
    expect(aiJobLimits({ aiBatchSize: 0, aiConcurrency: 0 })).toEqual({ batchSize: 1, concurrency: 1 });
    expect(aiJobLimits({ aiBatchSize: 500, aiConcurrency: 100 })).toEqual({ batchSize: 50, concurrency: 8 });
    expect(aiJobLimits({ aiBatchSize: 2, aiConcurrency: 4 })).toEqual({ batchSize: 2, concurrency: 2 });
    expect(aiJobLimits({ aiBatchSize: Number.NaN, aiConcurrency: 2.7 })).toEqual({ batchSize: 1, concurrency: 1 });
  });
});
