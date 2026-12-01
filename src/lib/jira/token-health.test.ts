import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  me: vi.fn(),
  listPersonalAccessTokens: vi.fn(),
}));

vi.mock("./client", async () => {
  const { JiraRequestError } = await import("./errors");
  return {
    JiraRequestError,
    jiraWith: () => client,
  };
});
vi.mock("@/lib/logger", () => ({ logSwallowed: vi.fn() }));

import { JiraRequestError } from "./errors";
import { checkJiraTokenValidity, listExpiringJiraTokens } from "./token-health";
import type { JiraAuth } from "./auth";

const bearer: JiraAuth = { user: "alice", token: "t", authMode: "Bearer" };
const basic: JiraAuth = { user: "alice", token: "t", authMode: "basic" };
const NOW = new Date("2026-12-01T02:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("checkJiraTokenValidity", () => {
  it("is valid when /myself succeeds", async () => {
    client.me.mockResolvedValue({ name: "alice" });
    await expect(checkJiraTokenValidity(bearer)).resolves.toBe("valid");
  });

  it.each([401, 403])("is invalid when Jira answers %s", async (status) => {
    client.me.mockRejectedValue(new JiraRequestError("denied", status, false));
    await expect(checkJiraTokenValidity(bearer)).resolves.toBe("invalid");
  });

  it("is unknown on a server error", async () => {
    client.me.mockRejectedValue(new JiraRequestError("boom", 500, true));
    await expect(checkJiraTokenValidity(bearer)).resolves.toBe("unknown");
  });

  it("is unknown on a network error", async () => {
    client.me.mockRejectedValue(new TypeError("fetch failed"));
    await expect(checkJiraTokenValidity(bearer)).resolves.toBe("unknown");
  });
});

describe("listExpiringJiraTokens", () => {
  it("returns tokens expiring within 3 days, soonest first", async () => {
    client.listPersonalAccessTokens.mockResolvedValue([
      { id: 1, name: "later", expiringAt: "2026-12-04T01:00:00.000Z" },
      { id: 8, name: "next week", expiringAt: "2026-12-07T00:00:00.000Z" },
      { id: 2, name: "never" },
      { id: 3, name: "expired", expiringAt: "2026-11-30T00:00:00.000Z" },
      { id: 4, name: "far", expiringAt: "2026-12-20T00:00:00.000Z" },
      { id: 5, name: "soon", expiringAt: "2026-12-03T00:00:00.000Z" },
      { id: 6, expiringAt: "not a date" },
    ]);

    const tokens = await listExpiringJiraTokens(bearer, NOW);

    expect(tokens).toEqual([
      { id: "5", name: "soon", expiringAt: new Date("2026-12-03T00:00:00.000Z") },
      { id: "1", name: "later", expiringAt: new Date("2026-12-04T01:00:00.000Z") },
    ]);
  });

  it("returns an empty list when there are no tokens", async () => {
    client.listPersonalAccessTokens.mockResolvedValue([]);
    await expect(listExpiringJiraTokens(bearer, NOW)).resolves.toEqual([]);
  });

  it("returns an empty list when Jira has no PAT API (404)", async () => {
    client.listPersonalAccessTokens.mockRejectedValue(new JiraRequestError("not found", 404, false));
    await expect(listExpiringJiraTokens(bearer, NOW)).resolves.toEqual([]);
  });

  it("returns an empty list for an unexpected response shape", async () => {
    client.listPersonalAccessTokens.mockResolvedValue({ tokens: [] });
    await expect(listExpiringJiraTokens(bearer, NOW)).resolves.toEqual([]);
  });

  it("does not call Jira for basic auth", async () => {
    await expect(listExpiringJiraTokens(basic, NOW)).resolves.toEqual([]);
    expect(client.listPersonalAccessTokens).not.toHaveBeenCalled();
  });
});
