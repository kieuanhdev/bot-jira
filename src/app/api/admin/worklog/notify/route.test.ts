import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  send: vi.fn(),
  audit: vi.fn(),
  samples: vi.fn(),
}));

vi.mock("@/lib/session", () => ({
  getSession: mocks.session,
  isAdmin: (s: { user?: { role?: string } } | null) => s?.user?.role === "admin",
}));
vi.mock("@/lib/queue/boss", () => ({ startBoss: async () => ({ send: mocks.send }) }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/worklogs/test-notify", () => ({ sendWorklogSamplesToUser: mocks.samples }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/admin/worklog/notify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );

describe("POST /api/admin/worklog/notify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ user: { id: "admin-1", email: "a@example.com", role: "admin" } });
    mocks.send.mockResolvedValue("job-1");
    mocks.samples.mockResolvedValue(3);
  });

  it("rejects non-admins", async () => {
    mocks.session.mockResolvedValue({ user: { id: "u1", role: "member" } });
    expect((await post({ target: "me" })).status).toBe(403);
    expect(mocks.samples).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("rejects an unknown target", async () => {
    expect((await post({ target: "everyone" })).status).toBe(400);
  });

  it("sends samples only to the caller", async () => {
    const res = await post({ target: "me" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, target: "me", sent: 3 });
    expect(mocks.samples).toHaveBeenCalledWith("admin-1");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("queues a forced end-of-day reminder for the team", async () => {
    const res = await post({ target: "team" });
    expect(res.status).toBe(200);
    expect(mocks.send).toHaveBeenCalledWith(
      "worklog-reminder-eod",
      { force: true },
      expect.objectContaining({ singletonKey: "worklog-reminder-eod:manual" })
    );
  });

  it("returns 409 when a team send is already queued", async () => {
    mocks.send.mockResolvedValue(null);
    expect((await post({ target: "team" })).status).toBe(409);
  });
});
