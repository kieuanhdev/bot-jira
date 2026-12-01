import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  eventFind: vi.fn(),
  eventDelete: vi.fn(),
  outboxFind: vi.fn(),
  outboxDelete: vi.fn(),
  activityFind: vi.fn(),
  activityDelete: vi.fn(),
  staleFind: vi.fn(),
  staleDelete: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    integrationEvent: { findMany: mocks.eventFind, deleteMany: mocks.eventDelete },
    notificationOutbox: { findMany: mocks.outboxFind, deleteMany: mocks.outboxDelete },
    userActivity: { findMany: mocks.activityFind, deleteMany: mocks.activityDelete },
    staleSnapshot: { findMany: mocks.staleFind, deleteMany: mocks.staleDelete },
  },
}));

import { RETENTION_DAYS, retentionCutoff, runPruneRetention } from "./prune-retention";

const NOW = new Date("2026-12-01T20:10:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const rows = (n: number, prefix = "r") => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }));

beforeEach(() => {
  vi.clearAllMocks();
  for (const find of [mocks.eventFind, mocks.outboxFind, mocks.activityFind, mocks.staleFind]) {
    find.mockResolvedValue([]);
  }
  for (const del of [mocks.eventDelete, mocks.outboxDelete, mocks.activityDelete, mocks.staleDelete]) {
    del.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => ({ count: where.id.in.length }));
  }
});

describe("retentionCutoff", () => {
  it("is the given number of days before now", () => {
    expect(retentionCutoff(NOW, 30).getTime()).toBe(NOW.getTime() - 30 * DAY);
  });
});

describe("runPruneRetention", () => {
  it("does nothing when there is nothing old", async () => {
    const result = await runPruneRetention(NOW);

    expect(result).toEqual({
      ok: true,
      stats: { integrationEvents: 0, notificationOutbox: 0, userActivity: 0, staleSnapshots: 0 },
    });
    expect(mocks.eventDelete).not.toHaveBeenCalled();
  });

  it("selects only what is past its retention and keeps what must stay", async () => {
    await runPruneRetention(NOW);

    expect(mocks.eventFind.mock.calls[0][0].where).toEqual({
      receivedAt: { lt: new Date(NOW.getTime() - RETENTION_DAYS.integrationEvents * DAY) },
      processedAt: { not: null }, // unprocessed events stay for debugging
    });
    expect(mocks.outboxFind.mock.calls[0][0].where).toEqual({
      createdAt: { lt: new Date(NOW.getTime() - RETENTION_DAYS.notificationOutbox * DAY) },
      state: { in: ["sent", "failed", "skipped"] }, // pending deliveries stay
    });
    expect(mocks.activityFind.mock.calls[0][0].where).toEqual({
      createdAt: { lt: new Date(NOW.getTime() - RETENTION_DAYS.userActivity * DAY) },
    });
    expect(mocks.staleFind.mock.calls[0][0].where).toEqual({
      detectedAt: { lt: new Date(NOW.getTime() - RETENTION_DAYS.staleSnapshots * DAY) },
    });
  });

  it("uses the agreed retention periods", () => {
    expect(RETENTION_DAYS).toEqual({
      integrationEvents: 30,
      notificationOutbox: 30,
      userActivity: 90,
      staleSnapshots: 60,
    });
  });

  it("deletes the selected rows by id and reports the counts per table", async () => {
    mocks.eventFind.mockResolvedValueOnce(rows(3, "e")).mockResolvedValue([]);
    mocks.staleFind.mockResolvedValueOnce(rows(2, "s")).mockResolvedValue([]);

    const result = await runPruneRetention(NOW);

    expect(mocks.eventDelete).toHaveBeenCalledWith({ where: { id: { in: ["e0", "e1", "e2"] } } });
    expect(mocks.staleDelete).toHaveBeenCalledWith({ where: { id: { in: ["s0", "s1"] } } });
    expect(result.stats).toEqual({ integrationEvents: 3, notificationOutbox: 0, userActivity: 0, staleSnapshots: 2 });
  });

  it("keeps deleting in batches while full batches come back", async () => {
    mocks.activityFind
      .mockResolvedValueOnce(rows(5000, "a"))
      .mockResolvedValueOnce(rows(5000, "b"))
      .mockResolvedValueOnce(rows(10, "c"));

    const result = await runPruneRetention(NOW);

    expect(mocks.activityDelete).toHaveBeenCalledTimes(3);
    expect(mocks.activityFind.mock.calls.every(([args]) => args.take === 5000)).toBe(true);
    expect(result.stats).toMatchObject({ userActivity: 10_010 });
  });

  it("stops at the batch cap so one run stays bounded", async () => {
    mocks.activityFind.mockResolvedValue(rows(5000));

    await runPruneRetention(NOW);

    expect(mocks.activityDelete).toHaveBeenCalledTimes(200);
  });
});
