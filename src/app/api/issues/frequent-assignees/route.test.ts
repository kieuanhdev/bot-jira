import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn(), frequent: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/issues/frequent-assignees", () => ({ getFrequentAssignees: mocks.frequent }));

import { GET } from "./route";

describe("GET /api/issues/frequent-assignees", () => {
  beforeEach(() => vi.clearAllMocks());

  it("401 without session", async () => {
    mocks.session.mockResolvedValue(null);
    const res = await GET(new Request("http://x/api/issues/frequent-assignees"));
    expect(res.status).toBe(401);
  });

  it("returns the assignees for the project", async () => {
    mocks.session.mockResolvedValue({ user: { id: "u1" } });
    mocks.frequent.mockResolvedValue(["bob"]);
    const res = await GET(new Request("http://x/api/issues/frequent-assignees?project=PAY"));
    expect(await res.json()).toEqual({ assignees: ["bob"] });
    expect(mocks.frequent).toHaveBeenCalledWith("u1", "PAY");
  });
});
