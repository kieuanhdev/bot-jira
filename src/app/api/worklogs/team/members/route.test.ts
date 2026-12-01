import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  leaderFind: vi.fn(),
  memberFind: vi.fn(),
  upsert: vi.fn(),
  del: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    projectMember: {
      findFirst: mocks.leaderFind,
      findUnique: mocks.memberFind,
      upsert: mocks.upsert,
      delete: mocks.del,
    },
    jiraProject: { findFirst: vi.fn().mockResolvedValue({ key: "POS" }) },
    user: { findUnique: vi.fn().mockResolvedValue({ id: "u1" }) },
  },
}));

import { POST } from "./route";

const call = (body: unknown) =>
  POST(new Request("http://x/api/worklogs/team/members", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/worklogs/team/members", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ user: { id: "lead", role: "member" } });
    mocks.leaderFind.mockResolvedValue({ userId: "lead" });
    mocks.memberFind.mockResolvedValue(null);
  });

  it("rejects people who do not lead the project", async () => {
    mocks.leaderFind.mockResolvedValue(null);
    const res = await call({ projectKey: "pos", userId: "u1", action: "add" });
    expect(res.status).toBe(403);
  });

  it("pins a member by hand", async () => {
    const res = await call({ projectKey: "pos", userId: "u1", action: "add" });
    expect(res.status).toBe(200);
    expect(mocks.upsert.mock.calls[0][0].create.role).toBe("member");
  });

  it("hides an automatically detected member and unpins a manual one", async () => {
    await call({ projectKey: "POS", userId: "u1", action: "remove" });
    expect(mocks.upsert.mock.calls[0][0].create.role).toBe("excluded");

    mocks.memberFind.mockResolvedValue({ role: "member" });
    await call({ projectKey: "POS", userId: "u1", action: "remove" });
    expect(mocks.del).toHaveBeenCalledTimes(1);
  });

  it("refuses to touch a leader", async () => {
    mocks.memberFind.mockResolvedValue({ role: "leader" });
    const res = await call({ projectKey: "POS", userId: "u1", action: "remove" });
    expect(res.status).toBe(409);
  });
});
