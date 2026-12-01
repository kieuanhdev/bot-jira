import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  upsert: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { aiFailure: { findUnique: mocks.findUnique, upsert: mocks.upsert, deleteMany: mocks.deleteMany } },
}));

import {
  AI_FAILURE_BASE_DELAY_MS,
  AI_FAILURE_MAX_DELAY_MS,
  aiFailureDelayMs,
  clearAiFailure,
  notWaitingAfterAiFailure,
  recordAiFailure,
} from "./failures";

const now = new Date("2026-12-03T02:00:00Z");

describe("aiFailureDelayMs", () => {
  it("doubles from 30 minutes and stops at a day", () => {
    expect(aiFailureDelayMs(1)).toBe(AI_FAILURE_BASE_DELAY_MS);
    expect(aiFailureDelayMs(2)).toBe(2 * AI_FAILURE_BASE_DELAY_MS);
    expect(aiFailureDelayMs(4)).toBe(8 * AI_FAILURE_BASE_DELAY_MS);
    expect(aiFailureDelayMs(10)).toBe(AI_FAILURE_MAX_DELAY_MS);
  });
});

describe("notWaitingAfterAiFailure", () => {
  it("filters out issues whose next attempt is still ahead", () => {
    expect(notWaitingAfterAiFailure("score", now)).toEqual({
      aiFailures: { none: { kind: "score", nextAttemptAt: { gt: now } } },
    });
  });
});

describe("recordAiFailure", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates the first failure with a 30 minute wait", async () => {
    mocks.findUnique.mockResolvedValue(null);
    await recordAiFailure("score", "POS-1", new Error("bad json"), now);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          kind: "score",
          jiraKey: "POS-1",
          failCount: 1,
          lastError: "bad json",
          nextAttemptAt: new Date(now.getTime() + AI_FAILURE_BASE_DELAY_MS),
        }),
      })
    );
  });

  it("counts repeated failures and waits longer", async () => {
    mocks.findUnique.mockResolvedValue({ failCount: 2 });
    await recordAiFailure("score", "POS-1", "timeout", now);
    expect(mocks.upsert.mock.calls[0][0].update).toMatchObject({
      failCount: 3,
      nextAttemptAt: new Date(now.getTime() + 4 * AI_FAILURE_BASE_DELAY_MS),
    });
  });

  it("never throws when the bookkeeping fails", async () => {
    mocks.findUnique.mockRejectedValue(new Error("db down"));
    await expect(recordAiFailure("type-check", "POS-1", new Error("x"), now)).resolves.toBeUndefined();
  });
});

describe("clearAiFailure", () => {
  it("removes the issue's failure row and swallows errors", async () => {
    mocks.deleteMany.mockRejectedValue(new Error("db down"));
    await expect(clearAiFailure("score", "POS-1")).resolves.toBeUndefined();
    expect(mocks.deleteMany).toHaveBeenCalledWith({ where: { kind: "score", jiraKey: "POS-1" } });
  });
});
