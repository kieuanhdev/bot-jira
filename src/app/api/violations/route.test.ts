import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  access: vi.fn(),
  data: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/violations/access", () => ({ resolveViolationAccess: mocks.access }));
vi.mock("@/lib/violations/service", () => ({
  getViolationsData: mocks.data,
  parseViolationRange: (value: string | null) => (value === "month" ? "month" : "week"),
}));

import { GET } from "./route";

describe("GET /api/violations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ user: { id: "u1", role: "member" } });
  });

  it("returns 401 without a session", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await GET(new Request("http://x/api/violations"))).status).toBe(401);
  });

  it("returns 403 for plain members", async () => {
    mocks.access.mockResolvedValue(null);
    const res = await GET(new Request("http://x/api/violations"));
    expect(res.status).toBe(403);
    expect(mocks.data).not.toHaveBeenCalled();
  });

  it("passes the access scope and range to the service for leaders", async () => {
    mocks.access.mockResolvedValue({ scope: "projects", projectKeys: ["EPM"] });
    mocks.data.mockResolvedValue({ members: [] });
    const res = await GET(new Request("http://x/api/violations?range=month"));
    expect(res.status).toBe(200);
    expect(mocks.data).toHaveBeenCalledWith({ scope: "projects", projectKeys: ["EPM"] }, "month");
  });
});
