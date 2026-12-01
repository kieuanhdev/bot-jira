import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, notifyUserMock } = vi.hoisted(() => ({
  prismaMock: {
    morningDigestItem: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  notifyUserMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("./index", () => ({ notifyUser: notifyUserMock }));
vi.mock("@/lib/logger", () => ({ logSwallowed: vi.fn() }));

import { digestItemExists, flushMorningDigest, queueDigestItem } from "./morning-digest-store";

const NOW = new Date("2026-12-04T02:40:00Z");

function row(id: string, userId: string, over: Record<string, unknown> = {}) {
  return {
    id,
    userId,
    section: "self",
    kind: "sla",
    eventKey: `e:${id}`,
    severity: "warning",
    title: `T ${id}`,
    body: "",
    link: null,
    createdAt: new Date("2026-12-04T01:30:00Z"),
    sentAt: null,
    ...over,
  };
}

describe("morning digest store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    notifyUserMock.mockResolvedValue({});
    prismaMock.morningDigestItem.updateMany.mockResolvedValue({ count: 1 });
  });

  it("queueDigestItem returns true for a new item and false on duplicate (P2002)", async () => {
    prismaMock.morningDigestItem.create.mockResolvedValueOnce({});
    const input = { section: "self", kind: "sla", eventKey: "k", severity: "warning", title: "t" } as const;
    expect(await queueDigestItem("u1", input)).toBe(true);
    prismaMock.morningDigestItem.create.mockRejectedValueOnce(new Error("Unique constraint P2002"));
    expect(await queueDigestItem("u1", input)).toBe(false);
  });

  it("digestItemExists reflects findFirst", async () => {
    prismaMock.morningDigestItem.findFirst.mockResolvedValueOnce({ id: "x" });
    expect(await digestItemExists("u1", "k")).toBe(true);
    prismaMock.morningDigestItem.findFirst.mockResolvedValueOnce(null);
    expect(await digestItemExists("u1", "k")).toBe(false);
  });

  it("sends one notification per user and marks only those rows sent", async () => {
    prismaMock.morningDigestItem.findMany.mockResolvedValue([row("1", "u1"), row("2", "u1"), row("3", "u2")]);
    const res = await flushMorningDigest(NOW);
    expect(res).toEqual({ users: 2, items: 3, failed: 0 });
    expect(notifyUserMock).toHaveBeenCalledTimes(2);
    const [userId, payload] = notifyUserMock.mock.calls[0];
    expect(userId).toBe("u1");
    expect(payload.type).toBe("stale");
    expect(payload.link).toBe("/my-work");
    expect(payload.eventKey).toMatch(/^morning:\d{4}-\d{2}-\d{2}:\d+$/);
    expect(prismaMock.morningDigestItem.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["1", "2"] } },
      data: { sentAt: NOW },
    });
  });

  it("only queries unsent rows", async () => {
    prismaMock.morningDigestItem.findMany.mockResolvedValue([]);
    await flushMorningDigest(NOW);
    expect(prismaMock.morningDigestItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { sentAt: null } })
    );
  });

  it("keeps rows unsent when notifyUser throws and still flushes other users", async () => {
    prismaMock.morningDigestItem.findMany.mockResolvedValue([row("1", "u1"), row("3", "u2")]);
    notifyUserMock.mockRejectedValueOnce(new Error("boom"));
    const res = await flushMorningDigest(NOW);
    expect(res).toEqual({ users: 1, items: 1, failed: 1 });
    expect(prismaMock.morningDigestItem.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.morningDigestItem.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["3"] } },
      data: { sentAt: NOW },
    });
  });

  it("returns zeros and never notifies when nothing is pending", async () => {
    prismaMock.morningDigestItem.findMany.mockResolvedValue([]);
    expect(await flushMorningDigest(NOW)).toEqual({ users: 0, items: 0, failed: 0 });
    expect(notifyUserMock).not.toHaveBeenCalled();
  });
});
